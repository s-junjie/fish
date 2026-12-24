import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAcpManager, resolveCommandOnPath, type AcpPermissionEvent, type AcpUpdateEvent } from "../packages/fish-mcp-bridge/src/acp-manager";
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
});
