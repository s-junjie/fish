import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { findPage } from "../src/core/dsl/document-ops";
import type { ComponentElement, DesignDocument, FrameElement, InstanceElement, RectElement, TextElement } from "../src/core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../src/core/plugins/plugin-contract";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { runFlatDslBatches } from "../src/plugins/agent/engine/dsl-exec";
import { clearRememberedToolPage, rememberToolPage } from "../src/plugins/agent/engine/page-memory";
import { executeAgentTool, type ToolExecContext } from "../src/plugins/agent/engine/tools";

function applyDsl(doc: DesignDocument, source: string): DesignDocument {
  const compiled = compileFlatDsl(source);
  expect(compiled.diagnostics.filter((d) => d.severity === "error"), source).toEqual([]);
  let cur = doc;
  for (const block of compiled.blocks) {
    const res = applyOps(cur, block.ops);
    const bad = res.outcomes.find((o) => !o.ok);
    if (bad) throw new Error(`${block.blockId}: ${bad.op}: ${bad.detail}`);
    cur = res.doc;
  }
  return cur;
}

function makeExec(initialDoc: DesignDocument): { exec: ToolExecContext; getDoc: () => DesignDocument } {
  let current = initialDoc;
  const tx = {
    preview(next: DesignDocument) {
      current = next;
    },
    commit(next: DesignDocument) {
      current = next;
    },
    cancel() {}
  } as unknown as PluginTransactionHandle;
  const host = {
    docRef: {},
    getDocument: () => current,
    checkLive: async () => ({
      ok: true,
      counts: { error: 0, warning: 0, info: 0 },
      findings: []
    })
  } as unknown as PluginHostContext;
  const exec: ToolExecContext = {
    host,
    selectedIds: new Set(),
    getDoc: () => current,
    setDoc: (next) => {
      current = next;
    },
    tx,
    markDirty: () => {}
  };
  return { exec, getDoc: () => current };
}

describe("Agent audit fixes & new ops", () => {
  it("resyncs bound layers when updating an existing token via :root", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        ":root { --accent: #FF0000; }",
        '#box rect "Box" { width: 80px; height: 80px; background: var(--accent); }'
      ].join("\n")
    );
    const before = doc.pages[0].children[0] as RectElement;
    expect((before.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#FF0000");

    doc = applyDsl(doc, ":root { --accent: #00CC88; }");
    const after = doc.pages[0].children[0] as RectElement;
    expect((after.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#00CC88");
  });

  it("marks visualChanged=true for token, page, and mode-only Flat DSL batches", async () => {
    let doc = createEmptyDocument();
    const r1 = await runFlatDslBatches(doc, [{ code: ":root { --brand: #112233; }" }]);
    expect(r1.visualChanged).toBe(true);
    doc = r1.doc;

    const r2 = await runFlatDslBatches(doc, [{ code: '@update-page "Page 1" { background: #0B0D12; }' }]);
    expect(r2.visualChanged).toBe(true);
    doc = r2.doc;

    const r3 = await runFlatDslBatches(doc, [{ code: "@theme dark;" }]);
    expect(r3.visualChanged).toBe(true);
  });

  it("preserves at (x, y) coordinates on @move and @duplicate", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(doc, '#card rect "Card" { left: 10px; top: 20px; width: 100px; height: 60px; }');
    doc = applyDsl(doc, "@move #card at (120, 240);");
    const moved = doc.pages[0].children.find((e) => e.id === "card")!;
    expect(moved.x).toBe(120);
    expect(moved.y).toBe(240);

    doc = applyDsl(doc, "@duplicate #card at (320, 420);");
    expect(doc.pages[0].children).toHaveLength(2);
    const dup = doc.pages[0].children[1];
    expect(dup.x).toBe(320);
    expect(dup.y).toBe(420);
  });

  it("folds assetId override on a rect slot into an image fill override", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '#card frame "Card" { width: 200px; height: 120px; children: #img; }',
        '#img rect "Img" in #card { width: 200px; height: 120px; background: #333333; }',
        "@component #card;",
        "@instance #inst of #card;"
      ].join("\n")
    );
    const compiled = compileFlatDsl("#inst { override 'Img' { assetId: 'asset_2'; } }");
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(doc, compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const inst = res.doc.pages[0].children.find((e) => e.id === "inst") as { overrides?: Array<{ targetId: string; property: string; value: unknown }> };
    expect(inst.overrides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetId: "img",
          property: "fills",
          value: [{ type: "image", assetId: "asset_2", fit: "cover" }]
        })
      ])
    );
  });

  it("updates sizing.width when patching width: max-content, fill, or unset on an existing text node", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(doc, '#lbl text "Label" { width: fill; content: "Hello world"; }');
    let lbl = doc.pages[0].children[0] as TextElement;
    expect(lbl.sizing?.width).toBe("fill");

    doc = applyDsl(doc, "#lbl { width: max-content; }");
    lbl = doc.pages[0].children[0] as TextElement;
    expect(lbl.sizing?.width).toBe("max-content");

    doc = applyDsl(doc, "#lbl { width: 180px; }");
    lbl = doc.pages[0].children[0] as TextElement;
    expect(lbl.width).toBe(180);
    expect(lbl.sizing?.width ?? "fixed").toBe("fixed");

    doc = applyDsl(doc, "#lbl { width: unset; }");
    lbl = doc.pages[0].children[0] as TextElement;
    expect(lbl.sizing?.width).toBe("fit-content");
  });

  it("resolves Parent/Child path addressing in instance overrides", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '#bar frame "Bar" { width: 300px; height: 48px; display: flex; children: #left, #right; }',
        '#left frame "Left" in #bar { width: 120px; height: 48px; children: #l_lbl; }',
        '#l_lbl text "Label" in #left { content: "Back"; }',
        '#right frame "Right" in #bar { width: 120px; height: 48px; children: #r_lbl; }',
        '#r_lbl text "Label" in #right { content: "Next"; }',
        "@component #bar;",
        "@instance #bar_inst of #bar { override 'Right/Label' { content: 'Done'; } }"
      ].join("\n")
    );
    const inst = doc.pages[0].children.find((e) => e.id === "bar_inst") as InstanceElement;
    expect(inst.overrides).toEqual([{ targetId: "r_lbl", property: "content", value: "Done" }]);
  });

  it("reports truncatedIds when inspect_node receives more than 6 ids", async () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      Array.from({ length: 8 }, (_, i) => `#n${i} rect "N${i}" { width: 20px; height: 20px; }`).join("\n")
    );
    const { exec } = makeExec(doc);
    const res = await executeAgentTool(
      "inspect_node",
      { ids: ["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7"] },
      exec
    );
    expect(res.ok).toBe(true);
    const parsed = JSON.parse(res.output);
    expect(parsed.count).toBe(6);
    expect(parsed.truncatedIds).toEqual(["n6", "n7"]);
    expect(parsed.hint).toContain("remaining 2");
  });

  it("defaults get_brief to activePage (ignoring stale rememberedToolPageId) and exposes modes/tokenValues/shaders", async () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '@add-page "Tabs";',
        ":root { --bg: #0F172A; --gap: 12px; }",
        ':root[theme="dark"] { --bg: #020617; }',
        '@shader "custom-glow" "Glow" { source: "vec4 shade(vec2 uv) { return vec4(1.0); }"; }'
      ].join("\n")
    );
    const tabsPage = doc.pages.find((p) => p.name === "Tabs")!;
    const { exec } = makeExec(doc);
    rememberToolPage(exec.host, tabsPage.id, doc);
    clearRememberedToolPage(exec.host);

    const res = await executeAgentTool("get_brief", {}, exec);
    expect(res.ok).toBe(true);
    const brief = JSON.parse(res.output);
    expect(brief.activePage.id).toBe(doc.activePageId);
    expect(brief.scopedPage).toBeUndefined();
    expect(brief.recon.tokenValues).toMatchObject({ bg: "#0F172A", gap: 12 });
    expect(brief.recon.modes?.themes).toContain("dark");
    expect(brief.recon.shaders).toEqual([{ id: "custom-glow", name: "Glow" }]);
  });

  it("filters check_design findings to the target inactive page even when pageId came from rememberedToolPageId", async () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '#p1_el rect "P1" { width: 100px; height: 100px; }',
        '@add-page "Other";',
        '@page "Other";',
        '#p2_el rect "P2" { width: 100px; height: 100px; }'
      ].join("\n")
    );
    const otherPage = doc.pages.find((p) => p.name === "Other")!;
    const { exec } = makeExec(doc);
    rememberToolPage(exec.host, otherPage.id, doc);

    const res = await executeAgentTool("check_design", { scope: "all", ink: false }, exec);
    const parsed = JSON.parse(res.output);
    expect(parsed.inkSkipped).toBe("inactive-page");
    for (const f of parsed.findings ?? []) {
      if (f.elementId) expect(f.elementId).not.toBe("p1_el");
    }
  });

  it("supports @update-page for renaming, background changes, and reordering", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(doc, '@add-page "Second";');
    doc = applyDsl(doc, '@update-page "Second" { name: "Home"; background: #10141C; index: 0; }');
    expect(doc.pages[0].name).toBe("Home");
    expect(doc.pages[0].background).toEqual({ type: "solid", color: "#10141C" });

    doc = applyDsl(doc, '@update-page "Home" { background: none; }');
    expect(doc.pages[0].background).toBeUndefined();
  });

  it("supports @theme / @number-mode / @density document and subtree switching with resync", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        ":root { --surface: #FFFFFF; --pad: 16px; }",
        ':root[theme="dark"] { --surface: #111827; }',
        ':root[density="compact"] { --pad: 8px; }',
        '#panel frame "Panel" { width: 200px; height: 100px; display: flex; padding: var(--pad); background: var(--surface); }'
      ].join("\n")
    );
    doc = applyDsl(doc, "@theme dark;\n@density compact;");
    expect(doc.activeTheme).toBe("dark");
    expect(doc.activeNumberMode).toBe("compact");
    const panel = doc.pages[0].children[0] as FrameElement;
    expect((panel.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#111827");
    expect(panel.padding).toBe(8);

    doc = applyDsl(doc, "@theme default on #panel;");
    const panelAfter = doc.pages[0].children[0] as FrameElement;
    expect(panelAfter.themeMode).toBe("default");
    expect((panelAfter.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#FFFFFF");
  });

  it("supports remove-token, remove-style, and unbind-style ops", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        ":root { --ink: #112233; }",
        '#box rect "Box" { width: 40px; height: 40px; background: var(--ink); }',
        '@style paint "Brand" { background: #445566; }',
        '#box { fill-style: "Brand"; }'
      ].join("\n")
    );
    expect((doc.pages[0].children[0] as RectElement).fillStyleId).toBeTruthy();

    doc = applyDsl(doc, '#box { fill-style: none; }');
    const unbound = doc.pages[0].children[0] as RectElement;
    expect(unbound.fillStyleId).toBeUndefined();
    expect((unbound.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#445566");

    doc = applyDsl(doc, '#box { fill-style: "Brand"; }\n@remove-style "Brand";');
    expect(doc.styles ?? []).toHaveLength(0);
    expect((doc.pages[0].children[0] as RectElement).fillStyleId).toBeUndefined();

    doc = applyDsl(doc, '#box2 rect "Box2" { width: 40px; height: 40px; background: var(--ink); }');
    expect((doc.pages[0].children[1] as RectElement).fills?.[0]?.tokenId).toBeTruthy();
    doc = applyDsl(doc, '@remove-token --ink;');
    expect(doc.tokens ?? []).toHaveLength(0);
    expect((doc.pages[0].children[1] as RectElement).fills?.[0]?.tokenId).toBeUndefined();
  });

  it("supports @add-variant with explicit id and value", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '#btn frame "Button" { width: 120px; height: 40px; }',
        "@component #btn;",
        "@variant #btn State=Default;",
        "@add-variant #btn as #btn_disabled State=Disabled;"
      ].join("\n")
    );
    const set = doc.pages[0].children.find((e) => e.type === "componentSet") as { children: ComponentElement[] };
    const added = set.children.find((v) => v.id === "btn_disabled");
    expect(added).toBeDefined();
    expect(added?.variantProperties?.State).toBe("Disabled");
  });

  it("returns master slot previews in @extract outcome notes and supports case-insensitive findPage", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        '#tile frame "Tile" { width: 160px; height: 80px; children: #t_title; }',
        '#t_title text "Title" in #tile { content: "Hello"; }'
      ].join("\n")
    );
    const compiled = compileFlatDsl('@extract #tile as #tile_master to "Components";');
    const res = applyOps(doc, compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes[0].ok).toBe(true);
    expect(res.outcomes[0].notes?.[0]).toContain("master #tile_master slots:");
    expect(findPage(res.doc, "components")?.name).toBe("Components");
    expect(buildSceneBrief(res.doc).pages.some((p) => p.name === "Components")).toBe(true);
  });

  it("supports native @style, style bindings (bind + unbind), @remove-style, and @remove-token", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        ":root { --brand: #3366FF; }",
        '@style text "type/h1" { font: 700 32px/1.2 Inter, sans-serif; letter-spacing: -0.02em; }',
        '@style paint "surface/hero" { background: #111827; }',
        '@style stroke "border/subtle" { border: 1px solid #334155; }',
        '@style effect "shadow/card" { box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); }',
        '#card frame "Card" { width: 320px; height: 160px; fill-style: "surface/hero"; stroke-style: "border/subtle"; effect-style: "shadow/card"; children: #h1; }',
        '#h1 text "Heading" in #card { content: "Hello"; text-style: "type/h1"; }'
      ].join("\n")
    );
    expect(doc.styles?.length).toBe(4);
    const card = doc.pages[0].children[0] as FrameElement;
    expect(card.fillStyleId).toBeTruthy();
    expect(card.strokeStyleId).toBeTruthy();
    expect(card.effectStyleId).toBeTruthy();
    expect((card.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#111827");
    expect(card.effects?.[0]?.type).toBe("drop-shadow");
    const h1 = card.children[0] as TextElement;
    expect(h1.textStyleId).toBeTruthy();
    expect(h1.style?.fontSize).toBe(32);

    doc = applyDsl(doc, '#h1 { text-style: none; }\n@remove-style "type/h1";\n@remove-token --brand;');
    const cardAfter = doc.pages[0].children[0] as FrameElement;
    const h1After = cardAfter.children[0] as TextElement;
    expect(h1After.textStyleId).toBeUndefined();
    expect(h1After.style?.fontSize).toBe(32);
    expect(doc.styles?.some((s) => s.name === "type/h1")).toBe(false);
    expect(doc.tokens ?? []).toHaveLength(0);
  });

  it("supports native @recolor (inline & block forms with var(--tok)) and @shader", () => {
    let doc = createEmptyDocument();
    doc = applyDsl(
      doc,
      [
        ":root { --ink: #F8FAFC; --accent: #6366F1; }",
        '#root frame "Root" { width: 200px; height: 200px; background: #FFFFFF; children: #dot; }',
        '#dot rect "Dot" in #root { width: 20px; height: 20px; background: #FF0000; }',
        "@recolor #root #FFFFFF -> var(--ink), #FF0000 -> var(--accent);",
        '@shader "custom-wave" "Wave" { source: "vec4 shade(vec2 uv) { return vec4(uv, 0.5, 1.0); }"; inputs: [{"name":"speed","label":"Speed","kind":"number","default":1,"min":0,"max":5}]; }'
      ].join("\n")
    );
    const root = doc.pages[0].children[0] as FrameElement;
    expect((root.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#F8FAFC");
    expect(root.fills?.[0]?.tokenId).toBeTruthy();
    const dot = root.children[0] as RectElement;
    expect((dot.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#6366F1");
    expect(doc.shaders?.some((s) => s.id === "custom-wave" && s.name === "Wave")).toBe(true);

    doc = applyDsl(doc, "@recolor #root include-bound { #F8FAFC: #0F172A; }");
    const root2 = doc.pages[0].children[0] as FrameElement;
    expect((root2.fills?.[0] as { color?: string })?.color?.toUpperCase()).toBe("#0F172A");
  });

  it("guards unitless lineHeight > 5 in @style text and hints override syntax when raw overrides is patched", () => {
    const doc = createEmptyDocument();
    const badStyle = compileFlatDsl('@style text "type/bad" { font-family: Inter, sans-serif; font-size: 40px; line-height: 50; }');
    const styleRes = applyOps(doc, badStyle.blocks.flatMap((b) => b.ops));
    expect(styleRes.outcomes[0].ok).toBe(false);
    expect(styleRes.outcomes[0].detail).toContain("multiplier");

    const doc2 = applyDsl(
      doc,
      [
        '#btn frame "Btn" { width: 100px; height: 40px; children: #lbl; }',
        '#lbl text "Label" in #btn { content: "Go"; }',
        "@component #btn;",
        "@instance #inst of #btn;"
      ].join("\n")
    );
    const badPatch = compileFlatDsl('#inst { overrides: [{"targetId":"lbl","property":"content","value":"Stop"}]; }');
    expect(badPatch.diagnostics.some((d) => d.severity === "error" && d.hint?.includes('override "<child>"'))).toBe(true);
    const badRawPatch = applyOps(doc2, [
      { op: "patch", targetId: "btn", props: { overrides: [{ targetId: "lbl", property: "content", value: "Stop" }] } }
    ]);
    expect(badRawPatch.outcomes[0].ok).toBe(false);
    expect(badRawPatch.outcomes[0].detail).toContain('override "<child>"');
  });
});
