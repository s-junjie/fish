import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, FrameElement } from "../src/core/dsl/types";
import { compileFlatDsl, printElementsToFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { FLAT_DSL_ESCAPE_ONLY_OPS } from "../src/plugins/_shared/agent-core/flat-dsl/grammar";
import { PUBLISHED_OPS } from "../src/plugins/_shared/agent-core/ops/op-registry";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";

const SYNTAX_BY_OP: Record<string, string> = {
  "add-page": '@add-page "Components";',
  "remove-page": '@remove-page "Scratch";',
  "update-page": '@update-page "Page 1" { background: #111111; }',
  "switch-mode": "@theme dark;",
  "create-token": ":root { --bg: #0F172A; }",
  insert: '#box rect "Box" { width: 10px; height: 10px; }',
  "insert-icon": '#ico icon "Icon" { icon: lucide:sun; }',
  "insert-photo": '#pic photo "Pic" { query: sunset; }',
  "insert-video": '#clip video "Clip" { url: "https://example.com/a.mp4"; }',
  patch: "#box { width: 20px; }",
  "batch-patch": "#box, #box2 { width: 20px; }",
  remove: "@remove #box;",
  move: "@move #box in #parent at 0;",
  duplicate: "@duplicate #box x 2 in #parent;",
  boolean: '@boolean union #out "Out" from #a, #b;',
  "make-component": "@component #box;",
  "extract-component": '@extract #box as #box_master to "Components";',
  "swap-instance": "@swap #box of #box_master;",
  instantiate: "@instance #inst of #comp;",
  "make-variant": "@variant #btn State=Hover;",
  "add-variant": "@add-variant #btn State;",
  "reset-instance": "@reset #inst;",
  "detach-instance": "@detach #inst;",
  replace: '@replace #box rect "Box" { width: 12px; height: 12px; }',
  repeat: '@repeat count=2 as=item in #list { #item_$i frame "Item $i" { width: 10px; height: 10px; } }',
  intent: "@wrap flex #a, #b;",
  "upsert-style": '@style text "type/heading" { font: 700 24px/1.2 Inter, sans-serif; }',
  "apply-style": '#box { text-style: "type/heading"; }',
  "unbind-style": "#box { text-style: none; }",
  "remove-style": '@remove-style "type/heading";',
  "remove-token": "@remove-token --bg;",
  recolor: "@recolor #box #FFFFFF -> #000000;",
  "upsert-shader": '@shader "custom-sun" "Sun" { source: "vec4 shade(vec2 uv) { return vec4(1.0); }"; }'
};

function applyDsl(doc: DesignDocument, source: string) {
  const compiled = compileFlatDsl(source);
  expect(compiled.diagnostics).toEqual([]);
  let current = doc;
  for (const block of compiled.blocks) {
    const res = applyOps(current, block.ops);
    const bad = res.outcomes.find((o) => !o.ok);
    if (bad) throw new Error(`${block.blockId}: ${bad.op}: ${bad.detail}`);
    current = res.doc;
  }
  return { doc: current, ops: compiled.blocks.flatMap((b) => b.ops) };
}

describe("Flat DSL op parity", () => {
  it("covers every published op directly or through the declared escape list", () => {
    const flatCovered = Object.keys(SYNTAX_BY_OP);
    const covered = new Set<string>([...flatCovered, ...FLAT_DSL_ESCAPE_ONLY_OPS]);
    expect([...covered].sort()).toEqual([...PUBLISHED_OPS].sort());
    expect(FLAT_DSL_ESCAPE_ONLY_OPS).toEqual(["insert-html"]);
    for (const [op, source] of Object.entries(SYNTAX_BY_OP)) {
      const compiled = compileFlatDsl(source);
      expect(compiled.diagnostics, source).toEqual([]);
      expect(compiled.blocks.flatMap((b) => b.ops.map((o) => o.op)), source).toContain(op);
    }
  });

  it("rejects the removed @ops escape at-rule", () => {
    for (const source of [
      '@ops [{"op":"insert","element":{"id":"ops_rect","type":"rect","width":10,"height":10}}];',
      "@ops [];",
      '@ops\n[{"op":"insert-html","parentId":"root","html":"<div></div>"}];'
    ]) {
      const compiled = compileFlatDsl(source);
      expect(compiled.blocks).toEqual([]);
      expect(compiled.diagnostics.some((d) => d.severity === "error" && d.message.includes('unknown at-rule "@ops"'))).toBe(true);
    }
  });

  it("replaces an element with @replace", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [{ id: "card", type: "rect", name: "Old", x: 0, y: 0, width: 40, height: 40, children: [] } as never];
    const { doc: next } = applyDsl(doc, '@replace #card rect "New Card" { width: 120px; height: 80px; background: #FF0000; }');
    const el = next.pages[0].children[0] as { id: string; name: string; width: number; height: number; fills?: unknown[] };
    expect(el.id).toBe("card");
    expect(el.name).toBe("New Card");
    expect(el.width).toBe(120);
    expect(el.height).toBe(80);
    expect(el.fills).toEqual([{ type: "solid", color: "#FF0000" }]);
  });

  it("wraps siblings with @wrap", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      {
        id: "row",
        type: "frame",
        name: "Row",
        x: 0,
        y: 0,
        width: 300,
        height: 100,
        children: [
          { id: "a", type: "rect", name: "A", x: 0, y: 0, width: 20, height: 20, children: [] },
          { id: "b", type: "rect", name: "B", x: 30, y: 0, width: 20, height: 20, children: [] }
        ]
      } as unknown as FrameElement
    ];
    const { doc: next, ops } = applyDsl(doc, "@wrap flex direction=row gap=12 padding=16 #a, #b;");
    expect(ops[0]).toMatchObject({ op: "intent", intent: "wrap-in-stack", targetIds: ["a", "b"], params: { direction: "row", gap: 12, padding: 16 } });
    const row = next.pages[0].children[0] as FrameElement;
    const wrapper = row.children.find((c) => c.id !== "a" && c.id !== "b") as FrameElement;
    expect(wrapper.children.map((c) => c.id)).toEqual(["a", "b"]);
  });

  it("repeats a template with @repeat", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "list", type: "frame", name: "List", x: 0, y: 0, width: 200, height: 300, display: "flex", "flex-direction": "column", children: [] } as FrameElement
    ];
    const source = [
      "@repeat count=3 as=item in #list {",
      '  #item_$i frame "Row $i" { width: fill; height: 44px; display: flex; align-items: center; }',
      "}"
    ].join("\n");
    const compiled = compileFlatDsl(source);
    expect(compiled.diagnostics).toEqual([]);
    const { doc: next, ops } = applyDsl(doc, source);
    expect(ops[0]).toMatchObject({ op: "repeat", count: 3, as: "item", parentId: "list" });
    const list = next.pages[0].children[0] as FrameElement;
    expect(list.children.map((c) => c.id)).toEqual(["item_0", "item_1", "item_2"]);
    expect(list.children.map((c) => c.name)).toEqual(["Row 0", "Row 1", "Row 2"]);
  });

  it("coerces numeric @wrap parameters including grid columns", () => {
    const compiled = compileFlatDsl("@wrap grid columns=3 gap=8 padding=10 #a, #b, #c, #d;");
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.blocks[0].ops[0]).toMatchObject({
      op: "intent",
      intent: "wrap-in-grid",
      targetIds: ["a", "b", "c", "d"],
      params: { columns: 3, gap: 8, padding: 10 }
    });
  });

  it("rejects children in @replace", () => {
    const replace = compileFlatDsl('@replace #card frame "Card" { children: #a; }');
    expect(replace.diagnostics.some((d) => d.message.includes("@replace cannot declare children"))).toBe(true);
  });

  it("round-trips elements produced by @replace, @wrap and @repeat through the printer", () => {
    const doc = createEmptyDocument();
    const source = [
      '#row frame "Row" { width: 320px; height: 120px; display: flex; flex-direction: row; children: #a, #b; }',
      '#a rect "A" { width: 20px; height: 20px; background: #FF0000; }',
      '#b rect "B" { width: 20px; height: 20px; background: #00FF00; }',
      '@replace #a rect "A2" { width: 24px; height: 24px; background: #0000FF; }',
      "@wrap flex id=actions direction=row gap=8 #a, #b;",
      '@repeat count=2 as=item in #actions { #chip_$i text "Chip $i" { content: "Chip $item"; } }'
    ].join("\n");
    const first = applyDsl(doc, source);
    const printed = printElementsToFlatDsl(first.doc.pages[0].children, first.doc);
    const second = applyDsl(createEmptyDocument(), printed);
    expect(second.doc.pages[0].children[0].id).toBe("row");
    expect(printed).toContain("A2");
    expect(printed).toContain("chip_1");
  });

  it("compiles @reset, @detach and @add-variant into their ops", () => {
    const src = ["@reset #inst_1;", "@detach #inst_2;", "@add-variant #btn_a State;", "@variant #btn_b State=Hover;"].join("\n");
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.blocks.map((b) => b.ops[0])).toEqual([
      { op: "reset-instance", targetId: "inst_1" },
      { op: "detach-instance", targetId: "inst_2" },
      { op: "add-variant", targetId: "btn_a", property: "State" },
      { op: "make-variant", targetId: "btn_b", property: "State", value: "Hover" }
    ]);
  });

  it("prints existing elements as Flat DSL that compiles again", () => {
    const doc = createEmptyDocument();
    doc.pages[0].children = [
      { id: "card", type: "frame", name: "Card", x: 0, y: 0, width: 120, height: 80, display: "flex", "flex-direction": "column", children: [] } as FrameElement
    ];
    const dsl = printElementsToFlatDsl(doc.pages[0].children, doc, { includeTokens: true });
    const compiled = compileFlatDsl(dsl);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.blocks.some((b) => b.blockId === "card")).toBe(true);
  });
});
