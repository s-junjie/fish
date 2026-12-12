import { describe, expect, it } from "vitest";
import type { VectorNetwork } from "../src/core/dsl/types";
import {
  applyVertexCornerRadii,
  compileVectorNetwork,
  evalCubic,
  networkToPathData,
  pathDataToNetwork,
  segmentCubic
} from "../src/core/geometry/vector-network";

describe("vector-network convert & compile", () => {
  it("round-trips multi-subpath SVG d with holes and preserves fillRule", () => {
    const d = "M 0 0 L 100 0 L 100 100 L 0 100 Z M 25 25 L 75 25 L 75 75 L 25 75 Z";
    const net = pathDataToNetwork(d, "evenodd");
    expect(net.vertices).toHaveLength(8);
    expect(net.segments).toHaveLength(8);
    expect(net.regions).toHaveLength(1);
    expect(net.regions![0].windingRule).toBe("evenodd");
    expect(net.regions![0].loops).toHaveLength(2);

    const compiled = compileVectorNetwork(net);
    expect(compiled.fillRegions).toHaveLength(1);
    expect(compiled.fillRegions[0].fillRule).toBe("evenodd");
    expect(compiled.bounds).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 100 });

    const outD = networkToPathData(net);
    const reParsed = pathDataToNetwork(outD, "evenodd");
    expect(reParsed.vertices).toHaveLength(8);
    expect(reParsed.segments).toHaveLength(8);
  });

  it("merges coincident vertices into T/Y/cube branching topology", () => {
    const tD = "M 0 0 L 50 0 L 100 0 M 50 0 L 50 80";
    const tNet = pathDataToNetwork(tD);
    expect(tNet.vertices).toHaveLength(4);
    expect(tNet.segments).toHaveLength(3);
    const centerIdx = tNet.vertices.findIndex((v) => v.x === 50 && v.y === 0);
    expect(centerIdx).toBeGreaterThan(-1);
    const centerDeg = tNet.segments.filter((s) => s.start === centerIdx || s.end === centerIdx).length;
    expect(centerDeg).toBe(3);

    const cubeD =
      "M 50 0 L 100 25 L 50 50 L 0 25 Z " +
      "M 0 25 L 0 75 L 50 100 L 50 50 " +
      "M 100 25 L 100 75 L 50 100";
    const cubeNet = pathDataToNetwork(cubeD);
    expect(cubeNet.vertices).toHaveLength(7);
    expect(cubeNet.segments).toHaveLength(9);
  });

  it("converts quadratic and cubic curves and initializes degree-2 mirror", () => {
    const d = "M 0 50 C 0 10 100 10 100 50 C 100 90 0 90 0 50 Z";
    const net = pathDataToNetwork(d);
    expect(net.vertices).toHaveLength(2);
    expect(net.segments).toHaveLength(2);
    expect(net.vertices[0].mirror).toBe("all");
    expect(net.vertices[1].mirror).toBe("all");

    const quad = pathDataToNetwork("M 0 0 Q 50 100 100 0");
    expect(quad.segments).toHaveLength(1);
    const cub = segmentCubic(quad, 0)!;
    const mid = evalCubic(cub.p0, cub.c1, cub.c2, cub.p1, 0.5);
    expect(mid.x).toBeCloseTo(50, 1);
    expect(mid.y).toBeCloseTo(50, 1);
  });

  it("caches compileVectorNetwork results in WeakMap", () => {
    const net: VectorNetwork = {
      vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }],
      segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }]
    };
    const first = compileVectorNetwork(net);
    const second = compileVectorNetwork(net);
    expect(first).toBe(second);
  });

  it("applies single-vertex cornerRadius for 90 deg, acute, obtuse, and clamps over-limit radii", () => {
    const square: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, cornerRadius: 20 },
        { x: 100, y: 0, cornerRadius: 200 },
        { x: 100, y: 100 },
        { x: 0, y: 100 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 }
      ],
      regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
    };
    const expanded = applyVertexCornerRadii(square);
    expect(expanded.vertices.length).toBe(6);
    expect(expanded.segments.length).toBe(6);
    expect(expanded.regions![0].loops[0]).toHaveLength(6);

    const v0ArcSeg = expanded.segments[4];
    const pA = expanded.vertices[v0ArcSeg.start];
    const pB = expanded.vertices[v0ArcSeg.end];
    expect(Math.hypot(pA.x, pA.y)).toBeCloseTo(20, 1);
    expect(Math.hypot(pB.x, pB.y)).toBeCloseTo(20, 1);

    const v1ArcSeg = expanded.segments[5];
    const qA = expanded.vertices[v1ArcSeg.start];
    const qB = expanded.vertices[v1ArcSeg.end];
    expect(qA.x).toBeCloseTo(50, 1);
    expect(qB.y).toBeCloseTo(50, 1);

    const acute: VectorNetwork = {
      vertices: [
        { x: 0, y: 100 },
        { x: 50, y: 0, cornerRadius: 10 },
        { x: 100, y: 100 }
      ],
      segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }]
    };
    const expAcute = applyVertexCornerRadii(acute);
    expect(expAcute.segments).toHaveLength(3);

    const obtuse: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 10, cornerRadius: 12 },
        { x: 100, y: 0 }
      ],
      segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }]
    };
    const expObtuse = applyVertexCornerRadii(obtuse);
    expect(expObtuse.segments).toHaveLength(3);
  });

  it("groups custom vertex strokeCap and strokeJoin into strokePaths without losing double arrows or polylines", () => {
    const mixedArrow: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, strokeCap: "round" },
        { x: 100, y: 0, strokeCap: "arrow-triangle" }
      ],
      segments: [{ start: 0, end: 1 }]
    };
    const compiledMixed = compileVectorNetwork(mixedArrow);
    expect(compiledMixed.hasCustomVertexCaps).toBe(true);
    expect(compiledMixed.strokePaths).toHaveLength(1);
    expect(compiledMixed.strokePaths[0].capStart).toBe("round");
    expect(compiledMixed.strokePaths[0].cap).toBe("arrow-triangle");

    const doubleArrow: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, strokeCap: "arrow-triangle" },
        { x: 100, y: 0, strokeCap: "arrow-triangle" }
      ],
      segments: [{ start: 0, end: 1 }]
    };
    const compiledDouble = compileVectorNetwork(doubleArrow);
    expect(compiledDouble.strokePaths).toHaveLength(1);
    expect(compiledDouble.strokePaths[0].capStart).toBe("arrow-triangle");
    expect(compiledDouble.strokePaths[0].cap).toBe("arrow-triangle");

    const diffLineCaps: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, strokeCap: "round" },
        { x: 100, y: 0, strokeCap: "square" }
      ],
      segments: [{ start: 0, end: 1 }]
    };
    const compiledDiff = compileVectorNetwork(diffLineCaps);
    expect(compiledDiff.strokePaths).toHaveLength(2);
    expect(compiledDiff.strokePaths.map((p) => p.cap).sort()).toEqual(["round", "square"]);

    const polylineWithEndCap: VectorNetwork = {
      vertices: [
        { x: 0, y: 0, strokeCap: "arrow-lines" },
        { x: 50, y: 0 },
        { x: 100, y: 50 },
        { x: 150, y: 50 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 }
      ]
    };
    const compiledPoly = compileVectorNetwork(polylineWithEndCap);
    const plain = compiledPoly.strokePaths.find((p) => !p.cap && !p.capStart);
    expect(plain?.d).toBe("M 50 0 L 100 50 L 150 50");
  });
});
