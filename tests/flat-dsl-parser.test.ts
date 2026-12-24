import { describe, expect, it } from "vitest";
import { parseFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";

describe("Flat DSL parser", () => {
  it("parses comments, @page, CJK layer names, and quoted special-char IDs", () => {
    const src = `
      // top comment
      @page "Page 2";
      /* block
         comment */
      #"my/node 1" frame "闹钟主屏" side-by-side {
        width: 390px;
        height: 844px;
        background: #0E0F14;
      }
      #12:34 text "标签" in #"my/node 1" {
        content: "早上好 // 不是注释";
      }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.statements).toHaveLength(3);
    expect(doc.statements[0]).toEqual({ kind: "page", page: "Page 2", line: 3 });
    expect(doc.statements[1]).toMatchObject({
      kind: "node",
      id: "my/node 1",
      type: "frame",
      name: "闹钟主屏",
      position: { kind: "side-by-side" }
    });
    expect(doc.statements[2]).toMatchObject({
      kind: "node",
      id: "12:34",
      type: "text",
      name: "标签",
      parentId: "my/node 1",
      declarations: [{ name: "content", value: '"早上好 // 不是注释"' }]
    });
  });

  it("never splits comma-containing values as separate declarations and supports newline terminators", () => {
    const src = `
      #card frame "Card" {
        font: 600 15px/1 Inter, sans-serif
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2), 0 8px 24px rgba(0, 0, 0, 0.4);
        background: linear-gradient(
          180deg,
          #1A1C24 0%,
          #0E0F14 100%
        );
        children: #a, #b, #c
      }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toEqual([]);
    const node = doc.statements[0];
    expect(node.kind).toBe("node");
    if (node.kind === "node") {
      expect(node.declarations).toHaveLength(4);
      expect(node.declarations[0].value).toBe("600 15px/1 Inter, sans-serif");
      expect(node.declarations[1].value).toContain("rgba(0, 0, 0, 0.4)");
      expect(node.declarations[2].value).toContain("linear-gradient(");
      expect(node.declarations[3].value).toBe("#a, #b, #c");
    }
  });

  it("parses multi-selector patches and structural at-rules", () => {
    const src = `
      #a, #b, #c { color: var(--ink-dim); }
      @remove #old_1, #old_2;
      @move #item in #list at 2;
      @duplicate #card x 3 in #grid;
      @component #btn;
      @variant #btn State=Hover;
      @boolean subtract #cut "Cutout" from #base, #hole;
      @instance #save of #btn in #bar {
        override "label" content: "Save";
        override "slot/dot" background: var(--accent);
      }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.statements.map((s) => s.kind)).toEqual([
      "patch",
      "remove",
      "move",
      "duplicate",
      "component",
      "variant",
      "boolean",
      "instance"
    ]);
  });

  it("recovers at block boundaries so valid sibling blocks still parse", () => {
    const src = `
      #good1 frame "Good 1" { width: 100px; }
      #bad bogus "Broken" { width: 50px; }
      #good2 text "Good 2" { content: "Still here"; }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toHaveLength(1);
    expect(doc.diagnostics[0].blockId).toBe("bad");
    expect(doc.diagnostics[0].line).toBe(3);
    expect(doc.statements.map((s) => (s.kind === "node" ? s.id : s.kind))).toEqual(["good1", "good2"]);
  });

  it("parses :hover/:active pseudo-states while preserving colon IDs and quoted literal IDs", () => {
    const src = `
      #btn:hover { background: #1D4ED8; opacity: 0.9; }
      #btn:active { background: #1E40AF; }
      #a:hover, #b:hover { opacity: 0.8; }
      #"btn:hover" { opacity: 0.5; }
      #"btn:hover":active { opacity: 0.3; }
      #12:34:hover { opacity: 0.7; }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.statements).toHaveLength(6);
    expect(doc.statements[0]).toMatchObject({ kind: "patch", ids: ["btn"], pseudoState: "hover" });
    expect(doc.statements[1]).toMatchObject({ kind: "patch", ids: ["btn"], pseudoState: "pressed" });
    expect(doc.statements[2]).toMatchObject({ kind: "patch", ids: ["a", "b"], pseudoState: "hover" });
    expect(doc.statements[3]).toMatchObject({ kind: "patch", ids: ["btn:hover"] });
    expect("pseudoState" in doc.statements[3] ? doc.statements[3].pseudoState : undefined).toBeUndefined();
    expect(doc.statements[4]).toMatchObject({ kind: "patch", ids: ["btn:hover"], pseudoState: "pressed" });
    expect(doc.statements[5]).toMatchObject({ kind: "patch", ids: ["12:34"], pseudoState: "hover" });

    const mixed = parseFlatDsl(`#a:hover, #b { opacity: 0.5; }`);
    expect(mixed.diagnostics).toHaveLength(1);
    expect(mixed.diagnostics[0].message).toContain("cannot mix pseudo-states");
  });

  it("parses block-level override { ... } and dual-axis :root selectors", () => {
    const src = `
      :root[theme="dark"] { --bg: #08090D; }
      :root[number-mode="compact"] { --gap: 8px; }
      :root[density="mobile"] { --gap: 6px; }
      @instance #save of #btn in #bar {
        override "label" {
          content: "Save"
          color: #FFFFFF;
        }
        override "slot/dot" background: #FF9F0A;
      }
    `;
    const doc = parseFlatDsl(src);
    expect(doc.diagnostics).toEqual([]);
    expect(doc.statements[0]).toMatchObject({ kind: "tokens", axis: "theme", mode: "dark" });
    expect(doc.statements[1]).toMatchObject({ kind: "tokens", axis: "number-mode", mode: "compact" });
    expect(doc.statements[2]).toMatchObject({ kind: "tokens", axis: "density", mode: "mobile" });
    const inst = doc.statements[3];
    expect(inst.kind).toBe("instance");
    if (inst.kind === "instance") {
      expect(inst.declarations).toEqual([
        expect.objectContaining({ overrideTarget: "label", name: "content", value: '"Save"' }),
        expect.objectContaining({ overrideTarget: "label", name: "color", value: "#FFFFFF" }),
        expect.objectContaining({ overrideTarget: "slot/dot", name: "background", value: "#FF9F0A" })
      ]);
    }

    const badAxis = parseFlatDsl(`:root[unknown="x"] { --bg: #000; }`);
    expect(badAxis.diagnostics).toHaveLength(1);
    expect(badAxis.diagnostics[0].message).toContain("unsupported :root axis");
  });
});
