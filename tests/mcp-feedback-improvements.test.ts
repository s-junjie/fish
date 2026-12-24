import { describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { reuseSuggestions } from "../src/core/component-suggestions";
import { toCssElementView } from "../src/core/dsl/css-view";
import { getActivePage } from "../src/core/dsl/document-ops";
import { normalizeRuntimeDocument } from "../src/core/dsl/normalize/runtime-document";
import { runCheckWith } from "../src/core/check-report-core";
import { validateDocument } from "../src/core/validate";
import type { DesignDocument, FrameElement } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { inspectElement, formatInspection } from "../src/plugins/_shared/agent-core/inspect";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { runMcpToolCall } from "../src/plugins/agent/transport/mcp-tool-runner";

function makeExec(initial: DesignDocument) {
  let current = initial;
  const touched = new Set<string>();
  const exec: ToolExecContext = {
    host: {
      exportCanvasPng: vi.fn(async () => "data:image/png;base64,AAAA")
    } as unknown as PluginHostContext,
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
      preview: () => {},
      commit: (next) => {
        current = next;
      },
      cancel: () => {}
    },
    markDirty: () => {}
  };
  return { exec, getDoc: () => current };
}

function makeMcpHost() {
  let doc = createEmptyDocument();
  const docRef = {
    get current() {
      return doc;
    },
    set current(next: DesignDocument) {
      doc = next;
    }
  };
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
    commitSnapshot: (next) => {
      doc = next;
    },
    beginTransaction: () => ({
      preview: () => {},
      commit: (next) => {
        doc = next;
      },
      cancel: () => {}
    }),
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    saveToBridge: async () => ({ ok: true })
  };
  return { host, getDoc: () => doc };
}

describe("MCP feedback improvements", () => {
  it("warns on unresolved children references in edit_canvas", async () => {
    const state = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: "#f_chart frame 'Chart' { width: 350px; height: 200px; display: flex; flex-direction: column; children: #f_chart_bars; }"
      },
      state.exec
    );
    expect(res.ok, res.output).toBe(true);
    const parsed = JSON.parse(res.output) as { warnings?: string[] };
    expect(parsed.warnings?.some((w) => w.includes("unresolved child #f_chart_bars") && w.includes("#f_chart"))).toBe(true);
  });

  it("persists pendingParents across consecutive MCP edit_canvas calls on the same docRef", async () => {
    const env = makeMcpHost();
    const first = await runMcpToolCall(
      env.host,
      "edit_canvas",
      {
        dsl: "#parent frame 'Parent' { width: 300px; height: 200px; display: flex; flex-direction: column; children: #late_child; }"
      },
      "TestAgent"
    );
    expect(first.ok, first.output).toBe(true);

    const second = await runMcpToolCall(
      env.host,
      "edit_canvas",
      {
        dsl: "#late_child text 'Late' { content: 'Hi'; font: 14px Inter, sans-serif; color: #FFFFFF; }"
      },
      "TestAgent"
    );
    expect(second.ok, second.output).toBe(true);
    const parent = getActivePage(env.getDoc()).children.find((e) => e.id === "parent") as FrameElement;
    expect(parent.children.map((c) => c.id)).toEqual(["late_child"]);
  });

  it("surfaces deduplicated adapted notes for folded/ignored properties in edit_canvas", async () => {
    const state = makeExec(createEmptyDocument());
    const dsl = [
      "#row1 frame 'Row 1' { width: 200px; height: 40px; display: inline-flex; flex-shrink: 0; align: center; }",
      "#row2 frame 'Row 2' { width: 200px; height: 40px; display: inline-flex; flex-shrink: 0; }"
    ].join("\n");
    const res = await executeAgentTool("edit_canvas", { dsl }, state.exec);
    expect(res.ok, res.output).toBe(true);
    const parsed = JSON.parse(res.output) as { adapted?: string[] };
    expect(parsed.adapted?.some((a) => a.includes('folded "inline-flex" to "flex"') && a.includes("×2"))).toBe(true);
    expect(parsed.adapted?.some((a) => a.includes('ignored "flex-shrink"') && a.includes("×2"))).toBe(true);
    expect(parsed.adapted?.some((a) => a.includes('"align" folded into "align-items"'))).toBe(true);
  });

  it("fails fast on invalid pattern motif instead of silently defaulting to dots", async () => {
    const state = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: `#p rect 'Pat' { width: 100px; height: 100px; fills: [{"type":"pattern","motif":"swirls","foreground":"#FFFFFF"}]; }`
      },
      state.exec
    );
    expect(res.ok).toBe(false);
    expect(res.output).toContain("swirls");
  });

  it("does not duplicate op prefix on insert failure or misuse fail hint arg in add-page", () => {
    const doc = createEmptyDocument();
    const dupPage = applyOps(doc, [{ op: "add-page", name: doc.pages[0].name }]);
    expect(dupPage.outcomes[0].ok).toBe(false);
    expect(dupPage.outcomes[0].id).toBeUndefined();
    expect(dupPage.outcomes[0].detail).toContain("already exists");

    const compiled = compileFlatDsl("#child frame 'C' in #missing { width: 10px; height: 10px; }");
    const res = sandboxApplyDslBlocks(doc, compiled.blocks);
    expect(res.ok).toBe(false);
    expect(res.results[0].error).not.toContain("insert: insert:");
  });

  it("puts failedLines first and condenses keptLines on large partial failures", async () => {
    const state = makeExec(createEmptyDocument());
    const lines = Array.from(
      { length: 12 },
      (_, i) => `#b${i + 1} frame 'B${i + 1}' { width: 60px; height: 40px; background: #222222; }`
    );
    lines.push("#bad frame 'Bad' { width: 60px; height: 40px; bogusProp: 1; }");
    const res = await executeAgentTool("edit_canvas", { dsl: lines.join("\n") }, state.exec);
    expect(res.ok).toBe(false);
    const parsed = JSON.parse(res.output) as { hint: string; keptLines?: string; failedLines?: string };
    expect(parsed.hint.startsWith("Fix and send only line 13")).toBe(true);
    expect(parsed.hint).toContain("12 blocks");
    expect(parsed.keptLines).toBe("lines 1–12");
  });

  it("exposes spans and component override caveats in schema_lookup, inspectElement, reuseSuggestions, and capture_preview", async () => {
    expect(lookupSchema("text").snippets.text).toContain("spans:");
    expect(lookupSchema("component").snippets.component).toContain("NOT width/height");

    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "cmp",
        type: "component",
        name: "Row",
        x: 0,
        y: 0,
        width: 200,
        height: 40,
        children: [{ id: "lbl", type: "text", name: "Label", x: 0, y: 0, width: 100, height: 20, content: "Mon" }]
      },
      {
        id: "r1",
        type: "frame",
        name: "R1",
        x: 0,
        y: 60,
        width: 200,
        height: 40,
        children: [
          { id: "r1_ic", type: "path", name: "Icon", x: 0, y: 0, width: 16, height: 16, d: "M0 0L10 10" },
          { id: "r1_bar", type: "rect", name: "Bar", x: 20, y: 0, width: 40, height: 8 }
        ]
      },
      {
        id: "r2",
        type: "frame",
        name: "R2",
        x: 0,
        y: 110,
        width: 200,
        height: 40,
        children: [
          { id: "r2_ic", type: "path", name: "Icon", x: 0, y: 0, width: 16, height: 16, d: "M0 10L10 0" },
          { id: "r2_bar", type: "rect", name: "Bar", x: 20, y: 0, width: 90, height: 8 }
        ]
      },
      {
        id: "r3",
        type: "frame",
        name: "R3",
        x: 0,
        y: 160,
        width: 200,
        height: 40,
        children: [
          { id: "r3_ic", type: "path", name: "Icon", x: 0, y: 0, width: 16, height: 16, d: "M0 0L10 10" },
          { id: "r3_bar", type: "rect", name: "Bar", x: 20, y: 0, width: 60, height: 8 }
        ]
      },
      {
        id: "r4",
        type: "frame",
        name: "R4",
        x: 0,
        y: 210,
        width: 200,
        height: 40,
        children: [
          { id: "r4_ic", type: "path", name: "Icon", x: 0, y: 0, width: 16, height: 16, d: "M0 0L10 10" },
          { id: "r4_bar", type: "rect", name: "Bar", x: 20, y: 0, width: 50, height: 8 }
        ]
      }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const masterInfo = inspectElement(doc, "cmp", { allSlots: true })!;
    expect(masterInfo.master?.slotsTotal).toBe(1);
    expect(masterInfo.master?.slots[0].id).toBe("lbl");
    expect(masterInfo.master?.overridableByType?.text).toContain("content");
    expect(formatInspection(masterInfo)).toContain("1 in master");

    const suggestions = reuseSuggestions(doc);
    expect(suggestions[0].message).toContain("fixed child sizes differ");
    expect(suggestions[0].message).toContain("componentId");

    const state = makeExec(doc);
    const preview = await executeAgentTool("capture_preview", { elementId: "cmp" }, state.exec);
    expect(preview.ok).toBe(true);
    expect(JSON.parse(preview.output).bounds).toEqual({ width: 200, height: 40 });
  });

  it("preserves explicit fills: [] on path elements instead of falling back", async () => {
    const state = makeExec(createEmptyDocument());
    const res = await executeAgentTool(
      "edit_canvas",
      {
        dsl: `#p path 'Cockpit' { width: 120px; height: 60px; d: "M0,60 L40,10 L120,0"; fills: []; strokes: [{"width":2,"color":"#FF6A00"}]; }`
      },
      state.exec
    );
    expect(res.ok, res.output).toBe(true);
    const p = getActivePage(state.getDoc()).children.find((e) => e.id === "p") as { fills?: unknown[] };
    expect(p.fills).toEqual([]);
  });

  it("projects single drop-shadow on text as text-shadow and keeps box-shadow on shapes", () => {
    const doc = createEmptyDocument();
    const shadow = { type: "drop-shadow" as const, offset: { x: 0, y: 0 }, blur: 12, color: "rgba(255,100,0,0.8)" };
    const textCss = toCssElementView(
      { id: "t", type: "text", name: "T", x: 0, y: 0, width: 100, height: 30, content: "88", effects: [shadow] } as never,
      doc
    );
    expect(textCss["text-shadow"]).toBe("0px 0px 12px rgba(255,100,0,0.8)");
    expect(textCss["box-shadow"]).toBeUndefined();

    const rectCss = toCssElementView(
      { id: "r", type: "rect", name: "R", x: 0, y: 0, width: 40, height: 40, effects: [shadow] } as never,
      doc
    );
    expect(rectCss["box-shadow"]).toBe("0px 0px 12px rgba(255,100,0,0.8)");
    expect(rectCss["text-shadow"]).toBeUndefined();
  });

  it("restores visible: true when switching a hidden element from display: none back to display: flex", async () => {
    const state = makeExec(createEmptyDocument());
    expect(
      (await executeAgentTool("edit_canvas", { dsl: "#box frame 'Box' { width: 100px; height: 60px; display: none; }" }, state.exec)).ok
    ).toBe(true);
    const hidden = getActivePage(state.getDoc()).children.find((e) => e.id === "box") as { visible?: boolean };
    expect(hidden.visible).toBe(false);

    const restored = await executeAgentTool("edit_canvas", { dsl: "#box { display: flex; }" }, state.exec);
    expect(restored.ok, restored.output).toBe(true);
    const after = getActivePage(state.getDoc()).children.find((e) => e.id === "box") as { visible?: boolean };
    expect(after.visible).toBe(true);
    expect(JSON.parse(restored.output).adapted?.some((n: string) => n.includes('restored "visible: true"'))).toBe(true);
  });

  it("provides actionable hints for invalid child/parent selectors and exposes recipes/gradient-stroke/mask snippets", () => {
    const bad = compileFlatDsl("#p frame 'P' { children: no_hash; parent: raw_parent; }");
    const childDiag = bad.diagnostics.find((d) => d.message.includes("invalid child selector"));
    const parentDiag = bad.diagnostics.find((d) => d.message.includes("invalid parent selector"));
    expect(childDiag?.hint).toContain("#no_hash");
    expect(parentDiag?.hint).toContain("#raw_parent");

    expect(lookupSchema("recipes").snippets.recipes).toContain("fills: []");
    expect(lookupSchema("stroke").snippets.stroke).toContain("linear-gradient");
    expect(lookupSchema("clipPath").snippets.mask).toContain("isMask: true");
  });

  it("tags low-contrast findings with code low-contrast, softens glowing text wording, and filters via excludeCodes", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "bg",
        type: "frame",
        name: "BG",
        x: 0,
        y: 0,
        width: 300,
        height: 120,
        fills: [{ type: "solid", color: "#FF6A00" }],
        children: [
          {
            id: "glow_num",
            type: "text",
            name: "RPM",
            x: 10,
            y: 10,
            width: 100,
            height: 40,
            content: "8200",
            fills: [{ type: "solid", color: "#FFFFFF" }],
            style: { fontSize: 32, fontFamily: "Inter, sans-serif" },
            effects: [{ type: "drop-shadow", offset: { x: 0, y: 0 }, blur: 10, color: "#FF4500" }]
          }
        ]
      }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const diags = validateDocument(doc);
    const low = diags.find((d) => d.code === "low-contrast");
    expect(low).toBeDefined();
    expect(low?.message).toContain("ignores text glow/shadow");
    expect(low?.message).not.toContain("will not read");

    const state = makeExec(doc);
    state.exec.host.checkLive = async () =>
      runCheckWith(doc, { geometry: true }, normalizeRuntimeDocument).report;
    const filtered = await executeAgentTool(
      "check_design",
      { scope: "all", excludeCodes: ["low-contrast"] },
      state.exec
    );
    expect(filtered.ok).toBe(true);
    const findings = (JSON.parse(filtered.output) as { findings: Array<{ code?: string }> }).findings;
    expect(findings.some((f) => f.code === "low-contrast")).toBe(false);
  });
});
