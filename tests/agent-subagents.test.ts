import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement, TextElement } from "../src/core/dsl/types";
import { findElementById } from "../src/core/geometry/tree-ops";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import {
  applyScopedRedo,
  applyScopedUndo,
  type ScopedPatchReceipt
} from "../src/plugins/agent/engine/rebase-commit";
import { ScopeLeaseManager } from "../src/plugins/agent/engine/scope-lease";
import {
  executeSpawnSubagents,
  MAX_CONCURRENT_SUBAGENTS,
  MAX_SUBAGENT_ROUNDS
} from "../src/plugins/agent/engine/subagent-runner";
import { buildAgentTools } from "../src/plugins/agent/engine/tool-schemas";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig, type ByokConfig, type SubAgentRunSummary } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeDoc(frameCount = 3): DesignDocument {
  const doc = createEmptyDocument();
  const frames: FrameElement[] = [];
  for (let i = 0; i < frameCount; i += 1) {
    const text: TextElement = {
      id: `txt_${i}`,
      type: "text",
      name: `Title ${i}`,
      x: 16,
      y: 16,
      width: 200,
      height: 28,
      content: `Old ${i}`,
      style: { fontSize: 16, fontFamily: "Inter, sans-serif", fontWeight: 500, color: "#14171D" }
    };
    frames.push({
      id: `frame_${i}`,
      type: "frame",
      name: `Frame ${i}`,
      x: i * 420,
      y: 0,
      width: 360,
      height: 260,
      children: [text]
    });
  }
  doc.pages[0].children = frames;
  return doc;
}

function makeHost(initialDoc: DesignDocument): { host: PluginHostContext; getDoc: () => DesignDocument } {
  const docRef = { current: initialDoc };
  const host: PluginHostContext = {
    ui: {
      Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
      SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef,
    primarySelected: null,
    selectedIds: new Set<string>(),
    commitSnapshot: (d) => {
      docRef.current = d;
    },
    setRunPreview: () => {},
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
  return { host, getDoc: () => docRef.current };
}

function makeConfig(): ByokConfig {
  return {
    ...defaultByokConfig(),
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test",
    model: "gpt-4o",
    modelsCache: [{ id: "gpt-4o", label: "gpt-4o", vision: true }]
  };
}

function sseResponse(events: unknown[]): Response {
  const body =
    events.map((ev) => `data: ${JSON.stringify(ev)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function openaiToolCallEvent(id: string, name: string, args: Record<string, unknown>): unknown[] {
  return [
    {
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } }
            ]
          },
          finish_reason: null
        }
      ]
    },
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] }
  ];
}

function openaiTextEvent(text: string): unknown[] {
  return [
    { choices: [{ delta: { content: text }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] }
  ];
}

describe("in-session sub-agents orchestration", () => {
  it("pre-hydrates target DSL, shares byte-exact prefix across workers, caps concurrency at 3, and supports per-worker undo/redo", async () => {
    const doc = makeDoc(5);
    const { host, getDoc } = makeHost(doc);
    const cfg = makeConfig();
    const strings = getStrings("en");
    const leaseManager = new ScopeLeaseManager();
    const receipts: ScopedPatchReceipt[] = [];
    let latestSubs: SubAgentRunSummary[] = [];

    const recordedBodies: Array<{
      system: string;
      tools: unknown;
      firstUser: string;
      secondUser: string;
      cacheKey?: string;
    }> = [];

    let inFlight = 0;
    let peakInFlight = 0;

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content: string }>;
        tools: unknown;
        prompt_cache_key?: string;
      };
      const userMsgs = body.messages.filter((m) => m.role === "user");
      const hasToolResult = body.messages.some((m) => m.role === "tool");

      if (!hasToolResult) {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        recordedBodies.push({
          system: body.messages[0]?.content ?? "",
          tools: body.tools,
          firstUser: userMsgs[0]?.content ?? "",
          secondUser: userMsgs[1]?.content ?? "",
          cacheKey: body.prompt_cache_key
        });
        await new Promise((r) => setTimeout(r, 25));
        inFlight -= 1;

        const match = /#frame_(\d+)/.exec(userMsgs[1]?.content ?? "");
        const idx = match ? match[1] : "0";
        return sseResponse(
          openaiToolCallEvent(`tc_${idx}`, "edit_canvas", {
            dsl: `#txt_${idx} { content: 'Updated ${idx}'; }`
          })
        );
      }
      return sseResponse(openaiTextEvent("Updated frame."));
    }) as typeof globalThis.fetch;

    const tasks = [0, 1, 2, 3, 4].map((i) => ({
      name: `Frame ${i}`,
      scope: { kind: "subtree", elementId: `frame_${i}` },
      goal: `Update title on frame_${i}`
    }));

    const out = await executeSpawnSubagents({
      host,
      config: cfg,
      strings,
      fileId: "file_sub",
      sessionId: "sess_1",
      leaseManager,
      args: { sharedBrief: "Use crisp editorial typography.", tasks },
      execCtx: {
        host,
        selectedIds: new Set(),
        getDoc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      signal: new AbortController().signal,
      onSubAgentsChange: (items) => {
        latestSubs = items;
      },
      onRegisterReceipt: (r) => receipts.push(r),
      onPresenceChange: () => {}
    });

    expect(out.ok).toBe(true);
    expect(peakInFlight).toBe(MAX_CONCURRENT_SUBAGENTS);
    expect(recordedBodies).toHaveLength(5);

    expect(recordedBodies[0].cacheKey).toMatch(/^sess_1_sub_/);
    for (let i = 1; i < recordedBodies.length; i += 1) {
      expect(recordedBodies[i].system).toBe(recordedBodies[0].system);
      expect(recordedBodies[i].tools).toEqual(recordedBodies[0].tools);
      expect(recordedBodies[i].firstUser).toBe(recordedBodies[0].firstUser);
      expect(recordedBodies[i].cacheKey).toBe(recordedBodies[0].cacheKey);
    }
    expect(recordedBodies[0].tools).toEqual(
      buildAgentTools({ allowSubAgents: true }).map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters }
      }))
    );
    expect(recordedBodies[0].secondUser).toContain("#frame_0");
    expect(recordedBodies[0].secondUser).toContain("Old 0");

    for (let i = 0; i < 5; i += 1) {
      const node = findElementById(getDoc().pages[0].children, `txt_${i}`) as TextElement;
      expect(node.content).toBe(`Updated ${i}`);
    }
    expect(leaseManager.list()).toHaveLength(0);
    expect(latestSubs.every((s) => s.status === "done")).toBe(true);
    expect(receipts).toHaveLength(5);

    const undone0 = applyScopedUndo(getDoc(), receipts[0]);
    expect((findElementById(undone0.pages[0].children, "txt_0") as TextElement).content).toBe("Old 0");
    expect((findElementById(undone0.pages[0].children, "txt_1") as TextElement).content).toBe("Updated 1");

    const redone0 = applyScopedRedo(undone0, receipts[0]);
    expect((findElementById(redone0.pages[0].children, "txt_0") as TextElement).content).toBe("Updated 0");
  });

  it("blocks recursive spawn_subagents (depth=1) and capture_preview inside sub-agents", async () => {
    const doc = makeDoc(1);
    const { host } = makeHost(doc);
    const cfg = makeConfig();
    const strings = getStrings("en");
    let callNum = 0;
    const seenToolResults: string[] = [];

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content: string }>;
      };
      for (const m of body.messages) {
        if (m.role === "tool" && !seenToolResults.includes(m.content)) {
          seenToolResults.push(m.content);
        }
      }
      callNum += 1;
      if (callNum === 1) {
        return sseResponse(
          openaiToolCallEvent("tc_rec", "spawn_subagents", {
            sharedBrief: "recurse",
            tasks: [{ name: "Child", scope: { kind: "subtree", elementId: "frame_0" }, goal: "x" }]
          })
        );
      }
      if (callNum === 2) {
        return sseResponse(openaiToolCallEvent("tc_cap", "capture_preview", {}));
      }
      return sseResponse(openaiTextEvent("Done safely."));
    }) as typeof globalThis.fetch;

    const res = await runAgentTurn({
      host,
      config: cfg,
      strings,
      userPrompt: "Try forbidden tools",
      selectedIds: new Set(["frame_0"]),
      signal: new AbortController().signal,
      depth: 1,
      maxRounds: MAX_SUBAGENT_ROUNDS,
      tools: buildAgentTools({ allowSubAgents: true }),
      disableCapturePreview: true,
      skipDefaultSnapshot: true,
      onUpdate: () => {}
    });

    expect(res.assistantText).toBe("Done safely.");
    expect(seenToolResults.some((r) => r.includes("depth = 1"))).toBe(true);
    expect(seenToolResults.some((r) => r.includes("capture_preview is disabled"))).toBe(true);
  });

  it("rejects overlapping subtree scopes cleanly without clobbering valid siblings", async () => {
    const doc = makeDoc(2);
    const { host, getDoc } = makeHost(doc);
    const cfg = makeConfig();
    const strings = getStrings("en");
    const leaseManager = new ScopeLeaseManager();

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        messages: Array<{ role: string; content: string }>;
      };
      if (body.messages.some((m) => m.role === "tool")) {
        return sseResponse(openaiTextEvent("Applied."));
      }
      return sseResponse(
        openaiToolCallEvent("tc_ok", "edit_canvas", { dsl: "#txt_0 { content: 'Safe 0'; }" })
      );
    }) as typeof globalThis.fetch;

    const out = await executeSpawnSubagents({
      host,
      config: cfg,
      strings,
      fileId: "file_conflict",
      sessionId: "sess_c",
      leaseManager,
      args: {
        sharedBrief: "Refine text.",
        tasks: [
          { name: "Frame 0", scope: { kind: "subtree", elementId: "frame_0" }, goal: "Update frame 0" },
          { name: "Child Conflict", scope: { kind: "subtree", elementId: "txt_0" }, goal: "Conflict child" }
        ]
      },
      execCtx: {
        host,
        selectedIds: new Set(),
        getDoc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      signal: new AbortController().signal,
      onSubAgentsChange: () => {},
      onRegisterReceipt: () => {},
      onPresenceChange: () => {}
    });

    const parsed = JSON.parse(out.output) as { succeeded: number; failed: number };
    expect(out.ok).toBe(true);
    expect(parsed.succeeded).toBe(1);
    expect(parsed.failed).toBe(1);
    expect((findElementById(getDoc().pages[0].children, "txt_0") as TextElement).content).toBe("Safe 0");
  });

  it("stops workers immediately when parent AbortSignal fires", async () => {
    const doc = makeDoc(2);
    const { host, getDoc } = makeHost(doc);
    const cfg = makeConfig();
    const strings = getStrings("en");
    const leaseManager = new ScopeLeaseManager();
    const ac = new AbortController();
    ac.abort();

    const out = await executeSpawnSubagents({
      host,
      config: cfg,
      strings,
      fileId: "file_abort",
      sessionId: "sess_a",
      leaseManager,
      args: {
        sharedBrief: "Abort test",
        tasks: [
          { name: "Frame 0", scope: { kind: "subtree", elementId: "frame_0" }, goal: "A" },
          { name: "Frame 1", scope: { kind: "subtree", elementId: "frame_1" }, goal: "B" }
        ]
      },
      execCtx: {
        host,
        selectedIds: new Set(),
        getDoc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      signal: ac.signal,
      onSubAgentsChange: () => {},
      onRegisterReceipt: () => {},
      onPresenceChange: () => {}
    });

    expect(out.ok).toBe(false);
    expect(out.subAgents.every((s) => s.status === "stopped")).toBe(true);
    expect(leaseManager.list()).toHaveLength(0);
  });

  it("places Anthropic cache_control on sharedPrefixMsg in fork mode with <= 4 breakpoints and falls back above 70% budget", async () => {
    const countBreakpoints = (body: Record<string, unknown>): number => {
      let count = 0;
      for (const s of (body.system as Array<{ cache_control?: unknown }>) ?? []) if (s.cache_control) count += 1;
      for (const t of (body.tools as Array<{ cache_control?: unknown }>) ?? []) if (t.cache_control) count += 1;
      for (const m of (body.messages as Array<{ content: Array<{ cache_control?: unknown }> }>) ?? []) {
        for (const b of m.content ?? []) if (b.cache_control) count += 1;
      }
      return count;
    };

    const doc = makeDoc(2);
    const { host, getDoc } = makeHost(doc);
    const cfg: ByokConfig = {
      ...defaultByokConfig(),
      provider: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "sk-ant",
      model: "claude-sonnet-5",
      modelsCache: [{ id: "claude-sonnet-5", label: "Claude", vision: true, contextWindow: 200_000 }]
    };
    const strings = getStrings("en");
    const leaseManager = new ScopeLeaseManager();
    const captured: Array<Record<string, unknown>> = [];

    const anthropicText = (txt: string) =>
      new Response(
        `data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":${JSON.stringify(txt)}}}\n\ndata: {"type":"message_stop"}\n\n`,
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );
    const anthropicTool = (id: string, name: string, input: Record<string, unknown>) =>
      new Response(
        `data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":${JSON.stringify(id)},"name":${JSON.stringify(name)}}}\n\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":${JSON.stringify(JSON.stringify(input))}}}\n\ndata: {"type":"message_stop"}\n\n`,
        { status: 200, headers: { "Content-Type": "text/event-stream" } }
      );

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      captured.push(body);
      const msgs = body.messages as Array<{ role: string; content: Array<{ type?: string }> }>;
      const hasToolResult = msgs.some((m) => m.content.some((b) => b.type === "tool_result"));
      if (!hasToolResult) {
        return anthropicTool("tc_0", "edit_canvas", { dsl: "#txt_0 { content: 'Forked 0'; }" });
      }
      return anthropicText("Done.");
    }) as typeof globalThis.fetch;

    const forkRes = await executeSpawnSubagents({
      host,
      config: cfg,
      strings,
      fileId: "file_fork",
      sessionId: "sess_fork",
      leaseManager,
      parentTranscript: {
        version: 1,
        sessionId: "sess_fork",
        messages: [
          { role: "user", content: "Parent context", source: "user" },
          { role: "assistant", content: "Understood.", source: "assistant" }
        ]
      },
      args: {
        mode: "fork",
        sharedBrief: "Shared fork brief",
        tasks: [{ name: "Frame 0", scope: { kind: "subtree", elementId: "frame_0" }, goal: "Update 0" }]
      },
      execCtx: {
        host,
        selectedIds: new Set(),
        getDoc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      signal: new AbortController().signal,
      onSubAgentsChange: () => {},
      onRegisterReceipt: () => {},
      onPresenceChange: () => {}
    });

    expect(forkRes.ok).toBe(true);
    expect(JSON.parse(forkRes.output)).toMatchObject({ mode: "fork" });
    expect(captured).toHaveLength(2);
    for (const body of captured) {
      expect(countBreakpoints(body)).toBeLessThanOrEqual(4);
      const msgs = body.messages as Array<{ content: Array<{ text?: string; cache_control?: unknown }> }>;
      const sharedBlock = msgs[2]?.content.find((b) => typeof b.text === "string" && b.text.includes("Shared fork brief"));
      expect(sharedBlock?.cache_control).toEqual({ type: "ephemeral" });
    }

    const hugeFallback = await executeSpawnSubagents({
      host,
      config: { ...cfg, contextWindowOverride: 16_384 },
      strings,
      fileId: "file_fork_fb",
      sessionId: "sess_fork_fb",
      leaseManager,
      parentTranscript: {
        version: 1,
        sessionId: "sess_fork_fb",
        messages: [{ role: "user", content: "X".repeat(40_000), source: "user" }]
      },
      args: {
        mode: "fork",
        sharedBrief: "Fallback brief",
        tasks: [{ name: "Frame 1", scope: { kind: "subtree", elementId: "frame_1" }, goal: "Update 1" }]
      },
      execCtx: {
        host,
        selectedIds: new Set(),
        getDoc,
        setDoc: () => {},
        tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
        markDirty: () => {}
      },
      signal: new AbortController().signal,
      onSubAgentsChange: () => {},
      onRegisterReceipt: () => {},
      onPresenceChange: () => {}
    });
    expect(JSON.parse(hugeFallback.output)).toMatchObject({ mode: "spawn", forkFallback: true });
  });
});
