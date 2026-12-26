import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-commit";
import { executeFishDslFences } from "../src/plugins/agent/engine/dsl-turn";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { formatNetworkError } from "../src/plugins/agent/transport/cors-guard";
import { streamSse } from "../src/plugins/agent/transport/sse-client";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig } from "../src/plugins/agent/storage";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeHost(doc: DesignDocument) {
  let exported = 0;
  const docRef = { current: doc };
  const host: PluginHostContext = {
    ui: { Button: (() => null) as never, SegmentedControl: (() => null) as never, checkerboardStyle: {}, injectStyles: () => {} },
    docRef,
    primarySelected: null,
    selectedIds: new Set(),
    commitSnapshot: (next) => {
      docRef.current = next;
    },
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    exportCanvasPng: async () => {
      exported += 1;
      return `data:image/png;base64,SHOT${exported}`;
    },
    checkLive: async () => ({ ok: true, counts: { error: 0, warning: 0, info: 0 }, findings: [], repairs: [], lossyRepairs: 0, failReason: "" })
  };
  return { host, exportedCount: () => exported, getDoc: () => docRef.current };
}

function makeExec(doc: DesignDocument, overrides: Partial<ToolExecContext> = {}): ToolExecContext {
  return {
    host: makeHost(doc).host,
    selectedIds: new Set(),
    beforeDoc: doc,
    getDoc: () => doc,
    setDoc: () => {},
    tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
    markDirty: () => {},
    ...overrides
  };
}

function sseResponse(delta: Record<string, unknown>): Response {
  return new Response(
    `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`,
    { status: 200, headers: { "Content-Type": "text/event-stream" } }
  );
}

describe("capture_preview guards", () => {
  it("allows repeated captures on an unchanged canvas", async () => {
    const doc = createEmptyDocument();
    const shots: string[] = [];
    const exec = makeExec(doc, {
      onImageCaptured: (url) => {
        shots.push(url);
      }
    });

    const first = await executeAgentTool("capture_preview", {}, exec);
    expect(first.ok).toBe(true);

    const second = await executeAgentTool("capture_preview", {}, exec);
    expect(second.ok).toBe(true);
    expect(shots).toHaveLength(2);
  });

  it("captures an existing element on an unchanged canvas for visual inspection", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "ref_image", type: "rect", name: "Reference", x: 0, y: 0, width: 400, height: 300 }
    ] as unknown as DesignDocument["pages"][0]["children"];
    let captured: string | undefined;
    const exec = makeExec(doc, {
      onImageCaptured: (url) => {
        captured = url;
      }
    });
    const res = await executeAgentTool("capture_preview", { elementId: "ref_image", scale: 1 }, exec);
    expect(res.ok).toBe(true);
    expect(JSON.parse(res.output)).toMatchObject({ ok: true, captured: true });
    expect(captured).toMatch(/^data:image\/png;base64/);
  });

  it("blocks identical capture_preview calls on an unchanged canvas while allowing different capture parameters", async () => {
    const doc = createEmptyDocument();
    const { host, exportedCount } = makeHost(doc);
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) {
        return sseResponse({ tool_calls: [{ index: 0, id: "c1", function: { name: "capture_preview", arguments: "{}" } }] });
      }
      if (calls === 2) {
        return sseResponse({ tool_calls: [{ index: 0, id: "c2", function: { name: "capture_preview", arguments: "{}" } }] });
      }
      if (calls === 3) {
        return sseResponse({ tool_calls: [{ index: 0, id: "c3", function: { name: "capture_preview", arguments: '{"scale":2}' } }] });
      }
      return sseResponse({ content: "Inspected." });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Inspect the canvas",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(exportedCount()).toBe(2);
    const captureTraces = res.traces.filter((t) => t.tool === "capture_preview");
    expect(captureTraces.map((t) => t.status)).toEqual(["done", "error", "done"]);
    expect(String(captureTraces[1]?.output ?? "")).toContain("Duplicate capture_preview call skipped");
    expect(res.mutated).toBe(false);
  });

  it("does not stop a question-only turn that makes several distinct read calls", async () => {
    const doc = createEmptyDocument();
    const { host } = makeHost(doc);
    const script = [
      { name: "get_brief", args: {} },
      { name: "query_nodes", args: { type: "frame" } },
      { name: "query_nodes", args: { type: "text" } },
      { name: "query_nodes", args: { type: "rect" } },
      { name: "schema_lookup", args: { query: "gap" } }
    ];
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      const step = script[call - 1];
      if (!step) return sseResponse({ content: "The page has no elements yet." });
      return sseResponse({
        tool_calls: [{ index: 0, id: `r${call}`, function: { name: step.name, arguments: JSON.stringify(step.args) } }]
      });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "What is on this page?",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(res.assistantText).toContain("The page has no elements yet.");
    expect(res.traces.filter((t) => t.tool !== "flat_dsl" && t.status === "done")).toHaveLength(5);
  });

  it("records only successful tool calls toward duplicate detection", async () => {
    const doc = createEmptyDocument();
    const recorded: string[] = [];
    const exec = makeExec(doc, { recordToolCall: (name) => recorded.push(name) });
    const failed = await executeAgentTool("inspect_node", { id: "missing_node" }, exec);
    expect(failed.ok).toBe(false);
    expect(recorded).toEqual([]);
    const succeeded = await executeAgentTool("schema_lookup", { topic: "syntax" }, exec);
    expect(succeeded.ok).toBe(true);
    expect(recorded).toEqual(["schema_lookup"]);
  });

  it("lets a failed tool call be retried with identical arguments on an unchanged canvas", async () => {
    const doc = createEmptyDocument();
    const { host } = makeHost(doc);
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls <= 2) {
        return sseResponse({
          tool_calls: [
            { index: 0, id: `t${calls}`, function: { name: "inspect_node", arguments: JSON.stringify({ id: "missing_node" }) } }
          ]
        });
      }
      return sseResponse({ content: "Done." });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Inspect a missing node then answer",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    const inspectSteps = res.traces.filter((t) => t.tool === "inspect_node");
    expect(inspectSteps).toHaveLength(2);
    expect(inspectSteps.every((t) => !String(t.output ?? "").includes("Duplicate"))).toBe(true);
    expect(res.error).toBeUndefined();
  });

  it("allows capture in the same round as a fish block edit", async () => {
    const doc = createEmptyDocument();
    const { host, exportedCount, getDoc } = makeHost(doc);
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        const content = '```fish\n#shot frame "Shot" { width: 20px; height: 20px; background: #FF0000; }\n```';
        return new Response(
          [
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "p1", function: { name: "capture_preview", arguments: "{}" } }] } }] })}\n\n`,
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return sseResponse({ content: "Done." });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Draw a shot and capture it",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      allowTextDslFences: true,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(exportedCount()).toBe(1);
    expect(res.traces.some((t) => t.tool === "capture_preview" && t.status === "done")).toBe(true);
    expect(getActivePage(getDoc()).children.map((e) => e.id)).toEqual(["shot"]);
  });
});

describe("flat DSL diagnostics and hints", () => {
  it("explains that a bare block only patches and shows how to create the element", () => {
    const compiled = compileFlatDsl(`
      #card frame "Card" { width: 100px; height: 100px; children: #label; }
      #label { width: 40px; height: 20px; }
    `);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(false);
    const failed = res.results.find((r) => r.blockId === "label");
    expect(failed?.error).toContain('patch: no element with id "label"');
    expect(failed?.hint).toContain('add its type, e.g. #label frame "Name"');
  });

  it("lists existing pages when @page targets a missing page", () => {
    const compiled = compileFlatDsl(`@page "Clock App";\n#card frame "Card" { width: 100px; height: 100px; }`);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(false);
    const failed = res.results[0];
    expect(failed.error).toContain('no page matching "Clock App"');
    expect(failed.hint).toContain("Page 1");
    expect(failed.hint).toContain("Omit @page");
  });

  it("accepts px left/top on absolute elements in flat DSL", () => {
    const compiled = compileFlatDsl(`
      #s frame "S" { width: 200px; height: 200px; position: relative; children: #dot; }
      #dot ellipse "Dot" { position: absolute; left: 130px; top: 12px; width: 10px; height: 10px; background: #FF0000; }
    `);
    expect(compiled.diagnostics).toEqual([]);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(true);
    expect(res.appliedCount).toBe(2);
  });

  it("groups repeated failure lines in agent feedback", async () => {
    const text = '```fish\n#a frame "A" { width: 100px; height: 100px; children: #x1, #x2, #x3; }\n#x1 { width: 10px; height: 10px; }\n#x2 { width: 10px; height: 10px; }\n#x3 { width: 10px; height: 10px; }\n```';
    const res = await executeFishDslFences({
      turnText: text,
      currentDoc: createEmptyDocument(),
      roundNum: 1,
      strings: getStrings("en"),
      traces: [],
      timeline: []
    });
    expect(res.hadFailures).toBe(true);
    expect(res.feedbackText).toContain("(+2 more like this)");
    expect(res.feedbackText).toContain("add its type");
    expect(res.feedbackText!.split("\n").length).toBeLessThan(8);
  });
});

describe("quota error classification", () => {
  it("does not retry insufficient balance and reports a quota hint", async () => {
    let attempts = 0;
    globalThis.fetch = (async () => {
      attempts += 1;
      return new Response(JSON.stringify({ error: { message: "insufficient balance" } }), {
        status: 429,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch;

    await expect(
      streamSse("https://api.example.com/v1/chat/completions", { method: "POST" }, () => {})
    ).rejects.toThrow(/insufficient balance/i);
    expect(attempts).toBe(1);

    const formatted = formatNetworkError(new Error("insufficient balance"), getStrings("en"));
    expect(formatted).toContain(getStrings("en").insufficientBalanceHint);
    expect(formatted).not.toContain(getStrings("en").rateLimitHint);
  });

  it("allows capture_preview after a fish block that only changes tokens", async () => {
    const doc = createEmptyDocument();
    const { host, exportedCount } = makeHost(doc);
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      if (call === 1) {
        const content = '```fish\n:root { --bg: #08090D; }\n```';
        return new Response(
          [
            `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "p1", function: { name: "capture_preview", arguments: "{}" } }] } }] })}\n\n`,
            "data: [DONE]\n\n"
          ].join(""),
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        );
      }
      return sseResponse({ content: "Done." });
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Add tokens then capture",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(exportedCount()).toBe(1);
    expect(res.traces.some((t) => t.tool === "capture_preview" && t.status === "done")).toBe(true);
  });
});
