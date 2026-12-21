import { describe, expect, it } from "vitest";
import { addPaddingDelta, paddingDragDelta, paddingHandles, paddingPair } from "../src/core/geometry/padding-handles";

const box = { x: 100, y: 200, width: 300, height: 180 };

describe("paddingHandles", () => {
  it("places one handle on each side, inset by half the side's padding", () => {
    const handles = paddingHandles(box, [10, 20, 30, 40]);
    expect(handles.map((h) => [h.name, h.axis, h.cx, h.cy, h.value])).toEqual([
      ["top", "y", 250, 205, 10],
      ["right", "x", 390, 290, 20],
      ["bottom", "y", 250, 365, 30],
      ["left", "x", 120, 290, 40]
    ]);
  });

  it("keeps zero padding handles reachable with the minimum inset", () => {
    const handles = paddingHandles(box, 0, 10);
    expect(handles.map((h) => [h.cx, h.cy])).toEqual([
      [250, 210],
      [390, 290],
      [250, 370],
      [110, 290]
    ]);
  });

  it("reads scalar padding into all four sides", () => {
    const handles = paddingHandles(box, 16);
    expect(handles.every((h) => h.value === 16)).toBe(true);
  });
});

describe("padding drag math", () => {
  it("maps each side's drag direction to an outward-positive delta", () => {
    expect(paddingDragDelta(0, 0, 12)).toBe(12);
    expect(paddingDragDelta(1, -12, 0)).toBe(12);
    expect(paddingDragDelta(2, 0, -12)).toBe(12);
    expect(paddingDragDelta(3, 12, 0)).toBe(12);
  });

  it("changes only the dragged side and clamps at zero", () => {
    expect(addPaddingDelta([10, 20, 30, 40], 1, 5)).toEqual([10, 25, 30, 40]);
    expect(addPaddingDelta([10, 20, 30, 40], 0, -50)).toEqual([0, 20, 30, 40]);
  });

  it("expands scalar padding into a tuple when one side moves", () => {
    expect(addPaddingDelta(12, 3, 8)).toEqual([12, 12, 12, 20]);
  });

  it("mirrors the dragged side's value onto its opposite when symmetric", () => {
    expect(paddingPair(0)).toEqual([0, 2]);
    expect(paddingPair(3)).toEqual([1, 3]);
    expect(addPaddingDelta([10, 20, 30, 40], 3, 12, true)).toEqual([10, 52, 30, 52]);
    expect(addPaddingDelta([10, 20, 30, 40], 0, 10, true)).toEqual([20, 20, 20, 40]);
  });
});
