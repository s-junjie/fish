import { describe, expect, it } from "vitest";
import { toCssElementView } from "../src/core/dsl/css-view";
import type { DesignDocument, RectElement, TextElement } from "../src/core/dsl/types";

describe("toCssElementView", () => {
  it("projects single solid fill, inside stroke, and shadow to CSS properties", () => {
    const rect: RectElement = {
      id: "r1",
      type: "rect",
      x: 10,
      y: 20,
      width: 120,
      height: 48,
      borderRadius: 8,
      sizing: { width: "fixed", height: "fixed" },
      fills: [{ type: "solid", color: "#3b82f6" }],
      strokes: [{ width: 2, color: "#1d4ed8", align: "inside", style: "solid" }],
      effects: [{ type: "drop-shadow", offset: { x: 0, y: 4 }, blur: 12, spread: 0, color: "rgba(0,0,0,0.2)" }]
    };

    const view = toCssElementView(rect);
    expect(view.background).toBe("#3b82f6");
    expect(view.fills).toBeUndefined();
    expect(view.border).toBe("2px solid #1d4ed8");
    expect(view.strokes).toBeUndefined();
    expect(view["box-shadow"]).toBe("0px 4px 12px rgba(0,0,0,0.2)");
    expect(view.effects).toBeUndefined();
    expect(view["border-radius"]).toBe("8px");
    expect(view.sizing).toBeUndefined();
  });

  it("projects text solid fill to color and flattens style", () => {
    const text: TextElement = {
      id: "t1",
      type: "text",
      x: 0,
      y: 0,
      width: 100,
      height: 24,
      content: "Hello",
      fills: [{ type: "solid", color: "#111827" }],
      style: { fontFamily: "Inter", fontSize: 14, fontWeight: 600, color: "#111827" }
    };

    const view = toCssElementView(text);
    expect(view.color).toBe("#111827");
    expect(view.background).toBeUndefined();
    expect(view.fills).toBeUndefined();
    expect(view["font-family"]).toBe("Inter");
    expect(view["font-size"]).toBe("14px");
    expect(view["font-weight"]).toBe(600);
    expect(view.style).toBeUndefined();
  });

  it("keeps multi-layer fills/strokes and token names", () => {
    const doc = {
      version: "0.1",
      name: "Tokens",
      canvas: { width: 400, height: 300 },
      tokens: [{ id: "tok_primary", name: "color/primary", type: "color", value: "#2563eb" }],
      pages: [{ id: "p1", name: "Page 1", children: [] }]
    } as unknown as DesignDocument;

    const rect: RectElement = {
      id: "r2",
      type: "rect",
      x: 0,
      y: 0,
      width: 80,
      height: 80,
      fills: [{ type: "solid", color: "#2563eb", tokenId: "tok_primary" }],
      strokes: [
        { width: 1, color: "#000", align: "outside" },
        { width: 2, color: "#fff", align: "inside" }
      ],
      sizing: { width: "fill", height: "fixed" }
    };

    const view = toCssElementView(rect, doc);
    expect(view.background).toBe("$color/primary");
    expect(Array.isArray(view.strokes)).toBe(true);
    expect(view.sizing).toEqual({ width: "fill" });

    const varView = toCssElementView(rect, doc, { tokenFormat: "var" });
    expect(varView.background).toBe("var(--color-primary)");
  });

  it("projects multi-shadow and multi-layer fills in CSS top-first order", () => {
    const rect: RectElement = {
      id: "r3",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [
        { type: "solid", color: "#111111" },
        {
          type: "linear-gradient",
          angle: 180,
          from: "#ffffff",
          to: "#000000",
          stops: [{ color: "#ffffff", offset: 0 }, { color: "#000000", offset: 1 }]
        }
      ],
      effects: [
        { type: "drop-shadow", offset: { x: 0, y: 12 }, blur: 24, spread: 0, color: "rgba(0,0,0,0.4)" },
        { type: "drop-shadow", offset: { x: 0, y: 2 }, blur: 4, spread: 0, color: "rgba(0,0,0,0.2)" }
      ]
    };

    const view = toCssElementView(rect);
    expect(view.background).toBe("linear-gradient(180deg, #ffffff 0%, #000000 100%), #111111");
    expect(view.fills).toBeUndefined();
    expect(view["box-shadow"]).toBe("0px 2px 4px rgba(0,0,0,0.2), 0px 12px 24px rgba(0,0,0,0.4)");
    expect(view.effects).toBeUndefined();
  });
});
