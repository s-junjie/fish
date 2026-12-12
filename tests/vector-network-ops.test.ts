import { describe, expect, it } from "vitest";
import type { VectorNetwork, VectorSegment } from "../src/core/dsl/types";
import {
  addSegment,
  addVertex,
  bendSegment,
  deleteSegments,
  deleteVertices,
  evaluateNetworkSegment,
  healDeleteVertex,
  joinVertices,
  moveVertices,
  nearestOnNetwork,
  normalizeNetworkOrigin,
  scaleVectorNetwork,
  setSegmentTangent,
  setVertexMirror,
  splitSegmentAt,
  toggleVertexSmooth
} from "../src/core/geometry/vector-network";

function assertLoopsClosed(net: VectorNetwork): void {
  for (const r of net.regions ?? []) {
    for (const loop of r.loops) {
      expect(loop.length).toBeGreaterThanOrEqual(2);
      const s0: VectorSegment = net.segments[loop[0]];
      const s1: VectorSegment = net.segments[loop[1]];
      expect(s0).toBeDefined();
      expect(s1).toBeDefined();
      const startFwd = s1.start === s0.end || s1.end === s0.end;
      const startV = startFwd ? s0.start : s0.end;
      let curr = startV;
      for (const sIdx of loop) {
        const seg = net.segments[sIdx];
        expect(seg).toBeDefined();
        if (seg.start === curr) curr = seg.end;
        else if (seg.end === curr) curr = seg.start;
        else throw new Error(`Broken loop at seg ${sIdx}`);
      }
      expect(curr).toBe(startV);
    }
  }
}

const makeSquare = (): VectorNetwork => ({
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
    { start: 3, end: 0 }
  ],
  regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
});

describe("vector-network ops", () => {
  it("adds vertices/segments, prevents duplicates/self-loops, and detects closed loops", () => {
    let net: VectorNetwork = { vertices: [], segments: [] };
    const v0 = addVertex(net, { x: 0, y: 0 });
    net = v0.network;
    const v1 = addVertex(net, { x: 100, y: 0 });
    net = v1.network;
    const v2 = addVertex(net, { x: 50, y: 100 });
    net = v2.network;

    expect(addSegment(net, 0, 0).segmentIndex).toBe(-1);
    const s0 = addSegment(net, 0, 1);
    net = s0.network;
    expect(s0.closedLoop).toBeUndefined();
    const dup = addSegment(net, 1, 0);
    expect(dup.segmentIndex).toBe(s0.segmentIndex);

    net = addSegment(net, 1, 2).network;
    const s2 = addSegment(net, 2, 0);
    expect(s2.closedLoop).toEqual([0, 1, 2]);
  });

  it("moves vertices while keeping relative tangents intact and updates mirrored handles", () => {
    const net: VectorNetwork = {
      vertices: [
        { x: 0, y: 50 },
        { x: 50, y: 50, mirror: "all" },
        { x: 100, y: 50 }
      ],
      segments: [
        { start: 0, end: 1, tangentEnd: { x: -20, y: 0 } },
        { start: 1, end: 2, tangentStart: { x: 20, y: 0 } }
      ]
    };
    const moved = moveVertices(net, [1], 10, -5);
    expect(moved.vertices[1].x).toBe(60);
    expect(moved.vertices[1].y).toBe(45);
    expect(moved.segments[0].tangentEnd).toEqual({ x: -20, y: 0 });

    const rotated = setSegmentTangent(moved, 1, "start", { x: 0, y: 30 }, false);
    expect(rotated.segments[0].tangentEnd).toEqual({ x: 0, y: -30 });

    const angleMode = setVertexMirror(rotated, 1, "angle");
    const angled = setSegmentTangent(angleMode, 1, "start", { x: 40, y: 0 }, false);
    expect(angled.segments[0].tangentEnd).toEqual({ x: -30, y: 0 });

    const broken = setSegmentTangent(angled, 1, "start", { x: 0, y: -15 }, true);
    expect(broken.vertices[1].mirror).toBe("none");
    expect(broken.segments[0].tangentEnd).toEqual({ x: -30, y: 0 });
  });

  it("splitSegmentAt preserves region loops topology in both directions", () => {
    const sq = makeSquare();
    const s1 = splitSegmentAt(sq, 1, 0.5);
    expect(s1.network.vertices).toHaveLength(5);
    expect(s1.network.segments).toHaveLength(5);
    assertLoopsClosed(s1.network);
    expect(s1.network.regions![0].loops[0]).toHaveLength(5);

    const lens: VectorNetwork = {
      vertices: [{ x: 0, y: 50 }, { x: 100, y: 50 }],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 0, y: -50 }, tangentEnd: { x: 0, y: -50 } },
        { start: 0, end: 1, tangentStart: { x: 0, y: 50 }, tangentEnd: { x: 0, y: 50 } }
      ],
      regions: [{ windingRule: "nonzero", loops: [[0, 1]] }]
    };
    const splitLens = splitSegmentAt(lens, 1, 0.5);
    assertLoopsClosed(splitLens.network);
    expect(splitLens.network.regions![0].loops[0]).toEqual([0, 2, 1]);
  });

  it("healDeleteVertex merges degree-2 vertex and preserves region loops", () => {
    const circle: VectorNetwork = {
      vertices: [
        { x: 50, y: 0, mirror: "all" },
        { x: 100, y: 50, mirror: "all" },
        { x: 50, y: 100, mirror: "all" },
        { x: 0, y: 50, mirror: "all" }
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 27.6, y: 0 }, tangentEnd: { x: 0, y: -27.6 } },
        { start: 1, end: 2, tangentStart: { x: 0, y: 27.6 }, tangentEnd: { x: 27.6, y: 0 } },
        { start: 2, end: 3, tangentStart: { x: -27.6, y: 0 }, tangentEnd: { x: 0, y: 27.6 } },
        { start: 3, end: 0, tangentStart: { x: 0, y: -27.6 }, tangentEnd: { x: -27.6, y: 0 } }
      ],
      regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
    };
    const healed = healDeleteVertex(circle, 1);
    expect(healed.vertices).toHaveLength(3);
    expect(healed.segments).toHaveLength(3);
    assertLoopsClosed(healed);
    expect(healed.segments[0].tangentStart).toBeDefined();
  });

  it("deleteSegments keeps vertices when requested, deleteVertices cleans loops, joinVertices merges or links", () => {
    const sq = makeSquare();
    const cut = deleteSegments(sq, [1]);
    expect(cut.vertices).toHaveLength(4);
    expect(cut.segments).toHaveLength(3);
    expect(cut.regions).toBeUndefined();

    const joined = joinVertices(cut, [1, 2]);
    expect(joined.segments).toHaveLength(4);

    const closePts: VectorNetwork = {
      vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10.5, y: 0.5 }, { x: 20, y: 20 }],
      segments: [{ start: 0, end: 1 }, { start: 2, end: 3 }]
    };
    const merged = joinVertices(closePts, [1, 2], 2);
    expect(merged.vertices).toHaveLength(3);
    expect(merged.segments).toHaveLength(2);

    const delV = deleteVertices(sq, [0]);
    expect(delV.vertices).toHaveLength(3);
    expect(delV.segments).toHaveLength(2);
    expect(delV.regions).toBeUndefined();
  });

  it("bendSegment moves B(t) to target point within < 0.05px", () => {
    const line: VectorNetwork = {
      vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      segments: [{ start: 0, end: 1 }]
    };
    const target = { x: 35, y: 42 };
    const bent = bendSegment(line, 0, 0.35, target);
    const actual = evaluateNetworkSegment(bent, 0, 0.35)!;
    expect(Math.hypot(actual.x - target.x, actual.y - target.y)).toBeLessThan(0.05);
  });

  it("toggleVertexSmooth, scaleVectorNetwork, normalizeNetworkOrigin, nearestOnNetwork work accurately", () => {
    const tri: VectorNetwork = {
      vertices: [{ x: 20, y: 50 }, { x: 70, y: 10 }, { x: 120, y: 50 }],
      segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }]
    };
    const smoothed = toggleVertexSmooth(tri, 1);
    expect(smoothed.vertices[1].mirror).toBe("all");
    expect(smoothed.segments[0].tangentEnd).toBeDefined();
    expect(smoothed.segments[1].tangentStart).toBeDefined();

    const unSmoothed = toggleVertexSmooth(smoothed, 1);
    expect(unSmoothed.vertices[1].mirror).toBe("none");
    expect(unSmoothed.segments[0].tangentEnd).toBeUndefined();

    const scaled = scaleVectorNetwork(tri, 2, 0.5);
    expect(scaled.vertices[1]).toEqual({ x: 140, y: 5 });

    const norm = normalizeNetworkOrigin(tri);
    expect(norm.offsetX).toBe(20);
    expect(norm.offsetY).toBe(10);
    expect(norm.width).toBe(100);
    expect(norm.height).toBe(40);
    expect(norm.normalized.vertices[0]).toEqual({ x: 0, y: 40 });

    const hit = nearestOnNetwork(tri, { x: 45, y: 31 });
    expect(hit.segment?.segIdx).toBe(0);
    expect(hit.segment?.dist).toBeLessThan(2);
  });

  it("splitSegmentAt assigns angle mirroring on off-center cubic splits and all on symmetric splits", () => {
    const curve: VectorNetwork = {
      vertices: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 60 }, tangentEnd: { x: 0, y: 60 } }]
    };
    const offCenter = splitSegmentAt(curve, 0, 0.2);
    expect(offCenter.network.vertices[offCenter.vertexIndex].mirror).toBe("angle");

    const symmetric = splitSegmentAt(curve, 0, 0.5);
    expect(symmetric.network.vertices[symmetric.vertexIndex].mirror).toBe("all");
  });
});
