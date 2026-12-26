import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { reuseSuggestions } from "../src/core/component-suggestions";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { reconDocument } from "../src/plugins/_shared/agent-core/brief";
import { compileFlatDsl, FLAT_DSL_AT_RULES } from "../src/plugins/_shared/agent-core/flat-dsl";
import { NODE_BLOCK_TYPES } from "../src/plugins/_shared/agent-core/flat-dsl/types";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { executeFishDslFences } from "../src/plugins/agent/engine/dsl-turn";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-commit";
import { collectPreviewAnnotationBoxes } from "../src/plugins/agent/engine/preview-annotate";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { FlatDslStreamScanner, previewStreamedDslBlocks } from "../src/plugins/agent/engine/stream-dsl";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";
import { getStrings } from "../src/plugins/agent/i18n";

function makeExec(doc: DesignDocument, hostOverrides: Partial<PluginHostContext> = {}): ToolExecContext {
  let current = doc;
  const host = {
    ui: {
      Button: (() => null) as never,
      SegmentedControl: (() => null) as never,
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: { current: doc },
    primarySelected: null,
    commitSnapshot: () => {},
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    ...hostOverrides
  } as unknown as PluginHostContext;
  return {
    host,
    selectedIds: new Set<string>(),
    beforeDoc: createEmptyDocument(),
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
    markDirty: () => {}
  };
}

describe("Takeaway 1: Compact Flat DSL Delta Reference in AGENT_SYSTEM_PROMPT", () => {
  it("covers all element types and at-rules within the 4500-byte prompt budget", () => {
    expect(AGENT_SYSTEM_PROMPT.length).toBeLessThan(4500);
    for (const t of NODE_BLOCK_TYPES) {
      expect(AGENT_SYSTEM_PROMPT, `type ${t}`).toContain(`\`${t}\``);
    }
    for (const rule of FLAT_DSL_AT_RULES) {
      expect(AGENT_SYSTEM_PROMPT, `at-rule @${rule}`).toContain(`@${rule}`);
    }
    const propsLine = AGENT_SYSTEM_PROMPT.split("\n").find((l) => l.startsWith("- Props:")) ?? "";
    expect(propsLine.length).toBeGreaterThan(0);
    expect(propsLine).not.toContain("flex-shrink");
  });
});

describe("Takeaway 2: Strict silent-drop rejections & exact line-range resume feedback", () => {
  it("hints to patch when a create block reuses an existing id", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "userMsgRow", type: "frame", name: "User Message", x: 0, y: 0, width: 100, height: 20 }
    ] as unknown as DesignDocument["pages"][0]["children"];
    const compiled = compileFlatDsl(`#userMsgRow frame "User Message" { width: 100px; height: 20px; }`);
    const res = sandboxApplyDslBlocks(doc, compiled.blocks);
    expect(res.ok).toBe(false);
    const failed = res.results.find((r) => r.blockId === "userMsgRow");
    expect(failed?.error).toContain("already used");
    expect(failed?.hint).toContain("bare #userMsgRow");
  });
  it("rejects malformed header tokens, invalid index, bad inline JSON, and children/parent in patch blocks", () => {
    const headerBad = compileFlatDsl(`#box frame "Box" inside #root { width: 100px; height: 40px; }`);
    expect(headerBad.diagnostics.some((d) => d.message.includes('unexpected header token "inside"'))).toBe(true);

    const atBad = compileFlatDsl(`#box frame "Box" at 10, 20 { width: 100px; height: 40px; }`);
    expect(atBad.diagnostics.some((d) => d.message.includes('invalid "at" clause'))).toBe(true);

    const idxBad = compileFlatDsl(`#box frame "Box" { index: first; width: 100px; height: 40px; }`);
    expect(idxBad.diagnostics.some((d) => d.message.includes('invalid index "first"'))).toBe(true);

    const jsonBad = compileFlatDsl(`#box frame "Box" { width: 100px; height: 40px; effects: [{type: "drop-shadow"}]; }`);
    expect(jsonBad.diagnostics.some((d) => d.message.includes('invalid inline JSON for "effects"'))).toBe(true);

    const patchChildren = compileFlatDsl(`#box { children: #a, #b; }`);
    expect(patchChildren.diagnostics.some((d) => d.message.includes('"children" cannot be changed inside a patch block'))).toBe(true);
    expect(patchChildren.blocks).toHaveLength(0);
  });

  it("reports exact committed line ranges and IDs alongside unapplied lines on partial failure", async () => {
    const turnText = [
      "```fish",
      '#b1 frame "One" { width: 100px; height: 40px; }',
      '#b2 frame "Two" { width: 100px; height: 40px; }',
      '#b3 frame "Bad" { width: 100px; height: 40px; bogus-prop: 99; }',
      '#b4 frame "Four" { width: 100px; height: 40px; }',
      "```"
    ].join("\n");
    const res = await executeFishDslFences({
      turnText,
      currentDoc: createEmptyDocument(),
      roundNum: 1,
      strings: getStrings("en"),
      traces: [],
      timeline: []
    });
    expect(res.hadFailures).toBe(true);
    expect(res.appliedCount).toBe(3);
    expect(res.failedCount).toBe(1);
    expect(res.feedbackText).toContain("Already committed and kept (do NOT re-emit): lines 1–2 and 4 (#b1, #b2, #b4)");
    expect(res.feedbackText).toContain("Not applied (line 3)");
  });
});

describe("Takeaway 3: Component uses count and overridable slots in recon", () => {
  it("counts instance usage across pages, sorts most-used first, and surfaces text/instance slots", () => {
    const doc = createEmptyDocument();
    doc.pages = [
      {
        id: "p_comp",
        name: "Components",
        canvas: { width: 1200, height: 800, unit: "px" },
        children: [
          {
            id: "comp_unused",
            type: "component",
            name: "Unused Badge",
            x: 0,
            y: 0,
            width: 80,
            height: 24,
            children: [{ id: "badge_lbl", type: "text", name: "Label", x: 0, y: 0, width: 60, height: 16, content: "New" }]
          },
          {
            id: "comp_btn",
            type: "component",
            name: "Primary Button",
            x: 0,
            y: 40,
            width: 140,
            height: 44,
            children: [
              { id: "btn_lbl", type: "text", name: "Label", x: 0, y: 0, width: 80, height: 20, content: "Submit" },
              { id: "btn_ico", type: "instance", name: "Icon", componentId: "comp_unused", x: 0, y: 0, width: 16, height: 16 }
            ]
          }
        ]
      },
      {
        id: "p_home",
        name: "Home",
        canvas: { width: 1200, height: 800, unit: "px" },
        children: [
          { id: "i1", type: "instance", name: "CTA 1", componentId: "comp_btn", x: 0, y: 0, width: 140, height: 44 },
          { id: "i2", type: "instance", name: "CTA 2", componentId: "comp_btn", x: 0, y: 60, width: 140, height: 44 }
        ]
      }
    ] as unknown as DesignDocument["pages"];
    doc.activePageId = "p_home";

    const recon = reconDocument(doc);
    expect(recon.components.map((c) => c.id)).toEqual(["comp_btn", "comp_unused"]);
    expect(recon.components[0]).toMatchObject({
      id: "comp_btn",
      name: "Primary Button",
      page: "Components",
      uses: 2,
      slots: [
        { id: "btn_lbl", name: "Label", type: "text", text: "Submit" },
        { id: "btn_ico", name: "Icon", type: "instance" }
      ]
    });
    expect(recon.components[1].uses).toBe(1);
  });
});

describe("Takeaway 4: capture_preview annotations", () => {
  it("collects annotation boxes for single-root screen children, honors depth, and reports when overlays are not applied", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "screen",
        type: "frame",
        name: "Screen",
        x: 0,
        y: 0,
        width: 390,
        height: 844,
        children: [
          {
            id: "hdr",
            type: "frame",
            name: "Header",
            x: 0,
            y: 0,
            width: 390,
            height: 64,
            children: [{ id: "hdr_title", type: "text", name: "Title", x: 16, y: 16, width: 120, height: 24, content: "Title" }]
          },
          { id: "hidden_el", type: "rect", name: "Hidden", x: 0, y: 0, width: 40, height: 40, visible: false }
        ]
      }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const bounds = { x: 0, y: 0, width: 390, height: 844 };
    const boxes = collectPreviewAnnotationBoxes(doc, doc.pages[0], bounds);
    expect(boxes.map((b) => b.id)).toEqual(["screen", "hdr"]);

    const deeper = collectPreviewAnnotationBoxes(doc, doc.pages[0], bounds, undefined, 2);
    expect(deeper.map((b) => b.id)).toEqual(["screen", "hdr", "hdr_title"]);

    const exec = makeExec(doc, {
      exportCanvasPng: async () => "data:image/png;base64,AAA"
    });
    const res = await executeAgentTool("capture_preview", { annotations: true, annotationDepth: 2 }, exec);
    expect(res.ok).toBe(true);
    const out = JSON.parse(res.output);
    expect(out).toMatchObject({ ok: true, captured: true });
    expect(out.annotated).toBeUndefined();
    expect(out.annotationsApplied).toBe(false);
  });
});

describe("Takeaway 5: query_nodes unlinkedFills, groupBy, and fields projection", () => {
  it("audits unlinked fills grouped by hex color and projects compact fields", async () => {
    const doc = createEmptyDocument();
    doc.tokens = [{ id: "tok_bg", name: "bg", type: "color", value: "#111111" }];
    doc.pages[0].children = [
      { id: "r1", type: "rect", name: "Raw A", x: 0, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#FF0000" }] },
      { id: "r2", type: "rect", name: "Raw B", x: 60, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#ff0000" }] },
      { id: "r3", type: "rect", name: "Token Bound", x: 120, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#111111", tokenId: "tok_bg" }] },
      { id: "r4", type: "rect", name: "Style Bound", x: 180, y: 0, width: 50, height: 50, fillStyleId: "sty_1", fills: [{ type: "solid", color: "#222222" }] }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const exec = makeExec(doc);
    const grouped = await executeAgentTool("query_nodes", { unlinkedFills: true, groupBy: "fill" }, exec);
    expect(grouped.ok).toBe(true);
    expect(JSON.parse(grouped.output)).toEqual({
      count: 2,
      totalCount: 2,
      groupBy: "fill",
      groups: [{ key: "#ff0000", count: 2, sampleIds: ["r1", "r2"] }]
    });

    const projected = await executeAgentTool("query_nodes", { unlinkedFills: true, fields: ["id", "fill"] }, exec);
    expect(projected.ok).toBe(true);
    expect(JSON.parse(projected.output)).toEqual({
      count: 2,
      totalCount: 2,
      truncated: false,
      nodes: [
        { id: "r1", fill: "#ff0000" },
        { id: "r2", fill: "#ff0000" }
      ]
    });

    const badGroup = await executeAgentTool("query_nodes", { groupBy: "bogus" }, exec);
    expect(badGroup.ok).toBe(false);
    expect(JSON.parse(badGroup.output).hint).toContain("type, fill, stroke, fontSize, parentId");
  });

  it("audits unlinked strokes grouped by hex color and projects the stroke field", async () => {
    const doc = createEmptyDocument();
    doc.tokens = [{ id: "tok_border", name: "border", type: "color", value: "#222222" }];
    doc.pages[0].children = [
      { id: "s1", type: "rect", name: "Border A", x: 0, y: 0, width: 40, height: 40, strokes: [{ width: 1, color: "#00AA00" }] },
      { id: "s2", type: "rect", name: "Border B", x: 50, y: 0, width: 40, height: 40, strokes: [{ width: 2, color: "#00aa00" }] },
      { id: "s3", type: "rect", name: "Token Bound", x: 100, y: 0, width: 40, height: 40, strokes: [{ width: 1, color: "#222222", tokenId: "tok_border" }] },
      { id: "s4", type: "rect", name: "Style Bound", x: 150, y: 0, width: 40, height: 40, strokeStyleId: "sty_stroke", strokes: [{ width: 1, color: "#333333" }] }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const exec = makeExec(doc);
    const grouped = await executeAgentTool("query_nodes", { unlinkedStrokes: true, groupBy: "stroke" }, exec);
    expect(grouped.ok).toBe(true);
    expect(JSON.parse(grouped.output)).toEqual({
      count: 2,
      totalCount: 2,
      groupBy: "stroke",
      groups: [{ key: "#00aa00", count: 2, sampleIds: ["s1", "s2"] }]
    });

    const projected = await executeAgentTool("query_nodes", { unlinkedStrokes: true, fields: ["id", "stroke"] }, exec);
    expect(projected.ok).toBe(true);
    expect(JSON.parse(projected.output)).toEqual({
      count: 2,
      totalCount: 2,
      truncated: false,
      nodes: [
        { id: "s1", stroke: "#00aa00" },
        { id: "s2", stroke: "#00aa00" }
      ]
    });
  });
});

describe("Recent commit audit fixes (stream-dsl, component-suggestions, create-token)", () => {
  it("preserves initial fence page when mid-fence @page switches pages and previews multi-page fences", () => {
    const scanner = new FlatDslStreamScanner();
    scanner.feed(
      [
        "```fish",
        '#hero frame "Hero" { width: 320px; height: 200px; }',
        '@add-page "Components";',
        '#btn frame "Button" { width: 120px; height: 40px; }',
        '@page "Page 1";',
        "```"
      ].join("\n")
    );
    const closed = scanner.takeClosedFences();
    expect(closed).toHaveLength(1);
    expect(closed[0].page).toBeUndefined();

    const doc = createEmptyDocument();
    const firstPreview = previewStreamedDslBlocks(doc, closed);
    expect(firstPreview).not.toBeNull();
    expect(firstPreview!.doc.pages.map((p) => p.name)).toContain("Components");
    expect(firstPreview!.doc.activePageId).toBe(doc.activePageId);

    const secondPreview = previewStreamedDslBlocks(firstPreview!.doc, [
      { source: '#card frame "Card" { width: 200px; height: 100px; }' }
    ]);
    expect(secondPreview).not.toBeNull();
    expect(secondPreview!.doc.pages[0].children.some((el) => el.id === "card")).toBe(true);
  });

  it("does not report a 1-copy standalone child alongside an already-covered outer duplicate", () => {
    const makePair = (prefix: string) => ({
      id: `${prefix}_sub`,
      type: "frame",
      name: "Row",
      display: "flex",
      "flex-direction": "row",
      x: 0,
      y: 0,
      width: 200,
      height: 30,
      children: [
        { id: `${prefix}_a`, type: "text", name: "A", x: 0, y: 0, width: 60, height: 20, content: "A" },
        { id: `${prefix}_b`, type: "text", name: "B", x: 0, y: 0, width: 60, height: 20, content: "B" },
        { id: `${prefix}_c`, type: "rect", name: "C", x: 0, y: 0, width: 20, height: 20 }
      ]
    });
    const makeCard = (prefix: string) => ({
      id: `${prefix}_card`,
      type: "frame",
      name: "Card",
      display: "flex",
      "flex-direction": "column",
      x: 0,
      y: 0,
      width: 240,
      height: 120,
      children: [
        makePair(prefix),
        { id: `${prefix}_ftr`, type: "text", name: "Footer", x: 0, y: 0, width: 80, height: 20, content: "F" }
      ]
    });

    const doc = createEmptyDocument();
    doc.pages[0].children = [
      makeCard("c1"),
      makeCard("c2"),
      makePair("solo")
    ] as unknown as DesignDocument["pages"][0]["children"];

    const suggestions = reuseSuggestions(doc);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].elementId).toBe("c1_card");
  });

  it("does not carry number token category when overwriting type to color", () => {
    const doc = createEmptyDocument();
    doc.tokens = [{ id: "tok_1", name: "accent", type: "number", value: 12, category: "spacing" }];
    const res = applyOps(doc, [{ op: "create-token", name: "accent", type: "color", value: "#FF9F0A" }]);
    expect(res.outcomes[0].ok).toBe(true);
    const updated = res.doc.tokens?.[0] as unknown as Record<string, unknown>;
    expect(updated.id).toBe("tok_1");
    expect(updated.type).toBe("color");
    expect(updated.category).toBeUndefined();
  });
});

describe("Log-driven fixes (capture scale, cross-segment children, size patch)", () => {
  it("uses 1280px element / 1440px page target for capture_preview default scale", async () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "ref_ui", type: "rect", name: "Ref UI", x: 0, y: 0, width: 1087, height: 632 }
    ] as unknown as DesignDocument["pages"][0]["children"];
    const scales: number[] = [];
    const exec = makeExec(doc, {
      exportCanvasPng: async (opts) => {
        scales.push(opts?.scale ?? -1);
        return "data:image/png;base64,AAA";
      }
    });
    const elShot = await executeAgentTool("capture_preview", { elementId: "ref_ui" }, exec);
    expect(elShot.ok).toBe(true);
    expect(scales[0]).toBe(1);

    doc.pages[0].children.push({
      id: "wide_board",
      type: "frame",
      name: "Wide",
      x: 0,
      y: 0,
      width: 2880,
      height: 900,
      children: []
    } as unknown as DesignDocument["pages"][0]["children"][number]);
    const pageShot = await executeAgentTool("capture_preview", {}, exec);
    expect(pageShot.ok).toBe(true);
    expect(scales[1]).toBe(0.5);
  });

  it("preserves parent children bindings across interleaved patch statements", async () => {
    const src = [
      "```fish",
      '#app frame "App" { width: 1000px; height: 600px; display: flex; flex-direction: row; children: #side, #main; }',
      '#side frame "Side" { width: 240px; height: 600px; }',
      "#side { background: #FFFFFF; }",
      '#main frame "Main" { width: 760px; height: 600px; }',
      "```"
    ].join("\n");
    const res = await executeFishDslFences({
      turnText: src,
      currentDoc: createEmptyDocument(),
      roundNum: 1,
      strings: getStrings("en"),
      traces: [],
      timeline: []
    });
    expect(res.hadFailures).toBe(false);
    const roots = res.doc.pages[0].children;
    expect(roots.map((e) => e.id)).toEqual(["app"]);
    const appChildren = (roots[0] as { children?: Array<{ id: string }> }).children ?? [];
    expect(appChildren.map((e) => e.id)).toEqual(["side", "main"]);
  });

  it("supports patching size on path/non-text nodes with proportional scaling and rejects size on text", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "ico", type: "path", name: "Icon", x: 0, y: 0, width: 24, height: 24, d: "M0 0 L24 24" },
      { id: "lbl", type: "text", name: "Label", x: 0, y: 0, width: 100, height: 20, content: "Hi" }
    ] as unknown as DesignDocument["pages"][0]["children"];

    const okRes = applyOps(doc, [{ op: "patch", targetId: "ico", props: { size: 12 } }]);
    expect(okRes.outcomes[0].ok).toBe(true);
    const ico = okRes.doc.pages[0].children[0] as unknown as { width: number; height: number; d: string };
    expect(ico.width).toBe(12);
    expect(ico.height).toBe(12);
    expect(ico.d).toContain("12");

    const badText = applyOps(doc, [{ op: "patch", targetId: "lbl", props: { size: 14 } }]);
    expect(badText.outcomes[0].ok).toBe(false);
  });
});
