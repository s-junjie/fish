import { describe, expect, it } from "vitest";
import type { DesignElement } from "../src/core/dsl/types";
import { transformDiffersFromDefault } from "../src/ui/inspector/transform-defaults";

function rect(extra: Partial<DesignElement> = {}): DesignElement {
  return { id: "r", type: "rect", x: 0, y: 0, width: 10, height: 10, ...extra } as DesignElement;
}

describe("transformDiffersFromDefault", () => {
  it("is false when none of the advanced fields is stored", () => {
    expect(transformDiffersFromDefault(rect())).toBe(false);
  });

  it("is false when every advanced field holds its default", () => {
    expect(
      transformDiffersFromDefault(
        rect({ rotateX: 0, rotateY: 0, perspective: 800, skewX: 0, skewY: 0, offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 })
      )
    ).toBe(false);
  });

  it("is true for any non-default advanced field", () => {
    const overrides: Partial<DesignElement>[] = [
      { rotateX: 12 },
      { rotateY: -8 },
      { perspective: 600 },
      { skewX: 10 },
      { skewY: 4 },
      { offsetX: 3 },
      { offsetY: -2 },
      { scaleX: 1.5 },
      { scaleY: 0.5 }
    ];
    for (const extra of overrides) expect(transformDiffersFromDefault(rect(extra))).toBe(true);
  });
});
