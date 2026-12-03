import { describe, it, expect } from "vitest";
import type { ArrowElement, DesignDocument, DesignElement, FrameElement, LineElement } from "../src/core/dsl/types";
import { getActivePage } from "../src/core/dsl/document-ops";
import { computeShapeDraftBounds, getDefaultShapeBounds } from "../src/core/geometry/shape-creation";
import { commitCreatedShape } from "../src/ui/hooks/canvas-gestures/shape-creation";

function docWith(children: DesignElement[] = []): DesignDocument {
  const canvas = {
    width: 1200,
    height: 800,
    unit: "px" as const,
    background: { type: "solid" as const, color: "#1E1E1E" }
  };
  return {
    docId: "doc_1",
    id: "doc_1",
    version: "0.1",
    name: "Line Creation Test",
    createdAt: "",
    updatedAt: "",
    canvas,
    pages: [{ id: "page_1", name: "Page 1", canvas, children }],
    activePageId: "page_1"
  } as unknown as DesignDocument;
}

describe("commitCreatedShape line/arrow Figma alignment", () => {
  it("creates click-default line and arrow with height 0 and dy 0", () => {
    for (const tool of ["line", "arrow"] as const) {
      let committed: DesignDocument | null = null;
      const docRef = { current: docWith() };
      commitCreatedShape({
        finalGeom: getDefaultShapeBounds(tool, { x: 40, y: 80 }),
        dist: 0,
        docRef,
        commitSnapshot: (d) => { committed = d; },
        setSelectedIds: () => {},
        setActiveTool: () => {},
        startCanvasTextEdit: () => {}
      });
      const el = getActivePage(committed!).children[0] as LineElement | ArrowElement;
      expect(el.type).toBe(tool);
      expect(el.x).toBe(40);
      expect(el.y).toBe(80);
      expect(el.dx).toBe(160);
      expect(el.dy).toBe(0);
      expect(el.width).toBe(160);
      expect(el.height).toBe(0);
      expect(el.rotation).toBeUndefined();
    }
  });

  it("canonicalizes dragged diagonal line/arrow into length W, height 0, and rotation", () => {
    let committed: DesignDocument | null = null;
    const docRef = { current: docWith() };
    commitCreatedShape({
      finalGeom: computeShapeDraftBounds("arrow", { x: 100, y: 100 }, { x: 130, y: 140 }, {
        shiftKey: false,
        altKey: false
      }),
      dist: 50,
      docRef,
      commitSnapshot: (d) => { committed = d; },
      setSelectedIds: () => {},
      setActiveTool: () => {},
      startCanvasTextEdit: () => {}
    });
    const el = getActivePage(committed!).children[0] as ArrowElement;
    expect(el.type).toBe("arrow");
    expect(el.dx).toBe(50);
    expect(el.dy).toBe(0);
    expect(el.width).toBe(50);
    expect(el.height).toBe(0);
    expect(el.rotation).toBeCloseTo(53.13, 2);
  });

  it("parents a rotated dragged line into the frame at its true midpoint", () => {
    const frame: FrameElement = {
      id: "f1",
      type: "frame",
      name: "Box",
      x: 80,
      y: 180,
      width: 100,
      height: 100,
      children: []
    };
    let committed: DesignDocument | null = null;
    const docRef = { current: docWith([frame]) };
    // Line from (100, 100) to (100, 300): true midpoint is (100, 200) inside f1.
    commitCreatedShape({
      finalGeom: computeShapeDraftBounds("line", { x: 100, y: 100 }, { x: 100, y: 300 }, {
        shiftKey: false,
        altKey: false
      }),
      dist: 200,
      docRef,
      commitSnapshot: (d) => { committed = d; },
      setSelectedIds: () => {},
      setActiveTool: () => {},
      startCanvasTextEdit: () => {}
    });
    const page = getActivePage(committed!);
    expect(page.children.length).toBe(1);
    const parent = page.children[0] as FrameElement;
    expect(parent.children.length).toBe(1);
    const child = parent.children[0] as LineElement;
    expect(child.x).toBe(20);
    expect(child.y).toBe(-80);
    expect(child.dx).toBe(200);
    expect(child.dy).toBe(0);
    expect(child.height).toBe(0);
    expect(child.rotation).toBe(90);
  });
});
