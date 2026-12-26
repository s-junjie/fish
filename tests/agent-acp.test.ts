import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAcpManager, resolveCommandOnPath, type AcpPermissionEvent, type AcpUpdateEvent } from "../packages/fish-mcp-bridge/src/acp-manager";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement, TextElement } from "../src/core/dsl/types";
import type { AgentPresenceItem, PluginHostContext } from "../src/core/plugins/plugin-contract";
import {
  isFishMcpPermission,
  pickAutoAllowOptionId,
  summarizeAcpToolDetail
} from "../src/plugins/agent/engine/acp-runner";
import { AcpBackgroundTracker, analyzeBackgroundWakeup } from "../src/plugins/agent/runtime/acp-background";
import type { LiveSession } from "../src/plugins/agent/runtime/agent-runtime";
import { createNewSessionRecord } from "../src/plugins/agent/session-storage";
import { runMcpToolCall } from "../src/plugins/agent/transport/mcp-tool-runner";
import {
  ACP_PRESETS,
  defaultByokConfig,
  formatAcpCommandLine,
  isAcpProfile,
  isProfileConfigured,
  selectActiveProfile,
  upsertProfileInConfig
} from "../src/plugins/agent/storage";

const MOCK_ACP_SCRIPT = `
import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let lastSession = null;
let pendingPrompt = null;

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\\n");
}

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed);

  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
        agentInfo: { name: "mock-acp-agent", version: "1.0.0" }
      }
    });
    return;
  }

  if (msg.method === "session/new") {
    lastSession = {
      id: "sess_mock_1",
      cwd: msg.params?.cwd,
      mcpServers: msg.params?.mcpServers ?? []
    };
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { sessionId: lastSession.id }
    });
    return;
  }

  if (msg.method === "session/prompt") {
    const text = msg.params?.prompt?.[0]?.text ?? "";
    if (text.includes("HOLD_FOR_CANCEL")) {
      pendingPrompt = { id: msg.id, sessionId: msg.params.sessionId };
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: "waiting for cancel" }
          }
        }
      });
      return;
    }

    const fishServer = (lastSession?.mcpServers ?? []).find((s) => s.name === "fish");
    const docEnv = (fishServer?.env ?? []).find((e) => e.name === "FISH_MCP_DEFAULT_DOC_ID")?.value ?? "";
    const portEnv = (fishServer?.env ?? []).find((e) => e.name === "FISH_MCP_PORT")?.value ?? "";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "planning" }
        }
      }
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "tc_1",
          title: "fish.edit_canvas",
          status: "in_progress",
          rawInput: { docId: docEnv, port: portEnv }
        }
      }
    });
    if (text.includes("NEED_PERMISSION")) {
      pendingPrompt = { id: msg.id, sessionId: msg.params.sessionId, docEnv };
      send({
        jsonrpc: "2.0",
        id: "perm_1",
        method: "session/request_permission",
        params: {
          sessionId: msg.params.sessionId,
          toolCall: { toolCallId: "tc_1", title: "Run shell check", rawInput: { cmd: "echo ok" } },
          options: [
            { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
            { optionId: "reject_once", name: "Reject", kind: "reject_once" }
          ]
        }
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "tc_1",
          status: "completed",
          rawOutput: { ok: true }
        }
      }
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: msg.params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Hello from mock ACP doc=" + docEnv + " port=" + portEnv }
        }
      }
    });
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { stopReason: "end_turn" }
    });
    return;
  }

  if (msg.method === "session/cancel") {
    if (pendingPrompt) {
      const p = pendingPrompt;
      pendingPrompt = null;
      send({
        jsonrpc: "2.0",
        id: p.id,
        result: { stopReason: "cancelled" }
      });
    }
    return;
  }

  if (msg.id === "perm_1" && pendingPrompt) {
    const p = pendingPrompt;
    pendingPrompt = null;
    const outcome = msg.result?.outcome ?? {};
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: p.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Approved:" + (outcome.optionId ?? "none") + " doc=" + p.docEnv }
        }
      }
    });
    send({
      jsonrpc: "2.0",
      id: p.id,
      result: { stopReason: "end_turn" }
    });
  }
});
`;

describe("ACP storage model", () => {
  it("provides presets sorted alphabetically for Antigravity, Codex, DeepSeek Harness, OpenCode, and Custom", () => {
    expect(Object.keys(ACP_PRESETS)).toEqual(["antigravity", "codex", "deepseek", "opencode", "custom"]);
    expect(ACP_PRESETS.antigravity.command).toBe("agy");
    expect(ACP_PRESETS.antigravity.args).toEqual(["acp"]);
    expect(ACP_PRESETS.codex.command).toBe("codex-acp");
    expect(ACP_PRESETS.deepseek.command).toBe("dsh");
    expect(ACP_PRESETS.deepseek.args).toEqual(["--profile", "acp"]);
    expect(ACP_PRESETS.opencode.command).toBe("opencode");
    expect(ACP_PRESETS.opencode.args).toEqual(["acp"]);
  });

  it("upserts, selects, and validates ACP profiles alongside API profiles", () => {
    let cfg = defaultByokConfig();
    cfg = upsertProfileInConfig(cfg, {
      profileId: "acp_opencode",
      label: "OpenCode",
      provider: "acp",
      baseUrl: "",
      apiKey: "",
      model: "acp",
      modelsCache: [],
      modelsFetchedAt: 0,
      enabled: true,
      acpPreset: "opencode",
      acpCommand: "opencode",
      acpArgs: ["acp"]
    });
    expect(cfg.provider).toBe("acp");
    expect(cfg.acpCommand).toBe("opencode");
    expect(cfg.acpArgs).toEqual(["acp"]);
    expect(cfg.profiles?.length).toBe(1);
    const acpProfile = cfg.profiles![0];
    expect(isAcpProfile(acpProfile)).toBe(true);
    expect(isProfileConfigured(acpProfile)).toBe(true);
    expect(formatAcpCommandLine(acpProfile)).toBe("opencode acp");

    cfg = upsertProfileInConfig(cfg, {
      profileId: "openai_main",
      label: "OpenAI",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-test",
      model: "gpt-4.1",
      modelsCache: [{ id: "gpt-4.1", label: "gpt-4.1", vision: true }],
      modelsFetchedAt: 0,
      enabled: true
    });
    expect(cfg.provider).toBe("openai");

    cfg = selectActiveProfile(cfg, "acp_opencode");
    expect(cfg.provider).toBe("acp");
    expect(cfg.acpCommand).toBe("opencode");
  });
});

describe("ACP bridge manager stdio protocol", () => {
  let tmpDir = "";
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
      tmpDir = "";
    }
  });

  it("probes, starts with injected fish MCP server, streams updates, handles permissions, and cancels", async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fish-acp-test-"));
    const scriptPath = join(tmpDir, "mock-acp.mjs");
    const fakeBridgeEntry = join(tmpDir, "bridge-entry.js");
    writeFileSync(scriptPath, MOCK_ACP_SCRIPT, "utf8");
    writeFileSync(fakeBridgeEntry, "", "utf8");

    const updates: AcpUpdateEvent[] = [];
    const permissions: AcpPermissionEvent[] = [];
    const closedSessions: string[] = [];
    let onPermissionCallback: ((ev: AcpPermissionEvent) => void) | null = null;
    let onUpdateCallback: ((ev: AcpUpdateEvent) => void) | null = null;

    const acp = createAcpManager({
      port: 41937,
      bridgeEntryPath: fakeBridgeEntry,
      onUpdate: (_owner, ev) => {
        updates.push(ev);
        onUpdateCallback?.(ev);
      },
      onPermission: (_owner, ev) => {
        permissions.push(ev);
        onPermissionCallback?.(ev);
      },
      onClosed: (_owner, sessionId) => {
        closedSessions.push(sessionId);
      }
    });
    cleanup = () => acp.closeAll();

    const probeRes = await acp.probe(process.execPath, [scriptPath]);
    expect(probeRes.ok).toBe(true);
    expect(probeRes.agentInfo?.name).toBe("mock-acp-agent");

    const owner = {};
    const startRes = await acp.start({
      command: process.execPath,
      args: [scriptPath],
      cwd: tmpDir,
      docId: "doc_canvas_42",
      owner
    });
    expect(startRes.ok).toBe(true);
    const sessionId = startRes.sessionId!;

    const prompt1 = await acp.prompt(sessionId, [{ type: "text", text: "Design a hero banner" }]);
    expect(prompt1.ok).toBe(true);
    expect(prompt1.stopReason).toBe("end_turn");

    const msgChunk = updates.find((u) => u.update.sessionUpdate === "agent_message_chunk");
    expect((msgChunk?.update.content as { text?: string })?.text).toContain("doc=doc_canvas_42");
    expect((msgChunk?.update.content as { text?: string })?.text).toContain("port=41937");
    expect(updates.some((u) => u.update.sessionUpdate === "agent_thought_chunk")).toBe(true);
    expect(updates.some((u) => u.update.sessionUpdate === "tool_call")).toBe(true);
    expect(updates.some((u) => u.update.sessionUpdate === "tool_call_update")).toBe(true);

    onPermissionCallback = (ev) => {
      acp.respondPermission(ev.sessionId, ev.requestId, "allow_once");
    };
    const prompt2 = await acp.prompt(sessionId, [{ type: "text", text: "NEED_PERMISSION" }]);
    onPermissionCallback = null;
    expect(prompt2.ok).toBe(true);
    expect(permissions.length).toBe(1);
    expect(permissions[0].requestId).toMatch(/^perm_/);
    const approvedChunk = updates
      .filter((u) => u.update.sessionUpdate === "agent_message_chunk")
      .pop();
    expect((approvedChunk?.update.content as { text?: string })?.text).toContain("Approved:allow_once");

    onUpdateCallback = (ev) => {
      if (ev.update.sessionUpdate === "agent_thought_chunk") {
        acp.cancel(ev.sessionId);
      }
    };
    const prompt3 = await acp.prompt(sessionId, [{ type: "text", text: "HOLD_FOR_CANCEL" }]);
    onUpdateCallback = null;
    expect(prompt3.ok).toBe(true);
    expect(prompt3.stopReason).toBe("cancelled");

    acp.closeOwner(owner);
    expect(closedSessions.length).toBeGreaterThanOrEqual(0);
  });

  it("prefers opencode2 over opencode when resolving the default opencode command", () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fish-acp-path-"));
    const v1 = join(tmpDir, "opencode");
    const v2 = join(tmpDir, "opencode2");
    writeFileSync(v1, "#!/bin/sh\n", "utf8");
    writeFileSync(v2, "#!/bin/sh\n", "utf8");
    chmodSync(v1, 0o755);
    chmodSync(v2, 0o755);

    const prevPath = process.env.PATH;
    process.env.PATH = `${tmpDir}${delimiter}${prevPath ?? ""}`;
    try {
      expect(resolveCommandOnPath("opencode")).toBe(v2);
      expect(resolveCommandOnPath(v1)).toBe(v1);
    } finally {
      process.env.PATH = prevPath;
    }
  });

  it("extracts readable fish tool summaries from ACP execute inputs", () => {
    expect(
      summarizeAcpToolDetail("execute", {
        code: 'const [a, b] = await Promise.all([tools.fish.inspect_node({id:"s"}), tools.fish.capture_preview({})]);'
      })
    ).toBe("inspect_node, capture_preview");
    expect(summarizeAcpToolDetail("execute", { code: 'return search({namespace:"fish"})' })).toBe("search tools");
  });

  it("tracks ACP background sub-agents via live MCP tool calls and merges per-sub-agent receipts", async () => {
    const doc: DesignDocument = createEmptyDocument();
    const frameA: FrameElement = {
      id: "frame_a",
      type: "frame",
      name: "Variant A",
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      children: [
        {
          id: "txt_a",
          type: "text",
          name: "Title",
          x: 20,
          y: 20,
          width: 200,
          height: 30,
          content: "Before",
          style: { fontSize: 16, fontFamily: "Inter, sans-serif", fontWeight: 500, color: "#111111" }
        } as TextElement
      ]
    };
    doc.pages[0].children = [frameA];
    const docRef = { current: doc };
    const host: PluginHostContext = {
      ui: {
        Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
        SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
        checkerboardStyle: {},
        injectStyles: () => {}
      },
      docRef,
      primarySelected: null,
      selectedIds: new Set(),
      commitSnapshot: (d) => {
        docRef.current = d;
      },
      commitScopedOps: (apply) => {
        const next = apply(docRef.current);
        if (next) docRef.current = next;
        return docRef.current;
      },
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 })
    };

    const rec = createNewSessionRecord("file_bg_test");
    rec.messages.push({
      id: "msg_parent",
      role: "assistant",
      content: "Launched background sub-agents.",
      createdAt: Date.now(),
      subAgents: [
        {
          id: "sub_a",
          name: "Design Variant A",
          pageId: doc.pages[0].id,
          targetId: "frame_a",
          status: "running",
          stepText: "Running in background…",
          steps: ["Launched"],
          colorIndex: 1
        }
      ]
    });
    const session: LiveSession = {
      record: rec,
      colorIndex: 0,
      busy: false,
      unreadDone: false,
      activeTurn: null,
      queued: null,
      pendingPermission: null,
      lastDiff: null,
      activeSubAgents: [],
      expandedSubId: null,
      draftText: ""
    };

    const receipts = new Map<string, unknown>();
    let latestPresences: AgentPresenceItem[] = [];
    const tracker = new AcpBackgroundTracker({
      getHost: () => host,
      getSession: (id) => (id === rec.sessionId ? session : undefined),
      isActiveSession: () => true,
      onTitleUpdate: () => {},
      onRegisterReceipt: (r) => receipts.set(r.id, r),
      onPresencesChange: (_id, items) => {
        latestPresences = items;
      },
      onEmit: () => {}
    });

    tracker.startBackgroundSubAgents(rec.sessionId, "msg_parent", rec.messages[0].subAgents!, null);
    expect(session.activeSubAgents).toHaveLength(1);
    expect(latestPresences).toHaveLength(1);
    expect(latestPresences[0].colorIndex).toBe(1);

    const editRes = await runMcpToolCall(host, "edit_canvas", { dsl: "#txt_a { content: 'After'; }" }, "OpenCode");
    expect(editRes.ok).toBe(true);
    expect(session.record.messages[0].subAgents![0].steps).toContain("edit_canvas");

    tracker.finalizeBackgroundSubAgents(rec.sessionId, "done");
    expect(session.activeSubAgents).toHaveLength(0);
    expect(latestPresences).toHaveLength(0);
    const doneSub = session.record.messages[0].subAgents![0];
    expect(doneSub.status).toBe("done");
    expect(doneSub.scopedReceiptId).toBeTruthy();
    expect(receipts.has(doneSub.scopedReceiptId!)).toBe(true);
    tracker.disposeSession(rec.sessionId);
  });

  it("marks only the finished sub-agent done on partial ACP wakeups and keeps remaining sub-agents running", () => {
    const subs = [
      {
        id: "s1",
        name: "Style variant 1 editorial",
        pageId: "page_1",
        targetId: "sc_v1",
        status: "running" as const,
        stepText: "Working…",
        steps: []
      },
      {
        id: "s2",
        name: "Style variant 2 noir luxe",
        pageId: "page_1",
        targetId: "sc_v2",
        status: "running" as const,
        stepText: "Working…",
        steps: []
      },
      {
        id: "s3",
        name: "Style variant 3 warm terra",
        pageId: "page_1",
        targetId: "sc_v3",
        status: "running" as const,
        stepText: "Working…",
        steps: []
      }
    ];

    const w1 = analyzeBackgroundWakeup(
      "变体 1（`sc_v1`，Editorial Light）已完成并应用到 Light 页面。\n\n另外两个 sub-agent 仍在并行处理中：\n- `sc_v2`（Noir Luxe）\n- `sc_v3`（Warm Terra）",
      subs,
      1
    );
    expect(w1.finalizeAll).toBe(false);
    expect(w1.completedIds).toEqual(["s1"]);

    const afterW1 = subs.map((s) => (s.id === "s1" ? { ...s, status: "done" as const } : s));
    const w2 = analyzeBackgroundWakeup(
      "变体 3（`sc_v3`，Warm Terra）也已完成。\n- `sc_v1` Editorial Light（已完成）\n- `sc_v2` Noir Luxe（进行中）\n- `sc_v3` Warm Terra（已完成）\n`sc_v2` 的 sub-agent 还在跑。",
      afterW1,
      2
    );
    expect(w2.finalizeAll).toBe(false);
    expect(w2.completedIds).toEqual(["s3"]);

    const afterW2 = afterW1.map((s) => (s.id === "s3" ? { ...s, status: "done" as const } : s));
    const w3 = analyzeBackgroundWakeup(
      "已完成，3 个 sub-agent 并行处理完毕：`sc_v1`、`sc_v2`、`sc_v3`。",
      afterW2,
      3
    );
    expect(w3.finalizeAll).toBe(true);
    expect(w3.completedIds).toEqual(["s2"]);
  });

  it("auto-approves FISH MCP tool permissions while still prompting for shell or third-party MCP tools", () => {
    expect(
      isFishMcpPermission({
        title: "MCP Tool capture_preview",
        rawInput: { Arguments: { pageId: "page_1" }, ServerName: "fish", ToolName: "capture_preview" }
      })
    ).toBe(true);
    expect(isFishMcpPermission({ title: "fish.edit_canvas", rawInput: { dsl: "" } })).toBe(true);
    expect(isFishMcpPermission({ title: "mcp__fish__inspect_node" })).toBe(true);
    expect(isFishMcpPermission({ title: "Run shell check", rawInput: { cmd: "echo ok" } })).toBe(false);
    expect(
      isFishMcpPermission({
        title: "MCP Tool create_issue",
        rawInput: { ServerName: "github", ToolName: "create_issue" }
      })
    ).toBe(false);

    expect(
      pickAutoAllowOptionId([
        { optionId: "allow_once", name: "Allow", kind: "allow_once" },
        { optionId: "allow_always", name: "Always allow", kind: "allow_always" },
        { optionId: "reject", name: "Deny", kind: "reject_once" }
      ])
    ).toBe("allow_always");
    expect(
      pickAutoAllowOptionId([
        { optionId: "allow", name: "Allow" },
        { optionId: "deny", name: "Deny" }
      ])
    ).toBe("allow");
  });
});
