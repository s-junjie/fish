import { describe, expect, it } from "vitest";
import type {
  BooleanElement,
  DesignDocument,
  FrameElement,
  RectElement,
  TextElement
} from "../src/core/dsl/types";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import { colorFilterToCss } from "../src/core/engine/canvas2d-effects";
import { collectSpecialSvgNodeIds } from "../src/ui/canvas/CanvasChromeAndSpecialOverlay";

function makeDoc(children: DesignDocument["pages"][0]["children"]): DesignDocument {
  const canvas = {
    width: 1200,
    height: 1200,
    background: { type: "solid" as const, color: "#f5f5f5" },
    unit: "px" as const
  };
  return {
    id: "doc_c2d",
    version: "0.1",
    name: "Canvas 2D Parity",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children }],
    activePageId: "p1"
  };
}

describe("Canvas 2D rendering parity", () => {
  it("compiles boolean elements into non-empty SVG path data in RenderScene", () => {
    const a: RectElement = { id: "r1", type: "rect", x: 0, y: 0, width: 100, height: 100 };
    const b: RectElement = { id: "r2", type: "rect", x: 50, y: 50, width: 100, height: 100 };
    const boolEl: BooleanElement = {
      id: "bool_1",
      type: "boolean",
      booleanOp: "union",
      x: 10,
      y: 20,
      width: 150,
      height: 150,
      fills: [{ type: "solid", color: "#3b82f6" }],
      children: [a, b]
    };
    const doc = makeDoc([boolEl]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const node = scene.byId.get("bool_1");
    expect(node).toBeDefined();
    expect(node!.shapePathD.length).toBeGreaterThan(10);
    expect(node!.fillRule).toBe("evenodd");
  });

  it("preserves maskInvert and maskMode on MaskBinding in RenderScene", () => {
    const mask: RectElement = {
      id: "m1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      isMask: true,
      maskInvert: true,
      maskMode: "luminance"
    };
    const target: RectElement = {
      id: "t1",
      type: "rect",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      fills: [{ type: "solid", color: "#ef4444" }]
    };
    const doc = makeDoc([mask, target]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const tNode = scene.byId.get("t1");
    expect(tNode?.mask?.invert).toBe(true);
    expect(tNode?.mask?.mode).toBe("luminance");
  });

  it("converts ColorFilter adjustments to CSS filter strings", () => {
    expect(colorFilterToCss(undefined)).toBe("");
    expect(colorFilterToCss({ brightness: 1, contrast: 1, saturation: 1 })).toBe("");
    const css = colorFilterToCss({
      exposure: 1,
      contrast: 1.2,
      saturation: 0.8,
      grayscale: 0.5,
      hueRotate: 45,
      invert: 0.25
    });
    expect(css).toContain("brightness(2.000)");
    expect(css).toContain("contrast(1.200)");
    expect(css).toContain("saturate(0.800)");
    expect(css).toContain("grayscale(0.500)");
    expect(css).toContain("invert(0.250)");
    expect(css).toContain("hue-rotate(45.0deg)");
  });

  it("routes onPath text, 3D tilt, liquid-glass, and tear elements to the SVG special overlay", () => {
    const normal: RectElement = { id: "norm", type: "rect", x: 0, y: 0, width: 100, height: 100 };
    const onPathText: TextElement = {
      id: "tp1",
      type: "text",
      x: 0,
      y: 0,
      width: 200,
      height: 40,
      content: "Curved",
      style: { fontFamily: "Inter", fontSize: 16 },
      onPath: { pathId: "norm", startOffset: 10 }
    };
    const tilted: RectElement = {
      id: "tilt1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotateX: 25,
      perspective: 600
    };
    const glass: FrameElement = {
      id: "glass1",
      type: "frame",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      effects: [{ type: "liquid-glass", frost: 8, refraction: 0.4, depth: 12, dispersion: 0.2, lightAngle: 45, lightIntensity: 0.6, splay: 0.3 }],
      children: [{ id: "glass_child", type: "rect", x: 10, y: 10, width: 20, height: 20 }]
    };
    const torn: RectElement = {
      id: "tear1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      effects: [{ type: "tear", profile: "zigzag", scale: 12, seed: 1 }]
    };

    const ids = collectSpecialSvgNodeIds([normal, onPathText, tilted, glass, torn]);
    expect(ids).not.toBeNull();
    expect(ids!.has("norm")).toBe(false);
    expect(ids!.has("tp1")).toBe(true);
    expect(ids!.has("tilt1")).toBe(true);
    expect(ids!.has("glass1")).toBe(true);
    expect(ids!.has("glass_child")).toBe(true);
    expect(ids!.has("tear1")).toBe(true);
  });
});
