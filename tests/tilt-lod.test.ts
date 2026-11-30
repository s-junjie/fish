import { describe, expect, it } from "vitest";
import { paintsTilt3d, tiltFlatTransform } from "../src/ui/canvas/tilt-lod";

describe("tilt-lod", () => {
  it("skips the 3D layer below its zoom floor", () => {
    expect(paintsTilt3d(1200, 1200, 0.05)).toBe(false);
    expect(paintsTilt3d(413, 584, 0.02)).toBe(false);
  });

  it("keeps a poster card that is a smear at overview in the main SVG", () => {
    expect(paintsTilt3d(400, 400, 0.08)).toBe(false);
    expect(paintsTilt3d(413, 584, 0.15)).toBe(false);
    expect(paintsTilt3d(2480, 3508, 0.2)).toBe(true);
  });

  it("paints 3D once the card is large enough to read", () => {
    expect(paintsTilt3d(413, 584, 0.25)).toBe(true);
    expect(paintsTilt3d(400, 400, 0.5)).toBe(true);
  });
});

describe("tiltFlatTransform", () => {
  const card = { x: 0, y: 0, width: 100, height: 100, rotateY: 75 };

  it("foreshortens by the cosine of the tilt, about the pivot", () => {
    const value = tiltFlatTransform(card, 50, 50);
    expect(value).toBeTruthy();
    const parts = /^matrix\(([^)]+)\)$/.exec(value!)![1].split(" ").map(Number);
    expect(parts[0]).toBeCloseTo(Math.cos((75 * Math.PI) / 180), 5);
    expect(parts[3]).toBeCloseTo(1, 5);
  });

  it("says nothing about a box with no tilt", () => {
    expect(tiltFlatTransform({ x: 0, y: 0, width: 10, height: 10 }, 5, 5)).toBeUndefined();
    expect(tiltFlatTransform({ ...card, rotateY: 0 }, 50, 50)).toBeUndefined();
  });

  it("carries the element's own rotation under the foreshortening", () => {
    const turned = tiltFlatTransform({ ...card, rotation: 30 }, 50, 50)!;
    const plain = tiltFlatTransform(card, 50, 50)!;
    expect(turned).not.toBe(plain);
    const parts = /^matrix\(([^)]+)\)$/.exec(turned)![1].split(" ").map(Number);
    expect(parts[1]).not.toBe(0);
  });
});
