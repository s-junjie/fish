import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import type { FrameElement, TextElement } from "../src/core/dsl/types";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { compileFlatDsl, printElementsToFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";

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

  it("never imports flat-dsl from core runtime shell files", () => {
    const coreFiles = [
      ...collectTsFiles(path.resolve("src/core")).filter((f) => !f.includes(`${path.sep}cli${path.sep}`)),
      ...collectTsFiles(path.resolve("src/ui"))
    ];
    const offenders = coreFiles.filter((file) => fs.readFileSync(file, "utf8").includes("flat-dsl"));
    expect(offenders).toEqual([]);
  });
});
