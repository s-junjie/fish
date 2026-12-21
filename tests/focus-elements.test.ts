import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignElement, FrameElement } from "../src/core/dsl/types";
import { elementsWorldBounds } from "../src/ui/hooks/focus-elements";

describe("elementsWorldBounds", () => {
  it("resolves nested children to world coordinates instead of local coordinates", () => {
    const doc = createEmptyDocument();
    const childA: DesignElement = {
      id: "child_a",
      type: "rect",
      name: "A",
      x: 16,
      y: 20,
      width: 100,
      height: 40
    };
    const childB: DesignElement = {
      id: "child_b",
      type: "rect",
      name: "B",
      x: 136,
      y: 80,
      width: 80,
      height: 50
    };
    const hiddenChild: DesignElement = {
      id: "child_hidden",
      type: "rect",
      name: "Hidden",
      x: 900,
      y: 900,
      width: 100,
      height: 100,
      visible: false
    };
    const artboard = {
      id: "board",
      type: "frame",
      name: "Board",
      x: 1200,
      y: 400,
      width: 390,
      height: 844,
      children: [childA, childB, hiddenChild]
    } as unknown as FrameElement;
    doc.pages[0].children = [artboard];

    expect(elementsWorldBounds(doc, [childA])).toEqual({
      x: 1216,
      y: 420,
      width: 100,
      height: 40
    });
    expect(elementsWorldBounds(doc, [childA, childB, hiddenChild])).toEqual({
      x: 1216,
      y: 420,
      width: 200,
      height: 110
    });
    expect(elementsWorldBounds(doc, [hiddenChild])).toBeNull();
  });
});
