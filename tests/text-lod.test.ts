import { describe, it, expect } from "vitest";
import { stabilizeViewportBox } from "../src/core/geometry/cull";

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
