import { describe, it, expect } from "vitest";
import { flattenLayout } from "../src/core/dsl/layout-flat";
import { DesignElement, FrameElement, RectElement } from "../src/core/dsl/types";
import { detectSmartSelection } from "../src/core/geometry/smart-selection";
import { reorderInAutoLayout } from "../src/core/interactions/alignment";
import { applyAutoLayout } from "../src/core/compile";
import { applyAutoLayoutReorder, landingPlan, reorderChildrenList } from "../src/ui/hooks/smart-drag-plan";

const rect = (id: string, width = 50, height = 40): RectElement => ({
  id,
  type: "rect",
  x: 0,
  y: 0,
  width,
  height
});

function stack(direction: "row" | "column", children: DesignElement[]): FrameElement {
  return applyAutoLayout({
    id: "f1",
    type: "frame",
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    ...flattenLayout({ mode: "flex", direction, gap: 10, padding: [10, 10, 10, 10] }),
    children
  }) as FrameElement;
}

describe("applyAutoLayoutReorder", () => {
  it("reorders frame children and relayouts positions so arrow reorder continues from the new order", () => {
    const frame = stack("row", [rect("a", 40), rect("b", 60), rect("c", 80)]);
    const info = detectSmartSelection([frame]);
    expect(info?.parentFrame?.id).toBe("f1");

    const origins = new Map((frame.children ?? []).map((c) => [c.id, { x: c.x, y: c.y }]));
    const source = frame.children![0];
    const target = frame.children![2];
    const preview = landingPlan(info!, info!.sortedElements, origins, source, 2, { x: target.x, y: target.y });
    expect(preview).not.toBeNull();

    const settled = applyAutoLayoutReorder([frame], "f1", "a", 2);
    expect(settled).not.toBeNull();
    const settledFrame = settled![0] as FrameElement;
    expect(settledFrame.children?.map((c) => c.id)).toEqual(["b", "c", "a"]);

    for (const child of settledFrame.children ?? []) {
      expect({ x: child.x, y: child.y }).toEqual(preview!.get(child.id));
    }

    const arrowLeft = reorderInAutoLayout(settled!, new Set(["a"]), "left");
    expect(arrowLeft?.moved).toBe(true);
    const afterArrow = arrowLeft!.elements[0] as FrameElement;
    expect(afterArrow.children?.map((c) => c.id)).toEqual(["b", "a", "c"]);
  });

  it("works for column auto-layout frames", () => {
    const frame = stack("column", [rect("a", 50, 30), rect("b", 50, 50), rect("c", 50, 40)]);
    const settled = applyAutoLayoutReorder([frame], "f1", "c", 0);
    expect(settled).not.toBeNull();
    const settledFrame = settled![0] as FrameElement;
    expect(settledFrame.children?.map((c) => c.id)).toEqual(["c", "a", "b"]);
    expect(settledFrame.children![0].y).toBe(10);
    expect(settledFrame.children![1].y).toBe(60);
    expect(settledFrame.children![2].y).toBe(100);
  });

  it("returns null for no-op or invalid inputs", () => {
    const frame = stack("row", [rect("a"), rect("b")]);
    expect(applyAutoLayoutReorder([frame], "f1", "a", 0)).toBeNull();
    expect(applyAutoLayoutReorder([frame], "missing", "a", 1)).toBeNull();
    expect(applyAutoLayoutReorder([frame], "f1", "missing", 1)).toBeNull();
    expect(reorderChildrenList(frame.children ?? [], "a", -1)).toBeNull();
    expect(reorderChildrenList(frame.children ?? [], "a", 2)).toBeNull();
  });
});
