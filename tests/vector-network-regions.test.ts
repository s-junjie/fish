import { describe, expect, it } from "vitest";
import type { VectorNetwork } from "../src/core/dsl/types";
import { extractPlanarFaces, toggleRegionAtPoint } from "../src/core/geometry/vector-network";

describe("vector-network planar face extraction & paint bucket", () => {
  it("extracts 4 minimal cells from a 2x2 grid (田字格) without outer unbounded face", () => {
    const grid2x2: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 100, y: 0 },
        { x: 0, y: 50 },
        { x: 50, y: 50 },
        { x: 100, y: 50 },
        { x: 0, y: 100 },
        { x: 50, y: 100 },
        { x: 100, y: 100 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 3, end: 4 },
        { start: 4, end: 5 },
        { start: 6, end: 7 },
        { start: 7, end: 8 },
        { start: 0, end: 3 },
        { start: 3, end: 6 },
        { start: 1, end: 4 },
        { start: 4, end: 7 },
        { start: 2, end: 5 },
        { start: 5, end: 8 }
      ]
    };

    const faces = extractPlanarFaces(grid2x2);
    expect(faces).toHaveLength(4);
    for (const face of faces) {
      expect(face.area).toBeCloseTo(2500, 0);
      expect(face.loops).toHaveLength(1);
    }

    let net = toggleRegionAtPoint(grid2x2, { x: 25, y: 25 });
    expect(net.regions).toHaveLength(1);
    net = toggleRegionAtPoint(net, { x: 75, y: 75 });
    expect(net.regions).toHaveLength(2);
    net = toggleRegionAtPoint(net, { x: 25, y: 25 });
    expect(net.regions).toHaveLength(1);
  });

  it("extracts concentric donut ring with hole (带孔环形) and inner island", () => {
    const donut: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
        { x: 25, y: 25 },
        { x: 75, y: 25 },
        { x: 75, y: 75 },
        { x: 25, y: 75 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 },
        { start: 4, end: 5 },
        { start: 5, end: 6 },
        { start: 6, end: 7 },
        { start: 7, end: 4 }
      ]
    };

    const faces = extractPlanarFaces(donut);
    expect(faces).toHaveLength(2);
    const inner = faces.find((f) => f.loops.length === 1)!;
    const ring = faces.find((f) => f.loops.length === 2)!;
    expect(inner.area).toBeCloseTo(2500, 0);
    expect(ring.windingRule).toBe("evenodd");
    expect(ring.area).toBeCloseTo(7500, 0);

    let net = toggleRegionAtPoint(donut, { x: 10, y: 10 });
    expect(net.regions).toHaveLength(1);
    expect(net.regions![0].windingRule).toBe("evenodd");
    expect(net.regions![0].loops).toHaveLength(2);

    net = toggleRegionAtPoint(net, { x: 50, y: 50 });
    expect(net.regions).toHaveLength(2);
    net = toggleRegionAtPoint(net, { x: 10, y: 10 });
    expect(net.regions).toHaveLength(1);
  });

  it("extracts minimal faces for intersecting curves (交叉曲线 / Venn & co-tangent)", () => {
    const venn: VectorNetwork = {
      vertices: [
        { x: 50, y: 10 },
        { x: 50, y: 90 }
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: -60, y: 0 }, tangentEnd: { x: -60, y: 0 } },
        { start: 0, end: 1, tangentStart: { x: 25, y: 0 }, tangentEnd: { x: 25, y: 0 } },
        { start: 0, end: 1, tangentStart: { x: -25, y: 0 }, tangentEnd: { x: -25, y: 0 } },
        { start: 0, end: 1, tangentStart: { x: 60, y: 0 }, tangentEnd: { x: 60, y: 0 } }
      ]
    };

    const faces = extractPlanarFaces(venn);
    expect(faces).toHaveLength(3);
    const totalArea = faces.reduce((sum, f) => sum + f.area, 0);
    expect(totalArea).toBeGreaterThan(2000);

    const cotangent: VectorNetwork = {
      vertices: [
        { x: 0, y: 50 },
        { x: 100, y: 50 }
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 40, y: 0 }, tangentEnd: { x: -40, y: -40 } },
        { start: 0, end: 1 },
        { start: 0, end: 1, tangentStart: { x: 40, y: 0 }, tangentEnd: { x: -40, y: 40 } }
      ]
    };
    const coFaces = extractPlanarFaces(cotangent);
    expect(coFaces).toHaveLength(2);
  });

  it("punches an inner hole out of an already-filled outer region in a single click", () => {
    const filledOuterWithInnerLoop: VectorNetwork = {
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

    const punched = toggleRegionAtPoint(filledOuterWithInnerLoop, { x: 50, y: 50 });
    expect(punched.regions).toHaveLength(1);
    expect(punched.regions![0].windingRule).toBe("evenodd");
    expect(punched.regions![0].loops).toHaveLength(2);

    const refilledCenter = toggleRegionAtPoint(punched, { x: 50, y: 50 });
    expect(refilledCenter.regions).toHaveLength(2);
  });
});
