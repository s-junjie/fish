import { describe, it, expect } from "vitest";
import type { DesignDocument, FrameElement, RectElement, TextElement } from "../src/core/dsl/types";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import {
  canExportDocumentWithCanvas2D,
  sceneRequiresSvgExportFallback,
  selectExportIndices
} from "../src/core/engine/canvas2d-export";

function makeDoc(children: DesignDocument["pages"][number]["children"]): DesignDocument {
  return {
    version: "1.0.0",
    metadata: { title: "Test" },
    pages: [{ id: "page_1", name: "Page 1", children }],
    activePageId: "page_1",
    canvas: { width: 400, height: 300, unit: "px", background: { type: "solid", color: "#FFFFFF" } }
  } as unknown as DesignDocument;
}

describe("canvas2d-export", () => {
  it("selects all nodes when allowedElementIds is omitted", () => {
    const frame: FrameElement = {
      id: "frame_1",
      type: "frame",
      name: "Card",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      children: [
        {
          id: "rect_1",
          type: "rect",
          name: "Bg",
          x: 10,
          y: 10,
          width: 80,
          height: 40,
          fills: [{ type: "solid", color: "#FF0000" }]
        } as RectElement
      ]
    };
    const doc = makeDoc([frame]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(selectExportIndices(scene)).toEqual([0, 1]);
    expect(sceneRequiresSvgExportFallback(scene, [0, 1])).toBe(false);
  });

  it("includes subtree descendants when filtering by allowedElementIds", () => {
    const frameA: FrameElement = {
      id: "frame_a",
      type: "frame",
      name: "A",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [
        { id: "child_a", type: "rect", x: 0, y: 0, width: 50, height: 50 } as RectElement
      ]
    };
    const frameB: FrameElement = {
      id: "frame_b",
      type: "frame",
      name: "B",
      x: 150,
      y: 0,
      width: 100,
      height: 100,
      children: []
    };
    const doc = makeDoc([frameA, frameB]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const indices = selectExportIndices(scene, new Set(["frame_a"]));
    expect(indices.map((i) => scene.nodes[i].id)).toEqual(["frame_a", "child_a"]);
  });

  it("handles liquid-glass, 3D tilt, and text-on-path natively in Canvas2D", () => {
    const rect: RectElement = {
      id: "glass_1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      effects: [{ type: "liquid-glass", blur: 10, enabled: true }] as any
    };
    const tilted: RectElement = {
      id: "tilt_1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotateX: 25
    };
    const onPathText: TextElement = {
      id: "path_text_1",
      type: "text",
      x: 0,
      y: 0,
      width: 100,
      height: 20,
      content: "Hello",
      onPath: { pathId: "p1", startOffset: 0 }
    } as TextElement;

    for (const el of [rect, tilted, onPathText]) {
      const doc = makeDoc([el]);
      const scene = compileRenderScene(doc, doc.pages[0].children);
      expect(sceneRequiresSvgExportFallback(scene, selectExportIndices(scene))).toBe(false);
    }
  });

  it("ignores special elements outside allowedElementIds", () => {
    const normal: RectElement = {
      id: "rect_ok",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100
    };
    const tilted: RectElement = {
      id: "tilt_other",
      type: "rect",
      x: 150,
      y: 0,
      width: 100,
      height: 100,
      rotateY: 30
    };
    const doc = makeDoc([normal, tilted]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(sceneRequiresSvgExportFallback(scene, selectExportIndices(scene, new Set(["rect_ok"])))).toBe(false);
    expect(canExportDocumentWithCanvas2D(doc, { allowedElementIds: new Set(["rect_ok"]) })).toBe(
      typeof document !== "undefined"
    );
  });
});
