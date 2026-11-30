import { describe, expect, it } from "vitest";
import { RectElement } from "../src/core/dsl/types";
import {
  formatOffsetReadout,
  formatScaleReadout,
  hasVisualOffset,
  hasVisualScale,
  resetVisualOffset,
  resetVisualScale
} from "../src/ui/inspector/transform-defaults";

const base: RectElement = {
  id: "card",
  type: "rect",
  x: 100,
  y: 200,
  width: 439,
  height: 620,
  rotateY: 12
};

describe("transform hint helpers", () => {
  it("detects non-default offset and scale across absent, default, single-axis and dual-axis values", () => {
    expect(hasVisualOffset(base)).toBe(false);
    expect(hasVisualOffset({ ...base, offsetX: 0, offsetY: 0 })).toBe(false);
    expect(hasVisualOffset({ ...base, offsetX: 12 })).toBe(true);
    expect(hasVisualOffset({ ...base, offsetY: -4 })).toBe(true);
    expect(hasVisualOffset({ ...base, offsetX: 12, offsetY: -4 })).toBe(true);

    expect(hasVisualScale(base)).toBe(false);
    expect(hasVisualScale({ ...base, scaleX: 1, scaleY: 1 })).toBe(false);
    expect(hasVisualScale({ ...base, scaleX: 1.3 })).toBe(true);
    expect(hasVisualScale({ ...base, scaleY: 0.8 })).toBe(true);
    expect(hasVisualScale({ ...base, scaleX: 1.3, scaleY: 1.3 })).toBe(true);
  });

  it("resets offset and scale without altering box dimensions, position, or other transforms", () => {
    expect(resetVisualOffset(base)).toBe(base);
    expect(resetVisualScale(base)).toBe(base);

    const offsetEl = { ...base, offsetX: 12, offsetY: -4, scaleX: 1.3, scaleY: 1.3 };
    const clearedOffset = resetVisualOffset(offsetEl);
    expect(clearedOffset.offsetX).toBeUndefined();
    expect(clearedOffset.offsetY).toBeUndefined();
    expect("offsetX" in clearedOffset).toBe(false);
    expect("offsetY" in clearedOffset).toBe(false);
    expect(clearedOffset.x).toBe(100);
    expect(clearedOffset.y).toBe(200);
    expect(clearedOffset.scaleX).toBe(1.3);
    expect(clearedOffset.rotateY).toBe(12);

    const clearedScale = resetVisualScale(offsetEl);
    expect(clearedScale.scaleX).toBeUndefined();
    expect(clearedScale.scaleY).toBeUndefined();
    expect("scaleX" in clearedScale).toBe(false);
    expect("scaleY" in clearedScale).toBe(false);
    expect(clearedScale.width).toBe(439);
    expect(clearedScale.height).toBe(620);
    expect(clearedScale.offsetX).toBe(12);
    expect(clearedScale.rotateY).toBe(12);
  });

  it("formats offset readouts for signs, zero, -0, decimals, and mixed", () => {
    expect(
      formatOffsetReadout({ value: 12, mixed: false }, { value: -4, mixed: false })
    ).toBe("+12, -4");
    expect(
      formatOffsetReadout({ value: 0, mixed: false }, { value: 5, mixed: false })
    ).toBe("0, +5");
    expect(
      formatOffsetReadout({ value: -0.001, mixed: false }, { value: 1.256, mixed: false })
    ).toBe("0, +1.26");
    expect(
      formatOffsetReadout({ value: 12, mixed: true }, { value: 0, mixed: false })
    ).toBe("Mixed");
  });

  it("formats scale readouts for uniform, non-uniform, zero, 3-decimal rounding, and mixed", () => {
    expect(
      formatScaleReadout({ value: 1.3, mixed: false }, { value: 1.3, mixed: false })
    ).toBe("×1.3");
    expect(
      formatScaleReadout({ value: 1.3, mixed: false }, { value: 1, mixed: false })
    ).toBe("×1.3, ×1");
    expect(
      formatScaleReadout({ value: 0, mixed: false }, { value: 0, mixed: false })
    ).toBe("×0");
    expect(
      formatScaleReadout({ value: 1.2345, mixed: false }, { value: 1.2345, mixed: false })
    ).toBe("×1.235");
    expect(
      formatScaleReadout({ value: 1.3, mixed: false }, { value: 1, mixed: true })
    ).toBe("Mixed");
  });
});
