import { describe, expect, it } from "vitest";
import type { PathElement, VectorNetwork } from "../src/core/dsl/types";
import { DEFAULT_ELEMENT_COLOR } from "../src/core/dsl/defaults";
import { compileVectorNetwork } from "../src/core/geometry/vector-network";
import {
  applyBucketClick,
  applyBucketFillToPath,
  findRegionAtPoint,
  getCachedPlanarFaces,
  resolveBucketHover
} from "../src/ui/canvas/vector-edit/VectorBucketController";

function makeSplitSquare(): VectorNetwork {
  return {
    vertices: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ],
    segments: [
      { start: 0, end: 1 },
      { start: 1, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 0 },
      { start: 0, end: 2 }
    ]
  };
}

describe("WP-6 VectorBucketController", () => {
  it("caches extracted planar faces per VectorNetwork object identity", () => {
    const net = makeSplitSquare();
    const first = getCachedPlanarFaces(net);
    const second = getCachedPlanarFaces(net);
    expect(first).toBe(second);
    expect(first.length).toBe(2);
  });

  it("highlights candidate empty faces and toggles independent regions on click", () => {
    const net = makeSplitSquare();

    const emptyUpperRight = resolveBucketHover(net, { x: 75, y: 25 });
    expect(emptyUpperRight?.kind).toBe("candidate");
    expect(emptyUpperRight?.filled).toBe(false);

    const withOne = applyBucketClick(net, { x: 75, y: 25 });
    expect(withOne.regions).toHaveLength(1);
    expect(findRegionAtPoint(withOne, { x: 75, y: 25 })).toBe(0);
    expect(findRegionAtPoint(withOne, { x: 25, y: 75 })).toBeNull();

    const filledHover = resolveBucketHover(withOne, { x: 75, y: 25 });
    expect(filledHover?.kind).toBe("existing");
    expect(filledHover?.filled).toBe(true);
    expect(filledHover?.regionIndex).toBe(0);

    const otherHover = resolveBucketHover(withOne, { x: 25, y: 75 });
    expect(otherHover?.kind).toBe("candidate");
    expect(otherHover?.filled).toBe(false);

    const withTwo = applyBucketClick(withOne, { x: 25, y: 75 });
    expect(withTwo.regions).toHaveLength(2);
    expect(compileVectorNetwork(withTwo).fillRegions).toHaveLength(2);

    const removedFirst = applyBucketClick(withTwo, { x: 75, y: 25 });
    expect(removedFirst.regions).toHaveLength(1);
    expect(findRegionAtPoint(removedFirst, { x: 25, y: 75 })).toBe(0);
    expect(findRegionAtPoint(removedFirst, { x: 75, y: 25 })).toBeNull();
  });

  it("auto-adds default fill color when Bucket fills an unfilled path, and preserves existing fills", () => {
    const net = makeSplitSquare();
    const unfilledEl: PathElement = {
      id: "p_unfilled",
      type: "path",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      strokes: [{ color: "#000000", width: 2 }],
      network: net
    };

    const res = applyBucketFillToPath(unfilledEl, net, { x: 75, y: 25 });
    expect(res?.network.regions).toHaveLength(1);
    expect(res?.patch).toEqual({
      fillEnabled: true,
      fills: [{ type: "solid", color: DEFAULT_ELEMENT_COLOR }]
    });

    const disabledFillEl: PathElement = {
      ...unfilledEl,
      fills: [{ type: "solid", color: "#ff0000" }],
      fillEnabled: false
    };
    const resReenabled = applyBucketFillToPath(disabledFillEl, net, { x: 75, y: 25 });
    expect(resReenabled?.patch).toEqual({
      fillEnabled: true,
      fills: [{ type: "solid", color: "#ff0000" }]
    });

    const filledEl: PathElement = {
      ...unfilledEl,
      fills: [{ type: "solid", color: "#22c55e" }],
      network: res!.network
    };
    const resExisting = applyBucketFillToPath(filledEl, res!.network, { x: 25, y: 75 });
    expect(resExisting?.network.regions).toHaveLength(2);
    expect(resExisting?.patch).toBeUndefined();
  });

  it("previews an unpunched inner hole face on hover before punching it out", () => {
    const net: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 },
        { x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }, { x: 25, y: 75 }
      ],
      segments: [
        { start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 3 }, { start: 3, end: 0 },
        { start: 4, end: 5 }, { start: 5, end: 6 }, { start: 6, end: 7 }, { start: 7, end: 4 }
      ],
      regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
    };
    const hover = resolveBucketHover(net, { x: 50, y: 50 });
    expect(hover?.kind).toBe("existing");
    expect(hover?.filled).toBe(true);
    expect(hover?.d).toContain("25");
    expect(hover?.d).not.toContain("100");
  });
});
