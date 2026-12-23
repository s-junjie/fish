import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { runCheckWith } from "../src/core/check-report-core";
import { getActivePage } from "../src/core/dsl/document-ops";
import { normalizeRuntimeDocument } from "../src/core/dsl/normalize/runtime-document";
import type { DesignDocument, FrameElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { runAgentTurn } from "../src/plugins/agent/engine/agent-loop";
import { computePrunedMessages } from "../src/plugins/agent/engine/compaction";
import { summarizeStepDetail } from "../src/plugins/agent/engine/step-summary";
import { previewStreamedDslBlocks } from "../src/plugins/agent/engine/stream-dsl";
import {
  extractStreamingDslArg,
  salvageTruncatedDslFromRaw,
  scanRawDslBlocks
} from "../src/plugins/agent/engine/stream-dsl-arg";
import { isParallelReadOnlyToolCall } from "../src/plugins/agent/engine/tool-batch";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { getStrings } from "../src/plugins/agent/i18n";
import { defaultByokConfig } from "../src/plugins/agent/storage";
import type { AdapterMessage } from "../src/plugins/agent/transport/adapters";

let realFetch: typeof globalThis.fetch;

beforeEach(() => {
  realFetch = globalThis.fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeHost(initial: DesignDocument) {
  let doc = initial;
  const previews: DesignDocument[] = [];
  const docRef = { current: initial };
  let exports = 0;
  let checks = 0;
  const host: PluginHostContext = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef,
    primarySelected: null,
    selectedIds: new Set(),
    commitSnapshot: (d) => {
      doc = d;
      docRef.current = d;
    },
    beginTransaction: () => ({
      preview: (d) => {
        previews.push(d);
        docRef.current = d;
      },
      commit: (d) => {
        doc = d;
        docRef.current = d;
      },
      cancel: () => {
        docRef.current = doc;
      }
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    exportCanvasPng: async () => {
      exports += 1;
      return `data:image/png;base64,SHOT${exports}`;
    },
    checkLive: async (opts) => {
      checks += 1;
      return runCheckWith(docRef.current, { geometry: opts?.geometry ?? true }, normalizeRuntimeDocument).report;
    }
  };
  return { host, previews, getDoc: () => doc, exportCount: () => exports, checkCount: () => checks };
}

function makeExec(initial: DesignDocument) {
  let current = initial;
  let dirty = false;
  const touched = new Set<string>();
  const { host, previews } = makeHost(initial);
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set(),
    beforeDoc: initial,
    getTouchedIds: () => touched,
    recordTouchedIds: (ids) => {
      for (const id of ids) touched.add(id);
    },
    pendingParents: new Map(),
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx: {
      preview: (d) => {
        previews.push(d);
      },
      commit: (d) => {
        current = d;
      },
      cancel: () => {}
    },
    markDirty: () => {
      dirty = true;
    }
  };
  return {
    exec,
    getDoc: () => current,
    isDirty: () => dirty,
    getTouched: () => touched,
    previews
  };
}

function sseChunks(payloads: Array<Record<string, unknown>>): Response {
  const body =
    payloads.map((p) => `data: ${JSON.stringify(p)}\n\n`).join("") +
    "data: [DONE]\n\n";
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

describe("edit_canvas tool", () => {
  it("never executes edit_canvas in parallel with other tool calls", () => {
    expect(isParallelReadOnlyToolCall("edit_canvas", { dsl: "#a frame {}" })).toBe(false);
    expect(isParallelReadOnlyToolCall("inspect_node", { id: "a" })).toBe(true);
  });

  it("creates pages, components, instances, and patches without switching activePageId", async () => {
    const doc = createEmptyDocument();
    const initialActivePageId = doc.activePageId;
    const state = makeExec(doc);
    const dsl = [
      "@add-page 'Components';",
      "#btn frame 'Button' { width: 120px; height: 40px; display: flex; align-items: center; justify-content: center; background: #FF9F0A; border-radius: 8px; children: #btn_lbl; }",
      "#btn_lbl text 'Label' { content: 'Save'; font: 600 14px/1 Inter, sans-serif; color: #111111; }",
      "@component #btn;",
      `@page '${doc.pages[0].name}';`,
      "#screen frame 'Screen' { width: 390px; height: 300px; display: flex; flex-direction: column; padding: 20px; background: #0E0F14; }",
      "@instance #cta of #btn in #screen { }",
      "#screen { background: #14161D; }"
    ].join("\n");

    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    expect(res.mutating).toBe(true);
    const parsed = JSON.parse(res.output) as {
      ok: boolean;
      appliedCount: number;
      failedCount: number;
      skippedCount: number;
      appliedIds: string[];
      visualChanged: boolean;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.failedCount).toBe(0);
    expect(parsed.skippedCount).toBe(0);
    expect(parsed.visualChanged).toBe(true);
    expect(state.isDirty()).toBe(true);
    expect(state.getTouched().has("btn")).toBe(true);
    expect(state.getTouched().has("screen")).toBe(true);
    expect(state.getTouched().has("cta")).toBe(true);

    const after = state.getDoc();
    expect(after.activePageId).toBe(initialActivePageId);
    expect(after.pages.some((p) => p.name === "Components")).toBe(true);
    const screen = getActivePage(after).children.find((e) => e.id === "screen") as FrameElement;
    expect(screen).toBeDefined();
    expect(screen.children.some((c) => c.id === "cta" && c.type === "instance")).toBe(true);
  });

  it("commits valid blocks on partial failure and reports keptLines, failedLines, and failed", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "#b1 frame 'B1' { width: 100px; height: 40px; background: #111111; }",
      "#b2 frame 'B2' { width: 100px; height: 40px; background: #222222; }",
      "#b3 frame 'B3' { width: 100px; height: 40px; background: #333333; }",
      "#b4 frame 'B4' { width: 100px; height: 40px; background: #444444; }",
      "#b5 frame 'B5' { width: 100px; height: 40px; background: #555555; }",
      "#b6 frame 'B6' { width: 100px; height: 40px; background: #666666; }",
      "#b7 frame 'B7' { width: 100px; height: 40px; bogusProp: 1; }",
      "#b8 text 'B8' in #b7 { content: 'Child'; font: 14px Inter, sans-serif; color: #FFFFFF; }",
      "#b9 frame 'B9' { width: 100px; height: 40px; background: #999999; }",
      "#b10 frame 'B10' { width: 100px; height: 40px; background: #AAAAAA; }"
    ].join("\n");

    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok).toBe(false);
    expect(res.mutating).toBe(true);
    const parsed = JSON.parse(res.output) as {
      ok: boolean;
      error: string;
      hint: string;
      appliedCount: number;
      failedCount: number;
      skippedCount: number;
      keptLines?: string;
      failedLines?: string;
      failed: Array<{ blockId: string; line: number; skipped?: boolean }>;
    };
    expect(parsed.appliedCount).toBe(8);
    expect(parsed.failedCount).toBe(1);
    expect(parsed.skippedCount).toBe(1);
    expect(parsed.keptLines).toBe("lines 1–6 and 9–10");
    expect(parsed.failedLines).toBe("lines 7–8");
    expect(parsed.failed.some((f) => f.blockId === "b7" && f.line === 7)).toBe(true);
    expect(parsed.failed.some((f) => f.blockId === "b8" && f.line === 8 && f.skipped === true)).toBe(true);
    expect(parsed.hint).toContain("Already committed and kept");
    const ids = getActivePage(state.getDoc()).children.map((e) => e.id);
    expect(ids).toEqual(["b1", "b2", "b3", "b4", "b5", "b6", "b9", "b10"]);

    const summary = summarizeStepDetail("edit_canvas", res.output, res.ok, getStrings("en"));
    expect(summary).toContain("8 applied");
    expect(summary).toContain("1 failed");
    expect(summary).toContain("1 skipped");
  });

  it("strips accidental markdown fish fences inside dsl", async () => {
    const state = makeExec(createEmptyDocument());
    const wrapped = "```fish\n#card frame 'Card' { width: 160px; height: 90px; background: #223344; }\n```";
    const res = await executeAgentTool("edit_canvas", { dsl: wrapped }, state.exec);
    expect(res.ok, res.output).toBe(true);
    expect(getActivePage(state.getDoc()).children.map((e) => e.id)).toEqual(["card"]);
  });

  it("streams escaped JSON dsl arguments in 5-char chunks and previews each completed block", () => {
    const doc = createEmptyDocument();
    doc.pages.push({ id: "page_2", name: "Page 2", canvas: { ...doc.canvas }, children: [] });
    const fullArgs = JSON.stringify({
      pageId: "Page 2",
      dsl: [
        '#one frame "One" { width: 120px; height: 60px; background: #112233; }',
        "#two text 'Two' in #one { content: 'Say \"Hi\"'; font: 14px Inter, sans-serif; color: #FFFFFF; }"
      ].join("\n")
    });

    let buf = "";
    const previewCounts: number[] = [];
    for (let i = 0; i < fullArgs.length; i += 5) {
      buf += fullArgs.slice(i, i + 5);
      const extracted = extractStreamingDslArg(buf);
      if (!extracted) continue;
      const scanned = scanRawDslBlocks(extracted.dsl);
      if (scanned.lastCompleteEnd > 0) {
        const preview = previewStreamedDslBlocks(doc, [
          { page: extracted.pageId, source: extracted.dsl.slice(0, scanned.lastCompleteEnd) }
        ]);
        if (preview) previewCounts.push(preview.applied);
      }
    }

    const final = extractStreamingDslArg(fullArgs);
    expect(final?.closed).toBe(true);
    expect(final?.pageId).toBe("Page 2");
    expect(final?.dsl).toContain('Say "Hi"');
    expect(previewCounts.length).toBeGreaterThan(0);
    expect(previewCounts[previewCounts.length - 1]).toBeGreaterThanOrEqual(2);
  });

  it("salvages complete blocks from truncated _raw tool arguments", async () => {
    const state = makeExec(createEmptyDocument());
    const rawArgs =
      '{"dsl":"#ok1 frame \'Ok 1\' { width: 100px; height: 60px; background: #112233; }\\n' +
      "#ok2 frame 'Ok 2' { width: 100px; height: 60px; background: #445566; }\\n" +
      "#cut frame 'Half' { width: 100px; heig";
    const salvaged = salvageTruncatedDslFromRaw(rawArgs);
    expect(salvaged?.truncated).toBe(true);
    expect(salvaged?.dsl).toContain("#ok2");
    expect(salvaged?.dsl).not.toContain("#cut");

    const res = await executeAgentTool(
      "edit_canvas",
      { _raw: rawArgs, _parseError: "Unterminated string" },
      state.exec
    );
    expect(res.ok, res.output).toBe(true);
    const parsed = JSON.parse(res.output) as { appliedCount: number; truncated?: boolean; hint?: string };
    expect(parsed.appliedCount).toBe(2);
    expect(parsed.truncated).toBe(true);
    expect(parsed.hint).toContain("truncated");
    expect(getActivePage(state.getDoc()).children.map((e) => e.id)).toEqual(["ok1", "ok2"]);
  });

  it("runs inspect_node -> edit_canvas -> capture_preview -> summary with live streaming and auto-check", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "hero", type: "frame", name: "Hero", x: 0, y: 0, width: 320, height: 180, children: [] }
    ] as unknown as DesignDocument["pages"][0]["children"];
    const { host, previews, getDoc, exportCount, checkCount } = makeHost(doc);
    let round = 0;

    globalThis.fetch = (async () => {
      round += 1;
      if (round === 1) {
        return sseChunks([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "inspect_node", arguments: '{"id":"hero"}' } }] } }] }
        ]);
      }
      if (round === 2) {
        const args = JSON.stringify({
          dsl: "#hero { background: #1A1C24; }\n#title text 'Title' in #hero { content: 'Hello'; font: 600 18px/1.2 Inter, sans-serif; color: #FFFFFF; }"
        });
        const mid = Math.floor(args.length / 2);
        return sseChunks([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: "c2", function: { name: "edit_canvas", arguments: args.slice(0, mid) } }] } }] },
          { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(mid) } }] } }] }
        ]);
      }
      if (round === 3) {
        return sseChunks([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: "c3", function: { name: "capture_preview", arguments: "{}" } }] } }] }
        ]);
      }
      return sseChunks([
        { choices: [{ delta: { content: "Updated hero background and added title." } }] }
      ]);
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Style hero and add title",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(res.mutated).toBe(true);
    expect(round).toBe(4);
    expect(previews.length).toBeGreaterThan(0);
    expect(exportCount()).toBe(1);
    expect(checkCount()).toBe(1);
    expect(res.assistantText).toContain("Updated hero background");
    const hero = getActivePage(getDoc()).children.find((e) => e.id === "hero") as FrameElement;
    expect(hero.children.some((c) => c.id === "title")).toBe(true);
  });

  it("prunes oversized edit_canvas dsl arguments older than the 6 most recent tool calls", () => {
    const messages: AdapterMessage[] = [{ role: "user", content: "Build layout" }];
    for (let i = 1; i <= 8; i += 1) {
      const dsl = `#box_${i} frame 'Box ${i}' { width: 100px; height: 40px; } /* ${"x".repeat(900)} */`;
      messages.push({
        role: "assistant",
        content: "",
        toolCalls: [{ id: `tc_${i}`, name: "edit_canvas", arguments: { dsl } }]
      });
      messages.push({
        role: "tool",
        toolCallId: `tc_${i}`,
        name: "edit_canvas",
        content: JSON.stringify({ ok: true, appliedCount: 1, detail: "y".repeat(300) })
      });
    }

    const pruned = computePrunedMessages(messages, { keepRecentTools: 6 });
    expect(pruned.changed).toBe(true);
    expect(pruned.tokensFreed).toBeGreaterThan(0);

    const getCallDsl = (idx: number): string => {
      const m = pruned.messages[1 + (idx - 1) * 2];
      return m.role === "assistant" ? String(m.toolCalls?.[0]?.arguments?.dsl ?? "") : "";
    };
    expect(getCallDsl(1)).toMatch(/^\[earlier edit_canvas dsl omitted — \d+ chars\]$/);
    expect(getCallDsl(2)).toMatch(/^\[earlier edit_canvas dsl omitted — \d+ chars\]$/);
    for (let i = 3; i <= 8; i += 1) {
      expect(getCallDsl(i)).toContain(`#box_${i}`);
      expect(getCallDsl(i)).not.toContain("omitted");
    }
  });

  it("reports missing dsl instead of truncatedOrMalformedJson when _raw is a valid JSON object without dsl", async () => {
    const state = makeExec(createEmptyDocument());
    const res = await executeAgentTool("edit_canvas", { _raw: "{}", _parseError: "missing" }, state.exec);
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as { error?: string; truncatedOrMalformedJson?: boolean };
    expect(parsed.error).toContain("non-empty `dsl` string");
    expect(parsed.truncatedOrMalformedJson).toBeUndefined();
  });

  it("does not prematurely trigger repeatedErrorStopped across 3 distinct single-block edit_canvas errors", async () => {
    const { host } = makeHost(createEmptyDocument());
    const dsls = [
      "#a frame 'A' { width: 100px; height: 40px; bogusOne: 1; }",
      "#b frame 'B' { width: 100px; height: 40px; bogusTwo: 2; }",
      "#c frame 'C' { width: 100px; height: 40px; bogusThree: 3; }"
    ];
    let round = 0;
    globalThis.fetch = (async () => {
      round += 1;
      if (round <= 3) {
        return sseChunks([
          { choices: [{ delta: { tool_calls: [{ index: 0, id: `e${round}`, function: { name: "edit_canvas", arguments: JSON.stringify({ dsl: dsls[round - 1] }) } }] } }] }
        ]);
      }
      return sseChunks([{ choices: [{ delta: { content: "Fixed." } }] }]);
    }) as typeof fetch;

    const res = await runAgentTurn({
      host,
      config: { ...defaultByokConfig(), provider: "openai", apiKey: "sk-test", model: "gpt-4o" },
      strings: getStrings("en"),
      userPrompt: "Try three edits",
      selectedIds: new Set(),
      signal: new AbortController().signal,
      onUpdate: () => {}
    });

    expect(res.error).toBeUndefined();
    expect(round).toBe(4);
    expect(res.assistantText).toContain("Fixed.");
  });

  it("folds oblique font shorthand to italic", async () => {
    const state = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      { dsl: "#t text 'Oblique' { content: 'Hi'; font: oblique 16px Inter, sans-serif; color: #FFFFFF; }" },
      state.exec
    );
    expect(res.ok, res.output).toBe(true);
    const el = getActivePage(state.getDoc()).children.find((e) => e.id === "t") as { style?: { fontStyle?: string } };
    expect(el.style?.fontStyle).toBe("italic");
  });

  it("auto-spaces unpositioned top-level components instead of stacking them at (0, 0)", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "@add-page 'Components' as #comps;",
      "#ic_a frame 'Icon A' { width: 15px; height: 15px; position: absolute; }",
      "#ic_b frame 'Icon B' { width: 15px; height: 15px; position: absolute; }",
      "#ic_c frame 'Icon C' { width: 15px; height: 15px; position: absolute; }",
      "#ic_zero frame 'Explicit Zero' { x: 0; y: 0; width: 15px; height: 15px; }",
      "@component #ic_a;",
      "@component #ic_b;",
      "@component #ic_c;"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const comps = state.getDoc().pages!.find((p) => p.name === "Components")!.children;
    const byId = Object.fromEntries(comps.map((c) => [c.id, c]));
    expect(byId.ic_a.x).toBe(0);
    expect(byId.ic_b.x).toBe(39);
    expect(byId.ic_c.x).toBe(78);
    expect(byId.ic_zero.x).toBe(0);
  });

  it("treats @instance overrides matching master defaults as idempotent while still rejecting non-overridable props", async () => {
    const state = makeExec(createEmptyDocument());
    const setup = [
      "@add-page 'Components' as #comps;",
      "#row frame 'Row' { width: 200px; height: 32px; display: flex; flex-direction: row; children: #lbl; }",
      "#lbl text 'Label' { content: 'New'; font: 400 14px/1 Inter, sans-serif; color: #222222; }",
      "@component #row;",
      "@page 'Page 1';",
      "#nav frame 'Nav' { width: 220px; height: 200px; display: flex; flex-direction: column; }",
      "@instance #row_1 of #row in #nav { width: fill; override 'lbl' content: 'New'; }",
      "@instance #row_2 of #row in #nav { width: fill; override 'lbl' content: 'Projects'; }"
    ].join("\n");
    const okRes = await executeAgentTool("edit_canvas", { dsl: setup }, state.exec);
    expect(okRes.ok, okRes.output).toBe(true);
    const nav = getActivePage(state.getDoc()).children.find((e) => e.id === "nav") as FrameElement;
    expect(nav.children.map((c) => c.id)).toEqual(["row_1", "row_2"]);
    const row1 = nav.children[0] as { overrides?: unknown[] };
    const row2 = nav.children[1] as { overrides?: unknown[] };
    expect(row1.overrides ?? []).toHaveLength(0);
    expect(row2.overrides).toContainEqual({ targetId: "lbl", property: "content", value: "Projects" });

    const badRes = await executeAgentTool(
      "edit_canvas",
      { dsl: "@instance #row_3 of #row in #nav { override 'lbl' width: 120px; }" },
      state.exec
    );
    expect(badRes.ok).toBe(false);
    expect(badRes.output).toContain("not overridable");
  });

  it("applies CSS background and border shorthands directly on instance elements", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "@add-page 'Components' as #comps;",
      "#card frame 'Card' { width: 200px; height: 40px; background: #111111; border: 1px solid #333333; }",
      "@component #card;",
      "@page 'Page 1';",
      "@instance #c_active of #card { background: rgba(255,255,255,0.92); border: 1px solid #E0E0E0; }",
      "@instance #c_clear of #card { background: none; border: none; }",
      "@instance #c_inherit of #card {}"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const els = Object.fromEntries(getActivePage(state.getDoc()).children.map((e) => [e.id, e as unknown as Record<string, unknown>]));
    expect(els.c_active.fills).toEqual([{ type: "solid", color: "rgba(255,255,255,0.92)" }]);
    expect(els.c_active.strokes).toEqual([expect.objectContaining({ color: "#E0E0E0", width: 1 })]);
    expect(els.c_clear.fills).toEqual([]);
    expect(els.c_clear.strokes).toEqual([]);
    expect(els.c_inherit.fills).toBeUndefined();
    expect(els.c_inherit.strokes).toBeUndefined();
  });

  it("hints the target page when a referenced element exists on another page", async () => {
    const state = makeExec(createEmptyDocument());
    const setup = await executeAgentTool(
      "edit_canvas",
      { dsl: "@add-page 'Components' as #comps;\n#nav_item frame 'Nav Item' { width: 200px; height: 32px; }" },
      state.exec
    );
    expect(setup.ok, setup.output).toBe(true);

    const errRes = await executeAgentTool("edit_canvas", { pageId: "Page 1", dsl: "@component #nav_item;" }, state.exec);
    expect(errRes.ok).toBe(false);
    const parsed = JSON.parse(errRes.output) as { failed?: Array<{ error?: string }> };
    expect(parsed.failed?.[0]?.error).toContain('found on page "Components"');
  });

  it("emits a root-fill layoutWarning when a top-level element uses width: fill outside any frame", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "#s1 frame 'Screen' { width: 390px; height: 844px; display: flex; flex-direction: column; }",
      "#orphan frame 'Hourly Card' { width: fill; height: 116px; background: #223355; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const parsed = JSON.parse(res.output) as { layoutWarnings?: string[] };
    expect(parsed.layoutWarnings?.some((w) => w.includes("root-fill: #orphan") && w.includes("in #<parent>"))).toBe(true);
    expect(parsed.layoutWarnings?.some((w) => w.startsWith("zero-size: #orphan"))).toBe(false);
  });

  it("accepts `#id instance of #comp` sugar, resolves override targets by layer name, strips `#` on componentId, and hints icon swaps", async () => {
    const state = makeExec(createEmptyDocument());
    const setup = [
      "@add-page 'Components' as #comps;",
      "#ic_sun component 'Icon Sun' { width: 16px; height: 16px; background: #FFD27A; }",
      "#ic_cloud component 'Icon Cloud' { width: 16px; height: 16px; background: #A8C0E8; }",
      "#chip component 'Hourly Chip' { width: 60px; height: 90px; display: flex; flex-direction: column; children: #chip_t, #chip_ic; }",
      "#chip_t text 'Time' { content: 'Now'; font: 500 12px/1 Inter, sans-serif; color: #FFFFFF; }",
      "@instance #chip_ic of #ic_sun in #chip;",
      "@page 'Page 1';",
      "#row frame 'Row' { width: 300px; height: 100px; display: flex; flex-direction: row; }",
      "#h1 instance of #chip in #row { override 'Time' content: '11AM'; override 'Icon Sun' componentId: '#ic_cloud'; }",
      "#h2 instance 'Direct' in #row { componentId: #chip; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl: setup }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const row = getActivePage(state.getDoc()).children.find((e) => e.id === "row") as FrameElement;
    expect(row.children.map((c) => c.id)).toEqual(["h1", "h2"]);
    const h1 = row.children[0] as { overrides?: unknown[] };
    const h2 = row.children[1] as { componentId?: string };
    expect(h1.overrides).toContainEqual({ targetId: "chip_t", property: "content", value: "11AM" });
    expect(h1.overrides).toContainEqual({ targetId: "chip_ic", property: "componentId", value: "ic_cloud" });
    expect(h2.componentId).toBe("chip");

    const badSlot = await executeAgentTool(
      "edit_canvas",
      { dsl: "@instance #h3 of #chip in #row { override 'MissingSlot' content: 'X'; }" },
      state.exec
    );
    expect(badSlot.ok).toBe(false);
    expect(badSlot.output).toContain("Available slots:");
    expect(badSlot.output).toContain("chip_t");

    const badIcon = await executeAgentTool(
      "edit_canvas",
      { dsl: "@instance #h4 of #chip in #row { override 'Time' icon: 'lucide:cloud'; }" },
      state.exec
    );
    expect(badIcon.ok).toBe(false);
    expect(badIcon.output).toContain("componentId");
  });

  it("allows unchanged children in a patch block idempotently while rejecting reordered children", async () => {
    const state = makeExec(createEmptyDocument());
    const setup = await executeAgentTool(
      "edit_canvas",
      {
        dsl: [
          "#card frame 'Card' { width: 160px; height: 60px; display: flex; flex-direction: column; children: #a, #b; }",
          "#a text 'A' { content: 'A'; font: 400 12px/1 Inter, sans-serif; color: #FFFFFF; }",
          "#b text 'B' { content: 'B'; font: 400 12px/1 Inter, sans-serif; color: #FFFFFF; }"
        ].join("\n")
      },
      state.exec
    );
    expect(setup.ok, setup.output).toBe(true);

    const sameKids = await executeAgentTool(
      "edit_canvas",
      { dsl: "#card { height: 72px; children: #a, #b; }" },
      state.exec
    );
    expect(sameKids.ok, sameKids.output).toBe(true);
    const card = getActivePage(state.getDoc()).children.find((e) => e.id === "card") as FrameElement;
    expect(card.height).toBe(72);

    const changedKids = await executeAgentTool(
      "edit_canvas",
      { dsl: "#card { children: #b, #a; }" },
      state.exec
    );
    expect(changedKids.ok).toBe(false);
    expect(changedKids.output).toContain("cannot be changed inside a patch block");
  });

  it("normalizes color-string entries in fills[] overrides without crashing", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "@add-page 'Components' as #comps;",
      "#m_detail component 'Detail' { width: 160px; height: 80px; display: flex; flex-direction: row; children: #dot; }",
      "#dot ellipse 'Dot' { width: 8px; height: 8px; background: #FFD27A; }",
      "@page 'Page 1';",
      "@instance #d1 of #m_detail { override 'dot' fills: [\"#5AC8FA\"]; }",
      "#box rect 'Box' { width: 40px; height: 40px; background: #111111; }",
      "#box { fills: [\"#FF9F0A\"]; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const els = getActivePage(state.getDoc()).children;
    const d1 = els.find((e) => e.id === "d1") as { overrides?: unknown[] };
    const box = els.find((e) => e.id === "box") as { fills?: unknown[] };
    expect(d1.overrides).toContainEqual({
      targetId: "dot",
      property: "fills",
      value: [{ type: "solid", color: "#5AC8FA" }]
    });
    expect(box.fills).toEqual([{ type: "solid", color: "#FF9F0A" }]);
  });

  it("remembers forward children declarations across consecutive edit_canvas calls and live streaming previews", async () => {
    const state = makeExec(createEmptyDocument());
    const batch1 = [
      "@page 'Page 1';",
      "#s1 frame 'Today' { width: 390px; height: 844px; display: flex; flex-direction: column; children: #s1_hero, #s1_hcard, #s1_grid; }",
      "#s1_hero frame 'Hero' { width: fill; height: 180px; background: #1A2B4C; }"
    ].join("\n");
    const res1 = await executeAgentTool("edit_canvas", { dsl: batch1 }, state.exec);
    expect(res1.ok, res1.output).toBe(true);

    const batch2 = [
      "#s1_hcard frame 'Hourly Card' { width: fill; height: 116px; background: #223355; }",
      "#s1_grid frame 'Details' { width: fill; height: 160px; background: #223355; }"
    ].join("\n");

    const preview = previewStreamedDslBlocks(state.getDoc(), [{ source: batch2 }], state.exec.pendingParents);
    expect(preview).not.toBeNull();
    const previewS1 = getActivePage(preview!.doc).children.find((e) => e.id === "s1") as FrameElement;
    expect(previewS1.children.map((c) => c.id)).toEqual(["s1_hero", "s1_hcard", "s1_grid"]);

    const res2 = await executeAgentTool("edit_canvas", { dsl: batch2 }, state.exec);
    expect(res2.ok, res2.output).toBe(true);
    const parsed2 = JSON.parse(res2.output) as { layoutWarnings?: string[] };
    expect(parsed2.layoutWarnings ?? []).toEqual([]);
    const topIds = getActivePage(state.getDoc()).children.map((e) => e.id);
    expect(topIds).toEqual(["s1"]);
    const s1 = getActivePage(state.getDoc()).children[0] as FrameElement;
    expect(s1.children.map((c) => c.id)).toEqual(["s1_hero", "s1_hcard", "s1_grid"]);
  });

  it("prefers exact case-sensitive slot match when names differ only by case (e.g. Day vs day)", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "@add-page 'Components' as #comps;",
      "#day_row component 'Day Row' { width: 320px; height: 40px; display: flex; flex-direction: row; children: #dr_left; }",
      "#dr_left frame 'Day' { width: 100px; height: 24px; display: flex; flex-direction: row; children: #dr_day; }",
      "#dr_day text 'day' { content: 'Mon'; font: 500 14px/1 Inter, sans-serif; color: #FFFFFF; }",
      "@page 'Page 1';",
      "@instance #dr1 of #day_row { override 'day' content: 'Tue'; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const dr1 = getActivePage(state.getDoc()).children.find((e) => e.id === "dr1") as { overrides?: unknown[] };
    expect(dr1.overrides).toContainEqual({ targetId: "dr_day", property: "content", value: "Tue" });
  });

  it("supports override declarations inside regular #instance patch blocks", async () => {
    const state = makeExec(createEmptyDocument());
    const setup = [
      "@add-page 'Components' as #comps;",
      "#tabbar component 'Tab Bar' { width: 390px; height: 64px; display: flex; flex-direction: row; children: #tab1; }",
      "#tab1 text 'Tab 1' { content: 'Home'; font: 500 12px/1 Inter, sans-serif; color: #888888; }",
      "@page 'Page 1';",
      "@instance #tabbar2 of #tabbar;"
    ].join("\n");
    expect((await executeAgentTool("edit_canvas", { dsl: setup }, state.exec)).ok).toBe(true);

    const patchRes = await executeAgentTool(
      "edit_canvas",
      { dsl: `#tabbar2 { opacity: 0.95; override 'tab1' fills: ["#0A84FF"]; }` },
      state.exec
    );
    expect(patchRes.ok, patchRes.output).toBe(true);
    const tb = getActivePage(state.getDoc()).children.find((e) => e.id === "tabbar2") as {
      opacity?: number;
      overrides?: unknown[];
    };
    expect(tb.opacity).toBe(0.95);
    expect(tb.overrides).toContainEqual({
      targetId: "tab1",
      property: "fills",
      value: [{ type: "solid", color: "#0A84FF" }]
    });
  });

  it("returns actionable hints when icon or photo is authored as a property on non-icon/photo nodes", async () => {
    const state = makeExec(createEmptyDocument());
    const iconRes = await executeAgentTool(
      "edit_canvas",
      { dsl: "#ic frame 'Icon' { width: 20px; height: 20px; icon: 'lucide:sun'; }" },
      state.exec
    );
    expect(iconRes.ok).toBe(false);
    expect(iconRes.output).toContain("#id icon");

    const photoRes = await executeAgentTool(
      "edit_canvas",
      { dsl: "#av ellipse 'Avatar' { width: 32px; height: 32px; photo: 'portrait'; }" },
      state.exec
    );
    expect(photoRes.ok).toBe(false);
    expect(photoRes.output).toContain("#id photo");
  });
});
