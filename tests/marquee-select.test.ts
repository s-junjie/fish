import { describe, it, expect } from "vitest";
import type { DesignElement } from "../src/core/dsl/types";
import { marqueeSelection } from "../src/core/geometry/marquee-select";

const rect = (id: string, x: number, y: number, width = 40, height = 40): DesignElement => ({
  id,
  type: "rect",
  x,
  y,
  width,
  height
});

const frame = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  children: DesignElement[] = []
): DesignElement => ({ id, type: "frame", x, y, width, height, children });

const band = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY });

const ids = (set: Set<string>) => [...set].sort();

describe("marqueeSelection", () => {
  it("selects a frame only when the band encloses it", () => {
    const page = [frame("f", 100, 100, 200, 200, [rect("child", 20, 20)])];
    expect(ids(marqueeSelection(page, band(50, 50, 400, 400)))).toEqual(["f"]);
  });

  it("descends into a frame the band only crosses, and takes what it covers", () => {
    const page = [frame("f", 100, 100, 400, 400, [rect("child", 20, 20), rect("away", 300, 300)])];
    expect(ids(marqueeSelection(page, band(0, 0, 200, 200)))).toEqual(["child"]);
  });

  it("takes nothing when the band only crosses the frame's own background", () => {
    const page = [frame("f", 100, 100, 400, 400, [rect("child", 300, 300)])];
    expect(ids(marqueeSelection(page, band(0, 0, 150, 150)))).toEqual([]);
  });

  it("stops at the deepest frame it encloses, not at that frame's children", () => {
    const page = [
      frame("outer", 100, 100, 600, 600, [
        frame("inner", 40, 40, 100, 100, [rect("deep", 10, 10)]),
        rect("sibling", 400, 400)
      ])
    ];
    expect(ids(marqueeSelection(page, band(120, 120, 280, 280)))).toEqual(["inner"]);
  });

  it("computes nested boxes in canvas space, not parent-local space", () => {
    const page = [frame("f", 300, 200, 300, 300, [rect("child", 20, 10, 50, 50)])];
    expect(ids(marqueeSelection(page, band(0, 0, 300, 200)))).toEqual([]);
    expect(ids(marqueeSelection(page, band(310, 205, 380, 270)))).toEqual(["child"]);
  });

  it("still selects a leaf the band merely touches", () => {
    const page = [rect("a", 0, 0, 100, 100)];
    expect(ids(marqueeSelection(page, band(90, 90, 200, 200)))).toEqual(["a"]);
    expect(ids(marqueeSelection(page, band(100, 100, 200, 200)))).toEqual([]);
  });

  it("skips locked and hidden subtrees", () => {
    const locked = { ...frame("locked", 0, 0, 200, 200, [rect("inside", 10, 10)]) };
    const page: DesignElement[] = [
      { ...locked, locked: true },
      { ...frame("hidden", 300, 0, 200, 200), visible: false },
      rect("open", 600, 0, 100, 100)
    ];
    expect(ids(marqueeSelection(page, band(-10, -10, 700, 300)))).toEqual(["open"]);
  });

  it("reads a rotated frame's child where the canvas paints it", () => {
    const page: DesignElement[] = [
      { ...frame("f", 0, 0, 200, 100, [rect("child", 0, 0, 200, 100)]), rotation: 90 }
    ];
    expect(ids(marqueeSelection(page, band(60, 0, 140, 100)))).toEqual(["child"]);
    expect(ids(marqueeSelection(page, band(0, 0, 30, 30)))).toEqual([]);
  });
});
