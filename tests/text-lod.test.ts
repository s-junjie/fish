import { describe, it, expect } from "vitest";
import { textLodMode, MIN_TEXT_FONT_SCREEN_PX } from "../src/ui/canvas/text-lod";
import { subtreeZoomLodChanged } from "../src/ui/canvas/zoom-lod";
import { stabilizeViewportBox } from "../src/core/geometry/cull";
import { pageNeedsBackdropSafeStage } from "../src/ui/canvas/stage-transform-mode";
import type { DesignElement, TextElement } from "../src/core/dsl/types";

const textEl = (over: Partial<TextElement> = {}): TextElement =>
  ({
    id: "t1",
    type: "text",
    x: 0,
    y: 0,
    width: 120,
    height: 24,
    content: "Hello",
    style: { fontSize: 16, fontFamily: "Inter", color: "#000000" },
    ...over
  }) as unknown as TextElement;

describe("text zoom LOD", () => {
  it("renders full text when screen font size meets threshold", () => {
    expect(textLodMode(textEl(), 1)).toBe("full");
    expect(textLodMode(textEl(), MIN_TEXT_FONT_SCREEN_PX / 16)).toBe("full");
  });

  it("greeks unreadable text when box is still visible on screen", () => {
    // fontSize=16 * 0.1 = 1.6px (< 3.5), height=24 * 0.1 = 2.4px (>= 1.5), width=120 * 0.1 = 12px (>= 2)
    expect(textLodMode(textEl(), 0.1)).toBe("greek");
  });

  it("hides sub-pixel text completely when zoomed far out", () => {
    // height=24 * 0.03 = 0.72px (< 1.5)
    expect(textLodMode(textEl(), 0.03)).toBe("hidden");
  });

  it("only invalidates memoized subtrees when zoom crosses a LOD threshold", () => {
    const frame = {
      id: "f1",
      type: "frame",
      x: 0,
      y: 0,
      width: 300,
      height: 100,
      children: [textEl()]
    } as unknown as DesignElement;
    const ctx = { selectedIds: new Set<string>(), viewportBox: { x: 0, y: 0, width: 1000, height: 1000 } };

    // Both full -> no re-render needed
    expect(subtreeZoomLodChanged(frame, 0.5, 1.0, ctx)).toBe(false);
    // Both hidden -> no re-render needed
    expect(subtreeZoomLodChanged(frame, 0.02, 0.04, ctx)).toBe(false);
    // Crossing full <-> greek -> re-render required
    expect(subtreeZoomLodChanged(frame, 0.5, 0.1, ctx)).toBe(true);
    // Crossing greek <-> hidden -> re-render required
    expect(subtreeZoomLodChanged(frame, 0.1, 0.03, ctx)).toBe(true);
    // Without viewportBox (export/canvas-only) -> never triggers LOD re-render
    expect(subtreeZoomLodChanged(frame, 0.5, 0.03, { selectedIds: new Set<string>(), viewportBox: null })).toBe(false);
  });
});

describe("viewport culling hysteresis", () => {
  it("keeps the previous viewportBox reference while panning within buffer", () => {
    const prev = { x: -500, y: -500, width: 2000, height: 1800 };
    const nextTight = { x: 50, y: 50, width: 1000, height: 800 };
    const nextBuffered = { x: -450, y: -450, width: 2000, height: 1800 };
    expect(stabilizeViewportBox(prev, nextTight, nextBuffered, 1, 1)).toBe(prev);
  });

  it("updates viewportBox when panning past the buffer or zooming significantly", () => {
    const prev = { x: -500, y: -500, width: 2000, height: 1800 };
    const outsideTight = { x: 600, y: 50, width: 1000, height: 800 };
    const nextBuffered = { x: 100, y: -450, width: 2000, height: 1800 };
    expect(stabilizeViewportBox(prev, outsideTight, nextBuffered, 1, 1)).toBe(nextBuffered);

    const insideTight = { x: 50, y: 50, width: 500, height: 400 };
    expect(stabilizeViewportBox(prev, insideTight, nextBuffered, 1, 2)).toBe(nextBuffered);
  });
});

describe("backdrop-safe stage with zoom LOD", () => {
  it("stays on GPU composited path when zoomed out below backdrop LOD threshold", () => {
    const blur = { type: "backdrop-blur" as const, blur: 12, enabled: true };
    const els = [
      { id: "a", type: "rect", x: 0, y: 0, width: 100, height: 50, effects: [blur], blendMode: "multiply" }
    ] as unknown as DesignElement[];
    // At zoom=0.05, min(100, 50)*0.05 = 2.5px < 8px -> backdrop does not paint -> GPU path
    expect(pageNeedsBackdropSafeStage(els, 0.05)).toBe(false);
    // At zoom=1.0, backdrop paints -> backdrop-safe group path
    expect(pageNeedsBackdropSafeStage(els, 1.0)).toBe(true);
  });
});
