import { describe, expect, it } from "vitest";
import type { FrameElement, RectElement } from "../src/core/dsl/types";
import { layoutOf } from "../src/core/dsl/layout-flat";
import { switchFrameLayoutMode } from "../src/ui/inspector/layout-mode-switch";

const rect = (id: string, extra: Partial<RectElement> = {}): RectElement => ({
  id,
  type: "rect",
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  ...extra
});

const freeFrame = (children: RectElement[], extra: Partial<FrameElement> = {}): FrameElement => ({
  id: "stage",
  type: "frame",
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  children,
  ...extra
});

describe("switchFrameLayoutMode", () => {
  it("releases absolute positioning when enabling auto layout on a free frame with no in-flow children", () => {
    const frame = freeFrame([
      rect("a", { x: 10, y: 20, position: "absolute" }),
      rect("b", { x: 130, y: 20, position: "absolute" })
    ]);

    const next = switchFrameLayoutMode(frame, "horizontal");
    expect(layoutOf(next)?.mode).toBe("flex");
    expect(next.width).toBe(220);
    expect(next.height).toBe(50);
    expect(next.children.map((c) => c.position)).toEqual([undefined, undefined]);
    expect(next.children.map((c) => c.x)).toEqual([0, 120]);
  });

  it("releases absolute children when enabling grid mode on an all-absolute free frame", () => {
    const frame = freeFrame([
      rect("a", { x: 10, y: 20, position: "absolute" }),
      rect("b", { x: 130, y: 20, position: "absolute" })
    ]);

    const next = switchFrameLayoutMode(frame, "grid");
    expect(layoutOf(next)?.mode).toBe("grid");
    expect(next.width).toBeGreaterThan(0);
    expect(next.height).toBeGreaterThan(0);
    expect(next.children.map((c) => c.position)).toEqual([undefined, undefined]);
  });

  it("preserves absolute children when enabling auto layout on a free frame that already has in-flow children", () => {
    const frame = freeFrame([
      rect("flow", { x: 0, y: 0 }),
      rect("overlay", { x: 250, y: 10, width: 24, height: 24, position: "absolute" })
    ]);

    const next = switchFrameLayoutMode(frame, "vertical");
    expect(next.width).toBe(100);
    expect(next.height).toBe(50);
    expect(next.children[0].position).toBeUndefined();
    expect(next.children[1].position).toBe("absolute");
    expect(next.children[1].x).toBe(250);
  });

  it("does not collapse to 0x0 when all children are hidden", () => {
    const frame = freeFrame([
      rect("hidden", { visible: false }),
      rect("hiddenAbs", { visible: false, position: "absolute" })
    ]);

    const next = switchFrameLayoutMode(frame, "vertical");
    expect(next.width).toBe(400);
    expect(next.height).toBe(300);
    expect(next.sizing?.width).toBeUndefined();
    expect(next.sizing?.height).toBeUndefined();
    expect(next.children[1].position).toBe("absolute");
  });

  it("preserves absolute children when switching between active layout modes", () => {
    const frame = freeFrame(
      [rect("a", { position: "absolute" })],
      { display: "flex", "flex-direction": "row", gap: 8, padding: [0, 0, 0, 0] }
    );

    const col = switchFrameLayoutMode(frame, "vertical");
    expect(col.children[0].position).toBe("absolute");
    const grid = switchFrameLayoutMode(frame, "grid");
    expect(grid.children[0].position).toBe("absolute");
  });
});
