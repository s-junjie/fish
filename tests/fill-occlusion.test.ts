import { describe, expect, it } from "vitest";
import {
  isContainerFillOccluded,
  isOpaquePaint,
  isSiblingOccluded,
  topmostOpaqueFillIndex
} from "../src/ui/canvas/fill-occlusion";
import type { FrameElement, Paint, RectElement } from "../src/core/dsl/types";

const resolveJpeg = (id: string) =>
  id === "jpg_1" ? "data:image/jpeg;base64,/9j/4AAQ" : id === "png_1" ? "data:image/png;base64,iVBOR" : undefined;

describe("fill occlusion", () => {
  it("treats opaque solid fills and opaque cover/fill images as occluding", () => {
    expect(isOpaquePaint({ type: "solid", color: "#141210" }, resolveJpeg)).toBe(true);
    expect(isOpaquePaint({ type: "solid", color: "#14121080" }, resolveJpeg)).toBe(false);
    expect(isOpaquePaint({ type: "solid", color: "#141210", opacity: 0.5 }, resolveJpeg)).toBe(false);
    expect(isOpaquePaint({ type: "solid", color: "#141210", blendMode: "multiply" }, resolveJpeg)).toBe(false);
    expect(isOpaquePaint({ type: "image", assetId: "jpg_1", fit: "cover" }, resolveJpeg)).toBe(true);
    expect(isOpaquePaint({ type: "image", assetId: "jpg_1", fit: "contain" }, resolveJpeg)).toBe(false);
    expect(isOpaquePaint({ type: "image", assetId: "png_1", fit: "cover" }, resolveJpeg)).toBe(false);
  });

  it("finds topmost opaque fill index to drop occluded underlays", () => {
    const fills: Paint[] = [
      { type: "solid", color: "#2E2620" },
      { type: "image", assetId: "jpg_1", fit: "cover" }
    ];
    expect(topmostOpaqueFillIndex(fills, resolveJpeg)).toBe(1);

    const pngFills: Paint[] = [
      { type: "solid", color: "#2E2620" },
      { type: "image", assetId: "png_1", fit: "cover" }
    ];
    expect(topmostOpaqueFillIndex(pngFills, resolveJpeg)).toBe(0);
  });

  it("detects when a clipped container fill is covered by a full-bleed child", () => {
    const child: RectElement = {
      id: "b_img",
      type: "rect",
      name: "Photo",
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      fills: [
        { type: "solid", color: "#2E2620" },
        { type: "image", assetId: "jpg_1", fit: "cover" }
      ]
    };
    expect(isContainerFillOccluded(390, 844, [child], 0, 0, resolveJpeg)).toBe(true);
    expect(isContainerFillOccluded(390, 844, [{ ...child, width: 389 }], 0, 0, resolveJpeg)).toBe(false);
    expect(isContainerFillOccluded(390, 844, [{ ...child, borderRadius: 12 }], 0, 0, resolveJpeg)).toBe(false);
    expect(isContainerFillOccluded(390, 844, [{ ...child, offsetX: -20 }], 0, 0, resolveJpeg)).toBe(false);
    expect(
      isContainerFillOccluded(
        390,
        844,
        [{ ...child, effects: [{ type: "tear", profile: "torn", side: "right", scale: 150, roughness: 0.6, fiber: 0.3, seed: 1, at: [0.8, 0.7], enabled: true }] }],
        0,
        0,
        resolveJpeg
      )
    ).toBe(false);
  });

  it("detects when a rect is completely covered by a later opaque sibling", () => {
    const back: RectElement = {
      id: "back",
      type: "rect",
      name: "Back",
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      fills: [{ type: "solid", color: "#141210" }]
    };
    const front: RectElement = {
      id: "front",
      type: "rect",
      name: "Front",
      x: 0,
      y: 0,
      width: 390,
      height: 844,
      fills: [{ type: "image", assetId: "jpg_1", fit: "cover" }]
    };
    expect(isSiblingOccluded(back, [front], resolveJpeg)).toBe(true);
    expect(isSiblingOccluded({ ...back, effects: [{ type: "drop-shadow", color: "#000", offset: { x: 0, y: 4 }, blur: 8 }] }, [front], resolveJpeg)).toBe(false);
  });
});
