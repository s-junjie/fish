import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { validateTokenRefs } from "../src/core/validate-tokens";
import type { FrameElement, TextElement } from "../src/core/dsl/types";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import {
  compileFlatDsl,
  FLAT_DSL_AT_RULES,
  FLAT_DSL_DECLARATIVE_AT_RULES,
  FLAT_DSL_MUTATION_AT_RULES,
  printElementsToFlatDsl
} from "../src/plugins/_shared/agent-core/flat-dsl";

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("Flat DSL round-trip and bundle boundary", () => {
  it("round-trips DSL -> applyOps -> printElementsToFlatDsl -> applyOps including colon and quoted special IDs", () => {
    const src = `
      :root {
        --bg: #10141C;
        --ink: #EEF2F7;
      }
      #"hero/main 1" frame "Hero" {
        width: 390px;
        height: 400px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: var(--bg);
        children: #12:34;
      }
      #12:34 text "Title" {
        content: "Roundtrip OK";
        font-size: 20px;
        font-weight: 600;
        color: var(--ink);
      }
    `;
    const firstCompile = compileFlatDsl(src);
    expect(firstCompile.diagnostics).toEqual([]);
    const firstDoc = applyOps(createEmptyDocument(), firstCompile.blocks.flatMap((b) => b.ops));
    expect(firstDoc.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(firstDoc.doc).children, firstDoc.doc, {
      includeTokens: true
    });
    expect(printed).toContain('#"hero/main 1" frame "Hero"');
    expect(printed).toContain('#12:34 text "Title"');

    const secondCompile = compileFlatDsl(printed);
    expect(secondCompile.diagnostics).toEqual([]);
    const secondDoc = applyOps(createEmptyDocument(), secondCompile.blocks.flatMap((b) => b.ops));
    expect(secondDoc.outcomes.filter((o) => !o.ok)).toEqual([]);

    const hero1 = getActivePage(firstDoc.doc).children[0] as FrameElement;
    const hero2 = getActivePage(secondDoc.doc).children[0] as FrameElement;
    expect(hero2.id).toBe(hero1.id);
    expect(hero2.width).toBe(hero1.width);
    expect(hero2.height).toBe(hero1.height);
    const t1 = hero1.children[0] as TextElement;
    const t2 = hero2.children[0] as TextElement;
    expect(t2.id).toBe(t1.id);
    expect(t2.content).toBe(t1.content);
    expect(t2.style.fontSize).toBe(t1.style.fontSize);
  });

  it("round-trips linear-gradient, backdrop-blur, sizing width: fill without duplicate width, and complex JSON arrays", () => {
    const src = `
      #card frame "Glass Card" {
        width: 320px;
        height: 200px;
        display: flex;
        flex-direction: column;
        background: linear-gradient(180deg, #1A1C24 0%, #0E0F14 100%);
        backdrop-filter: blur(16px);
        children: #lbl;
      }
      #lbl text "Label" {
        content: "Hello";
        width: fill;
        color: #FFFFFF;
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc);
    expect(printed).toContain("background: linear-gradient(");
    expect(printed).toContain("backdrop-filter: blur(16px);");
    const lblSection = printed.slice(printed.indexOf('#lbl text "Label"'));
    expect(lblSection.match(/^\s*width:/gm)).toHaveLength(1);
    expect(lblSection).toContain("width: fill;");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);

    const card1 = getActivePage(d1.doc).children[0] as FrameElement;
    const card2 = getActivePage(d2.doc).children[0] as FrameElement;
    expect(card2.fills?.[0]?.type).toBe("linear-gradient");
    expect(card2.effects?.some((e) => e.type === "backdrop-blur")).toBe(true);
    expect(card2.effects?.[0]).toMatchObject({ type: "backdrop-blur", blur: 32 });
    expect(card1.fills?.[0]?.type).toBe(card2.fills?.[0]?.type);

    const complex = compileFlatDsl(`#raw frame "Raw" { width: 100px; height: 100px; fills: [{"type":"solid","color":"#FF0000"},{"type":"linear-gradient","angle":90,"from":"#000000","to":"#FFFFFF"}]; }`);
    const d3 = applyOps(createEmptyDocument(), complex.blocks.flatMap((b) => b.ops));
    expect(d3.outcomes.every((o) => o.ok)).toBe(true);
    const rawFrame = getActivePage(d3.doc).children[0] as FrameElement;
    expect(rawFrame.fills).toHaveLength(2);
  });

  it("round-trips :hover/:active, liquid-glass(), tear(), multi-shadow, multi-layer background, and var(--token)", () => {
    const src = `
      :root {
        --surface: #141821;
      }
      #card frame "Rich Card" {
        width: 320px;
        height: 200px;
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0) 100%), #141821;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), 0 12px 28px rgba(0, 0, 0, 0.45);
        backdrop-filter: liquid-glass(frost 10, refraction 80, depth 12);
        tear: edge(bottom, scale 140, roughness 0.5, seed 2);
      }
      #badge rect "Surface Badge" {
        width: 80px;
        height: 32px;
        background: var(--surface);
      }
      #card:hover {
        background: #1D2330;
        opacity: 0.92;
      }
      #card:active {
        opacity: 0.8;
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain("var(--surface)");
    expect(printed).toContain("liquid-glass(");
    expect(printed).toContain("tear: edge(bottom");
    expect(printed).toContain("#card:hover {");
    expect(printed).toContain("#card:active {");
    expect(printed).toContain("box-shadow:");
    expect(printed).not.toContain("effects: [");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);

    const printedAgain = printElementsToFlatDsl(getActivePage(d2.doc).children, d2.doc, { includeTokens: true });
    expect(printedAgain).toBe(printed);
  });

  it("round-trips dual-axis :root modes and @instance block overrides idempotently", () => {
    const src = `
      :root {
        --bg: #FFFFFF;
        --gap: 16px;
      }
      :root[theme="dark"] {
        --bg: #0E0F14;
      }
      :root[number-mode="compact"] {
        --gap: 8px;
      }
      #btn frame "Button" {
        width: 120px;
        height: 40px;
        display: flex;
        children: #label;
      }
      #label text "Label" {
        content: "Default";
        color: #FFFFFF;
      }
      @component #btn;
      @instance #btn_save of #btn {
        override "label" {
          content: "Save";
          opacity: 0.9;
        }
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain(':root[theme="dark"] {');
    expect(printed).toContain(':root[number-mode="compact"] {');
    expect(printed).toContain('@instance #btn_save of #btn {');
    expect(printed).toContain('override "label" {');

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);

    const printedAgain = printElementsToFlatDsl(getActivePage(d2.doc).children, d2.doc, { includeTokens: true });
    expect(printedAgain).toBe(printed);
    expect(validateTokenRefs(d2.doc)).toEqual([]);
  });

  it("partitions FLAT_DSL_AT_RULES cleanly into declarative and mutation sets and quotes :hover literal IDs on print", () => {
    const declSet = new Set<string>(FLAT_DSL_DECLARATIVE_AT_RULES);
    const mutSet = new Set<string>(FLAT_DSL_MUTATION_AT_RULES);
    for (const r of declSet) expect(mutSet.has(r)).toBe(false);
    const union = new Set<string>([...declSet, ...mutSet]);
    expect(union.size).toBe(FLAT_DSL_AT_RULES.length);
    for (const r of FLAT_DSL_AT_RULES) expect(union.has(r)).toBe(true);

    const src = `#"btn:hover" rect "Literal" { width: 40px; height: 20px; background: #222222; }`;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);
    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc);
    expect(printed).toContain('#"btn:hover" rect "Literal"');
    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
  });

  it("never imports flat-dsl from core runtime shell files", () => {
    const coreFiles = [
      ...collectTsFiles(path.resolve("src/core")).filter((f) => !f.includes(`${path.sep}cli${path.sep}`)),
      ...collectTsFiles(path.resolve("src/ui"))
    ];
    const offenders = coreFiles.filter((file) => fs.readFileSync(file, "utf8").includes("flat-dsl"));
    expect(offenders).toEqual([]);
  });

  it("preserves dots and CJK characters in token names across var() projection and re-import", () => {
    const src = `
      :root {
        --brand.accent: #FF5500;
        --主色: #112233;
      }
      #box rect "Box" {
        width: 100px;
        height: 100px;
        background: var(--brand.accent);
        border: 1px solid var(--主色);
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain("var(--brand.accent)");
    expect(printed).toContain("var(--主色)");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);
    expect(validateTokenRefs(d2.doc)).toEqual([]);
    const box2 = getActivePage(d2.doc).children[0] as any;
    expect(box2.fills?.[0]?.tokenId).toBeTruthy();
    expect(box2.strokes?.[0]?.tokenId).toBeTruthy();
  });

  it("normalizes :root[mode=...] to theme axis and rejects number tokens on it", () => {
    const src = `
      :root[mode="dark"] {
        --gap: 8px;
        --bg: #112233;
      }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics.some((d) => d.severity === "error" && d.message.includes("--gap"))).toBe(true);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.doc.modes?.some((m) => m.id === "dark")).toBe(true);
    expect(res.doc.numberModes?.some((m) => m.id === "dark")).toBeFalsy();

    const directFail = applyOps(createEmptyDocument(), [
      { op: "create-token", name: "gap", type: "number", value: 8, mode: "dark", axis: "mode" }
    ]);
    expect(directFail.outcomes[0].ok).toBe(false);
  });

  it("preserves var(--token) bindings inside :hover and :active state blocks across round-trip", () => {
    const src = `
      :root {
        --base: #222222;
        --hover-bg: #3344FF;
      }
      :root[theme="dark"] {
        --hover-bg: #6688FF;
      }
      #btn rect "Btn" {
        width: 120px;
        height: 40px;
        background: var(--base);
      }
      #btn:hover {
        background: var(--hover-bg);
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);
    const btn1 = getActivePage(d1.doc).children[0] as any;
    expect(btn1.hover?.fills?.[0]?.tokenId).toBeTruthy();

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain("#btn:hover {");
    expect(printed).toContain("background: var(--hover-bg);");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    const btn2 = getActivePage(d2.doc).children[0] as any;
    expect(btn2.hover?.fills?.[0]?.tokenId).toBeTruthy();
    expect(validateTokenRefs(d2.doc)).toEqual([]);
  });

  it("preserves gradient stop and multi-layer background tokenIds symmetrically across round-trip", () => {
    const src = `
      :root {
        --a: #FF0066;
        --b: #6600FF;
        --bg: #10141C;
      }
      #hero rect "Hero" {
        width: 300px;
        height: 160px;
        background: linear-gradient(90deg, var(--a) 0%, var(--b) 100%), var(--bg);
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);
    const hero1 = getActivePage(d1.doc).children[0] as any;
    expect(hero1.fills).toHaveLength(2);
    expect(hero1.fills[0].tokenId).toBeTruthy();
    expect(hero1.fills[1].stops[0].tokenId).toBeTruthy();
    expect(hero1.fills[1].stops[1].tokenId).toBeTruthy();

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain("linear-gradient(90deg, var(--a) 0%, var(--b) 100%), var(--bg)");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    const hero2 = getActivePage(d2.doc).children[0] as any;
    expect(hero2.fills).toHaveLength(2);
    expect(hero2.fills[0].tokenId).toBeTruthy();
    expect(hero2.fills[1].stops[0].tokenId).toBeTruthy();
    expect(hero2.fills[1].stops[1].tokenId).toBeTruthy();
    expect(validateTokenRefs(d2.doc)).toEqual([]);
  });

  it("prints @instance overrides and token-bound effects without internal tok_ IDs so fresh re-import has no dangling tokens", () => {
    const src = `
      :root {
        --accent: #3B82F6;
        --shadow: #000000;
      }
      #btn frame "Button" {
        width: 120px;
        height: 40px;
        display: flex;
        children: #lbl;
      }
      #lbl rect "Swatch" {
        width: 24px;
        height: 24px;
        background: #FFFFFF;
      }
      @component #btn;
      @instance #inst of #btn {
        override "lbl" {
          background: var(--accent);
        }
      }
      #card rect "Card" {
        width: 100px;
        height: 60px;
        background: #FFFFFF;
        effects: [{"type":"drop-shadow","color":"var(--shadow)","offset":{"x":0,"y":4},"blur":12}];
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).not.toMatch(/\btok_[A-Za-z0-9_-]+/);

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);
    expect(validateTokenRefs(d2.doc)).toEqual([]);
    const card2 = getActivePage(d2.doc).children.find((e) => e.id === "card") as any;
    expect(card2.effects?.[0]?.tokenId).toBeTruthy();
  });

  it("projects and round-trips number tokenBindings (border-radius, gap, padding)", () => {
    const src = `
      :root {
        --space: 12px;
        --radius: 16px;
      }
      :root[number-mode="compact"] {
        --space: 6px;
        --radius: 8px;
      }
      #box frame "Box" {
        width: 240px;
        height: 120px;
        display: flex;
        gap: var(--space);
        padding: var(--space);
        border-radius: var(--radius);
        background: #1A1C24;
      }
    `;
    const c1 = compileFlatDsl(src);
    expect(c1.diagnostics).toEqual([]);
    const d1 = applyOps(createEmptyDocument(), c1.blocks.flatMap((b) => b.ops));
    expect(d1.outcomes.every((o) => o.ok)).toBe(true);

    const printed = printElementsToFlatDsl(getActivePage(d1.doc).children, d1.doc, { includeTokens: true });
    expect(printed).toContain("gap: var(--space);");
    expect(printed).toContain("padding: var(--space);");
    expect(printed).toContain("border-radius: var(--radius);");

    const c2 = compileFlatDsl(printed);
    expect(c2.diagnostics).toEqual([]);
    const d2 = applyOps(createEmptyDocument(), c2.blocks.flatMap((b) => b.ops));
    expect(d2.outcomes.every((o) => o.ok)).toBe(true);
    const box2 = getActivePage(d2.doc).children[0] as any;
    expect(box2.tokenBindings?.gap).toBeTruthy();
    expect(box2.tokenBindings?.padding).toBeTruthy();
    expect(box2.tokenBindings?.borderRadius).toBeTruthy();
    expect(validateTokenRefs(d2.doc)).toEqual([]);
  });

  it("blocks errored pseudo/override blocks from partially executing and validates state keys", () => {
    const setup = compileFlatDsl(`
      #btn frame "Btn" { width: 100px; height: 40px; background: #111111; children: #lbl; }
      #lbl text "Label" { content: "Hi"; color: #FFFFFF; }
      @component #btn;
      @instance #inst of #btn;
    `);
    const base = applyOps(createEmptyDocument(), setup.blocks.flatMap((b) => b.ops)).doc;

    const badPseudo = compileFlatDsl(`
      #btn:hover { width: 200px; opacity: 0.5; }
      #btn:active { index: 2; opacity: 0.8; }
      #inst { override "lbl" { children: #x; content: "Nope"; } }
    `);
    expect(badPseudo.diagnostics.filter((d) => d.severity === "error")).toHaveLength(3);
    expect(badPseudo.blocks).toEqual([]);

    const goodPseudo = compileFlatDsl(`
      #btn:hover { border-color: #FF0000; border-radius-y: 8px; }
    `);
    expect(goodPseudo.diagnostics).toEqual([]);
    expect(goodPseudo.blocks).toHaveLength(1);
    const applied = applyOps(base, goodPseudo.blocks.flatMap((b) => b.ops));
    expect(applied.outcomes.every((o) => o.ok)).toBe(true);
  });

  it("supports cross-page @move and @duplicate with collision and missing-page guards", () => {
    const setupP1 = compileFlatDsl(`
      #card frame "Card" { width: 200px; height: 120px; x: 10px; y: 20px; background: #222222; children: #title; }
      #title text "Title" { content: "Hello"; color: #FFFFFF; }
      #dup rect "Dup" { width: 40px; height: 40px; background: #333333; }
      @add-page "Page 2" as #page_2;
    `);
    expect(setupP1.diagnostics).toEqual([]);
    const p1Res = applyOps(createEmptyDocument(), setupP1.blocks.flatMap((b) => b.ops));
    expect(p1Res.outcomes.every((o) => o.ok)).toBe(true);

    const setupP2 = compileFlatDsl(`
      #container frame "Container" { width: 400px; height: 400px; x: 0px; y: 0px; }
      #dup rect "Existing Dup" { width: 40px; height: 40px; background: #444444; }
    `);
    expect(setupP2.diagnostics).toEqual([]);
    const p2Res = applyOps({ ...p1Res.doc, activePageId: "page_2" }, setupP2.blocks.flatMap((b) => b.ops));
    expect(p2Res.outcomes.every((o) => o.ok)).toBe(true);
    const baseDoc = { ...p2Res.doc, activePageId: p1Res.doc.pages[0].id };

    const moveCompiled = compileFlatDsl(`@move #card to "Page 2" in #container at 0;`);
    expect(moveCompiled.diagnostics).toEqual([]);
    const moved = applyOps(baseDoc, moveCompiled.blocks.flatMap((b) => b.ops));
    expect(moved.outcomes.every((o) => o.ok)).toBe(true);
    expect(moved.doc.pages[0].children.some((e) => e.id === "card")).toBe(false);
    const container = moved.doc.pages[1].children.find((e) => e.id === "container") as FrameElement;
    expect(container.children[0]?.id).toBe("card");

    const collide = compileFlatDsl(`@move #dup to "Page 2";`);
    const collided = applyOps(moved.doc, collide.blocks.flatMap((b) => b.ops));
    expect(collided.outcomes[0].ok).toBe(false);
    expect(collided.outcomes[0].detail).toContain("already exists");

    const missing = compileFlatDsl(`@move #dup to "NoSuchPage";`);
    const missingRes = applyOps(moved.doc, missing.blocks.flatMap((b) => b.ops));
    expect(missingRes.outcomes[0].ok).toBe(false);
    expect(missingRes.outcomes[0].detail).toContain('no page matching "NoSuchPage"');

    const dupCompiled = compileFlatDsl(`@duplicate #dup x 2 to "Page 2" in #container;`);
    expect(dupCompiled.diagnostics).toEqual([]);
    const duped = applyOps(moved.doc, dupCompiled.blocks.flatMap((b) => b.ops));
    expect(duped.outcomes.every((o) => o.ok)).toBe(true);
    expect(duped.doc.pages[0].children.some((e) => e.id === "dup")).toBe(true);
    const containerAfterDup = duped.doc.pages[1].children.find((e) => e.id === "container") as FrameElement;
    expect(containerAfterDup.children).toHaveLength(3);
  });
});
