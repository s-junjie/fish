import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument, DesignElement } from "../src/core/dsl/types";
import { getActivePage } from "../src/core/dsl/document-ops";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { reconDocument } from "../src/plugins/_shared/agent-core/brief";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";

function build(initial: DesignDocument, source: string) {
  const compiled = compileFlatDsl(source);
  expect(compiled.diagnostics.filter((d) => d.severity === "error"), source).toEqual([]);
  const run = sandboxApplyDslBlocks(initial, compiled.blocks);
  expect(run.failedCount, JSON.stringify(run.results)).toBe(0);
  return run.doc;
}

const base = () =>
  build(
    createEmptyDocument(),
    `:root { --size-heading: 48px; --brand: #E8A33D; }
#hero frame 'Hero' { width: 600px; height: 320px; background: #FFFFFF; }
#title text 'Title' in #hero at (24, 24) { width: 520px; height: 60px; content: 'Ship faster'; font-size: 32px; color: #111111; }
#sub text 'Sub' in #hero at (24, 96) { width: 520px; height: 28px; content: 'Design in code'; font-size: 16px; color: #666666; }
#cta rect 'CTA' in #hero at (24, 160) { width: 160px; height: 48px; background: #222222; border-radius: 12px; }`
  );

describe("agent style ops: upsert-style + apply-style", () => {
  it("creates a text style with token-bound typography, applies it, and resyncs bound layers on update", () => {
    let doc = build(
      base(),
      `@style text "type/heading" { font-family: Inter, sans-serif; font-size: $size-heading; font-weight: 700; line-height: 1.05; letter-spacing: -0.02em; }`
    );
    expect(doc.styles?.length).toBe(1);
    const style = doc.styles![0] as Extract<NonNullable<DesignDocument["styles"]>[number], { styleType: "text" }>;
    expect(style.styleType).toBe("text");
    expect(style.name).toBe("type/heading");
    expect(style.id.startsWith("style_text_")).toBe(true);
    expect(style.style.fontSize).toBe(48);
    expect(style.style.fontWeight).toBe(700);
    expect(style.style.fontFamily).toBe("Inter, sans-serif");
    expect(style.style.tokenBindings?.fontSize).toBeTruthy();

    doc = build(
      doc,
      `#title { text-style: "type/heading"; }`
    );
    const hero = getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> };
    const title = hero.children.find((c) => c.id === "title") as Record<string, unknown>;
    const sub = hero.children.find((c) => c.id === "sub") as Record<string, unknown>;
    expect(title.textStyleId).toBe(style.id);
    expect((title.style as Record<string, unknown>).fontSize).toBe(48);
    expect((title.style as Record<string, unknown>).fontWeight).toBe(700);
    expect(sub.textStyleId).toBeUndefined();

    doc = build(
      doc,
      `@style text "type/heading" { font-family: Inter, sans-serif; font-size: $size-heading; font-weight: 800; line-height: 1.02; letter-spacing: -0.03em; }`
    );
    expect(doc.styles?.length).toBe(1);
    const hero2 = getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> };
    const title2 = hero2.children.find((c) => c.id === "title") as Record<string, unknown>;
    expect((title2.style as Record<string, unknown>).fontSize).toBe(48);
    expect((title2.style as Record<string, unknown>).fontWeight).toBe(800);
    expect((title2.style as Record<string, unknown>).letterSpacing).toBe("-0.03em");
    expect(title2.textStyleId).toBe(style.id);

    doc = build(
      doc,
      `@style text "type/body" { font: 400 16px/1.4 Inter, sans-serif; }`
    );
    doc = build(doc, `#sub { text-style: "type/body"; }`);
    doc = build(
      doc,
      `@style text "type/body" { font: 400 20px/1.3 Inter, sans-serif; }`
    );
    expect(doc.styles?.length).toBe(2);
    const hero3 = getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> };
    const sub3 = hero3.children.find((c) => c.id === "sub") as Record<string, unknown>;
    expect((sub3.style as Record<string, unknown>).fontSize).toBe(20);
    expect((sub3.style as Record<string, unknown>).lineHeight).toBe(1.3);
  });

  it("creates and applies paint, stroke and effect styles, including token-bound paint colours", () => {
    let doc = build(
      base(),
      `@style paint "surface/brand" { background: $brand; }`
    );
    const paintStyle = doc.styles![0] as { id: string; paints: Array<{ color: string; tokenId?: string }> };
    expect(paintStyle.paints[0].color.toLowerCase()).toBe("#e8a33d");
    expect(paintStyle.paints[0].tokenId).toBeTruthy();

    doc = build(
      doc,
      `#cta { fill-style: "surface/brand"; }`
    );
    const cta = (getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> }).children.find(
      (c) => c.id === "cta"
    ) as { fillStyleId?: string; fills: Array<{ color: string }> };
    expect(cta.fillStyleId).toBe(paintStyle.id);
    expect(cta.fills[0].color.toLowerCase()).toBe("#e8a33d");

    doc = build(
      doc,
      `@style stroke "stroke/hairline" { strokes: [{ "width": 2, "color": "#333333" }]; }`
    );
    const strokeId = doc.styles!.find((s) => s.name === "stroke/hairline")!.id;
    doc = build(doc, `#cta { stroke-style: "${strokeId}"; }`);
    const cta2 = (getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> }).children.find(
      (c) => c.id === "cta"
    ) as { strokeStyleId?: string; strokes: Array<{ color?: string; width: number }> };
    expect(cta2.strokeStyleId).toBe(strokeId);
    expect(cta2.strokes[0]).toMatchObject({ color: "#333333", width: 2 });

    doc = build(
      doc,
      `@style effect "effect/card" { effects: [{ "type": "drop-shadow", "color": "#00000040", "offset": { "x": 0, "y": 8 }, "blur": 24 }]; }`
    );
    const effectId = doc.styles!.find((s) => s.name === "effect/card")!.id;
    doc = build(doc, `#cta { effect-style: "effect/card"; }`);
    const cta3 = (getActivePage(doc).children[0] as unknown as { children: Array<Record<string, unknown>> }).children.find(
      (c) => c.id === "cta"
    ) as { effectStyleId?: string; effects: Array<{ type: string; color?: string }> };
    expect(cta3.effectStyleId).toBe(effectId);
    expect(cta3.effects[0]).toMatchObject({ type: "drop-shadow", color: "#00000040" });
  });

  it("rejects colour/alignment inside a text style, wrong target types, missing styles and name collisions", () => {
    const doc = base();
    const withColor = applyOps(doc, [
      { op: "upsert-style", styleType: "text", name: "type/bad", style: { fontSize: 40, color: "#FF0000" } }
    ]);
    expect(withColor.outcomes[0].ok).toBe(false);
    expect(withColor.outcomes[0].detail).toContain("declares type only");

    const created = applyOps(doc, [
      { op: "upsert-style", styleType: "text", name: "type/heading", style: { fontSize: 40 } }
    ]);
    expect(created.outcomes[0].ok).toBe(true);
    const nonText = applyOps(created.doc, [{ op: "apply-style", style: "type/heading", targetIds: ["hero"] }]);
    expect(nonText.outcomes[0].ok).toBe(false);
    expect(nonText.outcomes[0].detail).toContain("only bind text elements");

    const missing = applyOps(created.doc, [{ op: "apply-style", style: "nope", targetIds: ["title"] }]);
    expect(missing.outcomes[0].ok).toBe(false);
    expect(missing.outcomes[0].detail).toContain("no style");
    expect(missing.outcomes[0].detail).toContain("type/heading");

    const collision = applyOps(created.doc, [
      { op: "upsert-style", styleType: "paint", name: "Type/Heading", paints: [{ type: "solid", color: "#FFFFFF" }] }
    ]);
    expect(collision.outcomes[0].ok).toBe(false);
    expect(collision.outcomes[0].detail).toContain("already used");

    const badType = applyOps(created.doc, [
      { op: "upsert-style", styleType: "layoutGuide", name: "guides/grid" }
    ]);
    expect(badType.outcomes[0].ok).toBe(false);
  });

  it("surfaces styles in get_brief recon, schema_lookup, dsl.md and the system prompt", () => {
    const doc = build(
      base(),
      `@style text "type/heading" { font-size: 40px; }`
    );
    const recon = reconDocument(doc);
    expect(recon.styles).toEqual([
      expect.objectContaining({ name: "type/heading", styleType: "text" })
    ]);
    const lookup = lookupSchema("style");
    expect(lookup.ops?.map((o) => o.name)).toEqual(expect.arrayContaining(["upsert-style", "apply-style"]));
    expect(lookup.snippets.style).toContain("@style");
    expect(lookup.snippets.style).toContain("text-style");
    expect(AGENT_SYSTEM_PROMPT).toContain("@style");
    expect(AGENT_SYSTEM_PROMPT).toContain("text-style");
    const lookupText = lookupSchema("text style");
    expect(lookupText.snippets.style ?? lookupText.snippets.text).toBeTruthy();
  });
});
