import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { ellipseToPathData } from "../src/core/geometry/shape-path";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { sandboxApplyDslBlocks } from "../src/plugins/agent/engine/sandbox-dsl";

describe("agent feedback fixes", () => {
  it("resolves CSS radial-gradient sizes against the element box", () => {
    const compiled = compileFlatDsl([
      "#circle rect 'Circle' { width: 400px; height: 100px; background: radial-gradient(circle closest-side at 50% 50%, #ffffff, #000000); }",
      "#fixed rect 'Fixed' { width: 400px; height: 100px; background: radial-gradient(circle 120px at 50% 50%, #ffffff, #000000); }",
      "#ellipse rect 'Ellipse' { width: 400px; height: 100px; background: radial-gradient(closest-side at 50% 50%, #ffffff, #000000); }"
    ].join("\n"));
    expect(compiled.diagnostics).toEqual([]);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(true);
    const fills = res.doc.pages[0].children.map((el) => (el.fills as Array<{ rx?: number; ry?: number }>)[0]);
    expect(fills[0].rx).toBeCloseTo(0.125, 4);
    expect(fills[0].ry).toBeCloseTo(0.5, 4);
    expect(fills[1].rx).toBeCloseTo(0.3, 4);
    expect(fills[1].ry).toBeCloseTo(1.2, 4);
    expect(fills[2].rx).toBeCloseTo(0.5, 4);
    expect(fills[2].ry).toBeCloseTo(0.5, 4);
  });

  it("rejects unknown keys in effects and points to the right one", () => {
    const compiled = compileFlatDsl(
      `#glow rect 'Glow' { width: 100px; height: 100px; effects: [{ "type": "layer-blur", "radius": 12 }]; }`
    );
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(false);
    expect(res.results[0].error).toContain('unknown key "radius"');
    expect(res.results[0].error).toContain('did you mean "blur"');
    const valid = compileFlatDsl(
      `#glow rect 'Glow' { width: 100px; height: 100px; effects: [{ "type": "layer-blur", "blur": 12 }]; }`
    );
    const ok = sandboxApplyDslBlocks(createEmptyDocument(), valid.blocks);
    expect(ok.ok).toBe(true);
    expect((ok.doc.pages[0].children[0] as { effects?: unknown[] }).effects).toEqual([
      { type: "layer-blur", blur: 12, enabled: true }
    ]);
  });

  it("accepts multiline inline JSON declarations and reports JSON parse details", () => {
    const dsl = [
      "#card rect 'Card' {",
      "  width: 200px;",
      "  height: 100px;",
      "  effects: [",
      '    { "type": "drop-shadow", "offset": { "x": 0, "y": 8 }, "blur": 24, "color": "#000000" },',
      '    { "type": "layer-blur", "blur": 4 }',
      "  ];",
      "}"
    ].join("\n");
    const compiled = compileFlatDsl(dsl);
    expect(compiled.diagnostics).toEqual([]);
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(true);
    const effects = (res.doc.pages[0].children[0] as { effects?: Array<{ type: string; blur: number }> }).effects;
    expect(effects?.map((e) => e.type)).toEqual(["drop-shadow", "layer-blur"]);
    expect(effects?.[0].blur).toBe(24);

    const bad = compileFlatDsl(
      `#bad rect 'Bad' { width: 10px; height: 10px; effects: [{ "type": "layer-blur", }]; }`
    );
    const diag = bad.diagnostics.find((d) => d.message.includes("invalid inline JSON"));
    expect(diag?.message).toContain('invalid inline JSON for "effects"');
    expect(diag?.message).toContain("got:");

    const nextLineJson = [
      "#grad rect 'Grad' {",
      "  width: 200px;",
      "  height: 100px;",
      "  fills:",
      "  [",
      '    { "type": "solid", "color": "#112233" }',
      "  ];",
      "}",
      "@ops",
      "[",
      '  { "op": "patch", "targetId": "grad", "props": { "opacity": 0.5 } }',
      "];"
    ].join("\n");
    const nextLineCompiled = compileFlatDsl(nextLineJson);
    expect(nextLineCompiled.diagnostics).toEqual([]);
    const nextLineRes = sandboxApplyDslBlocks(createEmptyDocument(), nextLineCompiled.blocks);
    expect(nextLineRes.ok).toBe(true);
    expect((nextLineRes.doc.pages[0].children[0] as { opacity?: number }).opacity).toBe(0.5);
  });

  it("wraps negative ellipse startAngle modulo 360 and fixes the arc snippet", () => {
    const compiled = compileFlatDsl(
      `#seg ellipse 'Arc' { width: 200px; height: 200px; sweep: 60; start-angle: -90; inner-radius: 0.55; gap: 2; background: #3C3D44; }`
    );
    const res = sandboxApplyDslBlocks(createEmptyDocument(), compiled.blocks);
    expect(res.ok).toBe(true);
    expect((res.doc.pages[0].children[0] as { startAngle?: number }).startAngle).toBe(270);
    const base = { id: "e", type: "ellipse" as const, x: 0, y: 0, width: 100, height: 100, sweep: 90, innerRadius: 0 };
    expect(ellipseToPathData({ ...base, startAngle: -90 })).toBe(ellipseToPathData({ ...base, startAngle: 270 }));

    const arc = lookupSchema("arc", 8);
    expect(arc.snippets.arc).toContain("start-angle: 270");
    expect(arc.snippets.arc).toContain("clockwise");
    expect(arc.snippets.arc).not.toContain("start-angle: -90");
    const effect = lookupSchema("effect", 8);
    expect(effect.snippets.effect).toContain("layer-blur");
    expect(effect.snippets.effect).toContain('"blur": 22');
    const paint = lookupSchema("paint", 8);
    expect(paint.snippets.paint).toContain("circle closest-side");
    expect(paint.snippets.paint).not.toContain("radial-gradient(closest-side");
    const oval = lookupSchema("oval", 8);
    expect(oval.snippets.arc).toContain("inner-radius");
  });
});
