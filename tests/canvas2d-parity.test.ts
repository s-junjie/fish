import { describe, expect, it } from "vitest";
import type {
  BooleanElement,
  ComponentElement,
  ComponentSetElement,
  DesignDocument,
  FrameElement,
  InstanceElement,
  RectElement,
  TextElement
} from "../src/core/dsl/types";
import { compileRenderScene, diffSceneDirtyRects } from "../src/core/engine/scene-graph";
import { colorFilterToCss, paintDropShadows, paintInnerShadows, releaseEffectScratchSurfaces } from "../src/core/engine/canvas2d-effects";
import { paintNodeList, releaseGroupScratchSurfaces } from "../src/core/engine/canvas2d-group";
import { applyDeviceTransform } from "../src/core/engine/canvas2d-painter";
import { isEllipticalRadialGradient, paintDiamondGradient, createPatternStyle } from "../src/core/engine/canvas2d-patterns";
import { invalidateTextLayoutCache, paintTextNode } from "../src/core/engine/canvas2d-text";
import { BitmapCache } from "../src/core/engine/bitmap-cache";
import { hitTestScene } from "../src/core/engine/hit-test";
import { isIdentityBlendPaint, resolveSolidPaintBlend, shouldKnockOutDropShadow } from "../src/core/geometry/paint-blend";
import { resolveInstanceShapePath } from "../src/core/geometry/shape-path";
import {
  collectOverlayHiddenIds,
  collectPromotedOverlayIds,
  collectSpecialSvgNodeIds
} from "../src/ui/canvas/CanvasChromeAndSpecialOverlay";
import { collectMediaItems } from "../src/ui/canvas/EmbeddedMediaOverlay";
import { identityMatrix } from "../src/core/geometry/matrix";
import { buildReferenceRegistry } from "../src/ui/canvas/reference-registry";

function makeDoc(children: DesignDocument["pages"][0]["children"], extra?: Partial<DesignDocument>): DesignDocument {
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
    activePageId: "p1",
    ...extra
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

  it("inherits masks into container children and classifies luminance/alpha/zero-alpha masks", () => {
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
    const child: RectElement = {
      id: "child_1",
      type: "rect",
      x: 10,
      y: 10,
      width: 40,
      height: 40,
      fills: [{ type: "solid", color: "#22c55e" }]
    };
    const target: FrameElement = {
      id: "t1",
      type: "frame",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      fills: [{ type: "solid", color: "#ef4444" }],
      children: [child]
    };
    const zeroMask: RectElement = {
      id: "mz",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0,
      isMask: true
    };
    const hiddenByMask: RectElement = {
      id: "hz",
      type: "rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      fills: [{ type: "solid", color: "#000000" }]
    };
    const doc = makeDoc([mask, target, zeroMask, hiddenByMask]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const tNode = scene.byId.get("t1");
    const cNode = scene.byId.get("child_1");
    expect(tNode?.masks.length).toBe(1);
    expect(tNode?.masks[0].invert).toBe(true);
    expect(tNode?.masks[0].mode).toBe("luminance");
    expect(tNode?.masks[0].isSimpleClip).toBe(false);
    expect(cNode?.masks.length).toBe(1);
    expect(cNode?.masks[0].maskNodeIndex).toBe(tNode?.masks[0].maskNodeIndex);

    const hzNode = scene.byId.get("hz");
    expect(hzNode?.masks.some((m) => m.isZeroAlpha)).toBe(true);
  });

  it("sets needsGroupLayer on translucent or filtered containers and isolates child opacity", () => {
    const child: RectElement = {
      id: "c1",
      type: "rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      opacity: 0.8,
      fills: [{ type: "solid", color: "#ef4444" }]
    };
    const frame: FrameElement = {
      id: "f1",
      type: "frame",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      opacity: 0.5,
      children: [child]
    };
    const doc = makeDoc([frame]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const fNode = scene.byId.get("f1")!;
    const cNode = scene.byId.get("c1")!;
    expect(fNode.needsGroupLayer).toBe(true);
    expect(fNode.localOpacity).toBe(0.5);
    expect(cNode.effectiveOpacity).toBeCloseTo(0.8);
  });

  it("respects componentSet.collapsed, instance scroll, and missing master placeholder flag", () => {
    const v1: ComponentElement = { id: "v1", type: "component", x: 0, y: 0, width: 80, height: 40, children: [] };
    const v2: ComponentElement = { id: "v2", type: "component", x: 0, y: 60, width: 80, height: 40, children: [] };
    const set: ComponentSetElement = {
      id: "cs1",
      type: "componentSet",
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      collapsed: true,
      children: [v1, v2]
    };
    const missingInst: InstanceElement = {
      id: "inst_missing",
      type: "instance",
      componentId: "does_not_exist",
      x: 300,
      y: 0,
      width: 100,
      height: 50
    };
    const doc = makeDoc([set, missingInst]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(scene.byId.has("v1")).toBe(true);
    expect(scene.byId.has("v2")).toBe(false);
    expect(scene.byId.get("inst_missing")?.isMissingMaster).toBe(true);
  });

  it("detects dirty rects on style changes, theme changes, overflow changes, and backdrop-blur neighbors", () => {
    const r1: RectElement = {
      id: "r1",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fillStyleId: "st1",
      fills: []
    };
    const blur: RectElement = {
      id: "blur1",
      type: "rect",
      x: 110,
      y: 0,
      width: 100,
      height: 100,
      effects: [{ type: "backdrop-blur", blur: 20 }]
    };
    const doc1 = makeDoc([r1, blur], {
      styles: [{ id: "st1", name: "Primary", styleType: "paint", paints: [{ type: "solid", color: "#ff0000" }] }]
    });
    const doc2 = makeDoc([r1, blur], {
      styles: [{ id: "st1", name: "Primary", styleType: "paint", paints: [{ type: "solid", color: "#00ff00" }] }]
    });
    const s1 = compileRenderScene(doc1, doc1.pages[0].children);
    const s2 = compileRenderScene(doc2, doc2.pages[0].children);
    const dirty = diffSceneDirtyRects(s1, s2)!;
    expect(dirty.length).toBeGreaterThanOrEqual(2);
    expect(dirty.some((r) => r.maxX >= 200)).toBe(true);

    const child: RectElement = { id: "ch", type: "rect", x: 10, y: 10, width: 40, height: 40 };
    const fOpen: FrameElement = { id: "f", type: "frame", x: 0, y: 0, width: 100, height: 100, overflow: "visible", children: [child] };
    const fClip: FrameElement = { ...fOpen, overflow: "hidden" };
    const sOpen = compileRenderScene(makeDoc([fOpen]), [fOpen]);
    const sClip = compileRenderScene(makeDoc([fClip]), [fClip]);
    const clipDirty = diffSceneDirtyRects(sOpen, sClip)!;
    expect(clipDirty.length).toBeGreaterThan(0);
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

  it("renders onPath text, 3D tilt, and liquid-glass natively on Canvas2D without SVG special fallback", () => {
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
      effects: [{ type: "liquid-glass", frost: 8, refraction: 40, depth: 12, dispersion: 20, lightAngle: 45, lightIntensity: 60, splay: 30 }],
      children: [{ id: "glass_child", type: "rect", x: 10, y: 10, width: 20, height: 20 }]
    };
    const doc = makeDoc([normal, onPathText, tilted, glass]);
    const scene = compileRenderScene(doc, doc.pages[0].children);

    expect(collectSpecialSvgNodeIds([normal, onPathText, tilted, glass])).toBeNull();
    expect(collectPromotedOverlayIds(scene)).toBeNull();
    expect(collectOverlayHiddenIds(doc.pages[0].children, doc, scene)).toBeNull();
    expect(scene.onPathGuides.has("tp1")).toBe(true);
    expect(scene.byId.get("tilt1")?.needsGroupLayer).toBe(true);
    expect(scene.byId.get("glass1")?.needsGroupLayer).toBe(true);
  });

  it("collects embedded media items inside instances", () => {
    const masterMedia: ComponentElement = {
      id: "m_glass",
      type: "component",
      x: 0,
      y: 0,
      width: 120,
      height: 80,
      children: [{ id: "m_vid", type: "video", x: 0, y: 0, width: 120, height: 80, assetId: "vid_1" }]
    };
    const inst: InstanceElement = {
      id: "i_glass",
      type: "instance",
      componentId: "m_glass",
      x: 50,
      y: 50,
      width: 120,
      height: 80
    };
    const doc = makeDoc([masterMedia, inst]);
    const mediaOut: any[] = [];
    collectMediaItems([inst], identityMatrix(), 1, [], mediaOut, doc, buildReferenceRegistry(doc));
    expect(mediaOut.length).toBe(1);
  });

  it("exposes invalidateTextLayoutCache without throwing", () => {
    expect(() => invalidateTextLayoutCache()).not.toThrow();
  });

  it("shares solid paint blend rules between SVG and Canvas2D", () => {
    expect(isIdentityBlendPaint({ type: "solid", color: "#FFFFFF", blendMode: "multiply" })).toBe(true);
    expect(isIdentityBlendPaint({ type: "solid", color: "#000000", blendMode: "screen" })).toBe(true);
    const res = resolveSolidPaintBlend(
      { type: "solid", color: "#ffffff", blendMode: "plus-lighter", opacity: 0.5 },
      [{ type: "solid", color: "#ffffff", blendMode: "plus-lighter", opacity: 0.5 }],
      false,
      false
    );
    expect(res.opacity).toBeCloseTo(0.5);
  });

  it("treats non-square radial gradients with radius-only as elliptical", () => {
    const paint = { type: "radial-gradient" as const, from: "#fff", to: "#000", radius: 0.5 };
    expect(isEllipticalRadialGradient(paint, 200, 200)).toBe(false);
    expect(isEllipticalRadialGradient(paint, 300, 100)).toBe(true);
  });

  it("inherits locked state, respects allowDerived=false, inverted masks, and custom stroke sides in hitTestScene", () => {
    const lockedChild: RectElement = {
      id: "lc",
      type: "rect",
      x: 10,
      y: 10,
      width: 50,
      height: 50,
      fills: [{ type: "solid", color: "#ff0000" }]
    };
    const lockedParent: FrameElement = {
      id: "lp",
      type: "frame",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      locked: true,
      children: [lockedChild]
    };
    const invMask: RectElement = {
      id: "im",
      type: "rect",
      x: 200,
      y: 0,
      width: 50,
      height: 50,
      isMask: true,
      maskInvert: true
    };
    const maskedTarget: RectElement = {
      id: "mt",
      type: "rect",
      x: 200,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#00ff00" }]
    };
    const customStrokeRect: RectElement = {
      id: "cs_rect",
      type: "rect",
      x: 400,
      y: 0,
      width: 100,
      height: 100,
      fills: [],
      strokes: [{ color: "#000000", width: 0, side: "custom", sides: { top: 8, right: 0, bottom: 0, left: 0 } }]
    };
    const doc = makeDoc([lockedParent, customStrokeRect]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(scene.byId.get("lc")?.locked).toBe(true);
    expect(hitTestScene(scene, 25, 25)).toBeNull();
    expect(hitTestScene(scene, 450, 2)?.id).toBe("cs_rect");

    const alphaInvScene = compileRenderScene(makeDoc([invMask, maskedTarget]), [invMask, maskedTarget]);
    expect(hitTestScene(alphaInvScene, 225, 25)?.id).toBe("mt");
    expect(hitTestScene(alphaInvScene, 275, 25)).toBeNull();

    const lumInvMask: RectElement = {
      id: "lim",
      type: "rect",
      x: 550,
      y: 0,
      width: 50,
      height: 50,
      isMask: true,
      maskMode: "luminance",
      maskInvert: true,
      fills: [{ type: "solid", color: "#000000" }]
    };
    const lumMaskedTarget: RectElement = {
      id: "lmt",
      type: "rect",
      x: 550,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#00ff00" }]
    };
    const lumScene = compileRenderScene(makeDoc([lumInvMask, lumMaskedTarget]), [lumInvMask, lumMaskedTarget]);
    expect(hitTestScene(lumScene, 575, 25)?.id).toBe("lmt");
    expect(hitTestScene(lumScene, 625, 25)).toBeNull();

    const master: ComponentElement = {
      id: "m_btn",
      type: "component",
      x: 0,
      y: 0,
      width: 80,
      height: 30,
      children: [{ id: "m_lbl", type: "rect", x: 5, y: 5, width: 70, height: 20, fills: [{ type: "solid", color: "#333" }] }]
    };
    const inst: InstanceElement = { id: "i_btn", type: "instance", componentId: "m_btn", x: 600, y: 0, width: 80, height: 30 };
    const docInst = makeDoc([master, inst]);
    const sceneInst = compileRenderScene(docInst, docInst.pages[0].children);
    expect(hitTestScene(sceneInst, 620, 15, { allowDerived: false })?.id).toBe("i_btn");
  });

  it("uses native vector gradients for diamond fills and pattern-tile defs without throwing", () => {
    let linearGradCalls = 0;
    const mockCtx: any = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      clearRect: () => {},
      clip: () => {},
      translate: () => {},
      rotate: () => {},
      scale: () => {},
      fillRect: () => {},
      beginPath: () => {},
      arc: () => {},
      fill: () => {},
      stroke: () => {},
      rect: () => {},
      drawImage: () => {},
      setLineDash: () => {},
      fillText: () => {},
      strokeText: () => {},
      measureText: (t: string) => ({ width: t.length * 8 }),
      createLinearGradient: () => {
        linearGradCalls += 1;
        return { addColorStop: () => {} };
      },
      createPattern: () => ({ setTransform: () => {} })
    };
    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
    };
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return mockCtx;
      }
    };
    try {
      const dummyPath = {} as Path2D;
      paintDiamondGradient(
        mockCtx,
        { type: "diamond-gradient", from: "#ff0000", to: "#0000ff", radius: 0.5 },
        dummyPath,
        "nonzero",
        200,
        200
      );
      expect(linearGradCalls).toBe(4);

      const stripePat = createPatternStyle(
        mockCtx,
        { type: "pattern", motif: "diagonal-stripes", foreground: "#111111", angle: 45, tile: { width: 12, height: 12 } },
        120,
        80,
        2
      );
      expect(stripePat).not.toBeNull();

      const hexPat = createPatternStyle(
        mockCtx,
        { type: "pattern", motif: "dots", foreground: "#111111", tile: { width: 16, height: 16 }, tileType: "horizontal-hexagonal", alignment: "center" },
        120,
        80,
        2
      );
      expect(hexPat).not.toBeNull();

      const textEl: TextElement = {
        id: "txt_multi",
        type: "text",
        x: 0,
        y: 0,
        width: 200,
        height: 60,
        content: "Hello world",
        style: { fontFamily: "Inter", fontSize: 16, align: "justify", maxLines: 1 },
        effects: [
          { type: "drop-shadow", color: "#000000", offset: { x: 1, y: 1 }, blur: 2 },
          { type: "drop-shadow", color: "#ff0000", offset: { x: 2, y: 2 }, blur: 4 }
        ]
      };
      expect(() =>
        paintTextNode(mockCtx, textEl, [{ type: "solid", color: "#111111" }], [], 1, () => null)
      ).not.toThrow();

      expect(() =>
        paintDropShadows(mockCtx, dummyPath, "nonzero", [{ type: "drop-shadow", color: "#000", blur: 6, spread: -2, offset: { x: 0, y: 2 } }], 1, {
          knockOutInterior: true,
          width: 100,
          height: 100
        })
      ).not.toThrow();

      expect(() =>
        paintInnerShadows(mockCtx, dummyPath, "nonzero", [{ type: "inner-shadow", color: "#000", blur: 40, spread: -2, offset: { x: 4, y: 4 } }], 100, 100, 1)
      ).not.toThrow();
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("matches instance clip path geometry between scene-graph and resolveInstanceShapePath", () => {
    const master: ComponentElement = {
      id: "m_clip",
      type: "component",
      x: 0,
      y: 0,
      width: 160,
      height: 100,
      borderRadius: 12,
      cornerSmoothing: 0.6,
      overflow: "hidden",
      children: [{ id: "m_child", type: "rect", x: 0, y: 0, width: 200, height: 120 }]
    };
    const inst: InstanceElement = {
      id: "i_clip",
      type: "instance",
      componentId: "m_clip",
      x: 20,
      y: 30,
      width: 160,
      height: 100
    };
    const doc = makeDoc([master, inst]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const node = scene.byId.get("i_clip")!;
    const expected = resolveInstanceShapePath(inst, node.instanceBox, node.width, node.height);
    expect(expected.length).toBeGreaterThan(10);
    expect(node.shapePathD).toBe(expected);
  });

  it("inherits isMask onto mask container descendants so they are skipped in paint and hit-test but painted into maskLayer", () => {
    const maskChild: RectElement = {
      id: "mc_1",
      type: "rect",
      x: 10,
      y: 10,
      width: 40,
      height: 40,
      fills: [{ type: "solid", color: "#ffffff" }]
    };
    const maskContainer: FrameElement = {
      id: "mask_frame",
      type: "frame",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      isMask: true,
      fills: [],
      children: [maskChild]
    };
    const target: RectElement = {
      id: "masked_rect",
      type: "rect",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#0000ff" }]
    };
    const doc = makeDoc([maskContainer, target]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(scene.byId.get("mask_frame")?.isMask).toBe(true);
    expect(scene.byId.get("mc_1")?.isMask).toBe(true);
    expect(hitTestScene(scene, 25, 25)?.id).toBe("masked_rect");

    const paintedRects: number[] = [];
    const makePixelCtx = (w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4);
      const c: any = {
        canvas: { width: w, height: h },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        filter: "none",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        clearRect: () => data.fill(0),
        clip: () => {},
        fillRect: () => {},
        fill: () => {
          paintedRects.push(1);
        },
        stroke: () => {},
        drawImage: () => {},
        setLineDash: () => {},
        getImageData: (_x: number, _y: number, iw: number, ih: number) => ({
          data: new Uint8ClampedArray(iw * ih * 4),
          width: iw,
          height: ih
        }),
        putImageData: () => {}
      };
      return c;
    };

    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._ctx = makePixelCtx(w, h);
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseGroupScratchSurfaces();
      const mainCanvas = new (globalThis as any).OffscreenCanvas(200, 200);
      paintNodeList(
        mainCanvas.getContext("2d"),
        scene.nodes.map((n) => n.index),
        {
          scene,
          bitmaps: new BitmapCache(),
          targetCanvas: mainCanvas,
          tileOriginX: 0,
          tileOriginY: 0,
          worldScale: 1
        }
      );
      expect(paintedRects.length).toBeGreaterThanOrEqual(2);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("restores world transform before stroking tear curve on group layers", () => {
    const childA: RectElement = { id: "ta", type: "rect", x: 0, y: 0, width: 80, height: 40, fills: [{ type: "solid", color: "#fff" }] };
    const childB: RectElement = { id: "tb", type: "rect", x: 0, y: 40, width: 80, height: 40, fills: [{ type: "solid", color: "#eee" }] };
    const tornGroup: FrameElement = {
      id: "tg",
      type: "frame",
      x: 120,
      y: 80,
      width: 80,
      height: 80,
      effects: [{ type: "tear", profile: "zigzag", side: "bottom", scale: 12, seed: 2 }],
      children: [childA, childB]
    };
    const doc = makeDoc([tornGroup]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(scene.byId.get("tg")?.needsGroupLayer).toBe(true);

    const strokeTransforms: number[][] = [];
    const stack: number[][] = [];
    let curTransform = [1, 0, 0, 1, 0, 0];
    const makeTrackCtx = (canvas: any, record: boolean) => ({
      canvas,
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      fillStyle: "#000",
      strokeStyle: "#000",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      filter: "none",
      shadowColor: "transparent",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save: () => {
        stack.push([...curTransform]);
      },
      restore: () => {
        if (record && stack.length > 0) curTransform = stack.pop()!;
      },
      setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
        if (record) curTransform = [a, b, c, d, e, f];
      },
      clearRect: () => {},
      clip: () => {},
      fillRect: () => {},
      fill: () => {},
      stroke: () => {
        if (record) strokeTransforms.push([...curTransform]);
      },
      drawImage: () => {},
      setLineDash: () => {},
      getTransform: () => ({ a: curTransform[0], b: curTransform[1], c: curTransform[2], d: curTransform[3], e: curTransform[4], f: curTransform[5] })
    });

    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    let created = 0;
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        created += 1;
        this._ctx = makeTrackCtx(this, created === 1);
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseGroupScratchSurfaces();
      const mainCanvas = new (globalThis as any).OffscreenCanvas(400, 400);
      paintNodeList(
        mainCanvas.getContext("2d"),
        scene.nodes.map((n) => n.index),
        {
          scene,
          bitmaps: new BitmapCache(),
          targetCanvas: mainCanvas,
          tileOriginX: 0,
          tileOriginY: 0,
          worldScale: 1
        }
      );
      expect(strokeTransforms.length).toBeGreaterThan(0);
      const last = strokeTransforms[strokeTransforms.length - 1];
      expect(last[4]).toBeCloseTo(120);
      expect(last[5]).toBeCloseTo(80);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("isolates group opacity and blend mode on composite blit", () => {
    const child: RectElement = { id: "gc", type: "rect", x: 0, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#ff0000" }] };
    const group: FrameElement = {
      id: "gf",
      type: "frame",
      x: 10,
      y: 10,
      width: 60,
      height: 60,
      opacity: 0.4,
      blendMode: "multiply",
      children: [child]
    };
    const doc = makeDoc([group]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const drawOps: Array<{ alpha: number; op: string }> = [];
    const makeCtx = (record: boolean) => {
      const ctx: any = {
        canvas: { width: 200, height: 200 },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        filter: "none",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        clearRect: () => {},
        clip: () => {},
        fill: () => {},
        stroke: () => {},
        drawImage: () => {
          if (record) drawOps.push({ alpha: ctx.globalAlpha, op: ctx.globalCompositeOperation });
        },
        setLineDash: () => {}
      };
      return ctx;
    };
    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    let n = 0;
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        n += 1;
        this._ctx = makeCtx(n === 1);
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseGroupScratchSurfaces();
      const mainCanvas = new (globalThis as any).OffscreenCanvas(200, 200);
      paintNodeList(mainCanvas.getContext("2d"), scene.nodes.map((nd) => nd.index), {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: mainCanvas,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 1
      });
      expect(drawOps.some((d) => Math.abs(d.alpha - 0.4) < 1e-3 && d.op === "multiply")).toBe(true);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("matches SVG luminance and inverted mask pixel conversion", () => {
    const mask: RectElement = {
      id: "lum_m",
      type: "rect",
      x: 0,
      y: 0,
      width: 2,
      height: 1,
      isMask: true,
      maskMode: "luminance",
      maskInvert: true,
      fills: [{ type: "solid", color: "#808080" }]
    };
    const target: RectElement = {
      id: "lum_t",
      type: "rect",
      x: 0,
      y: 0,
      width: 2,
      height: 1,
      fills: [{ type: "solid", color: "#ff0000" }]
    };
    const doc = makeDoc([mask, target]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    let capturedAlpha: number | null = null;
    let capturedOutsideAlpha: number | null = null;
    let calls = 0;
    const makeCtx = () => {
      const buf = new Uint8ClampedArray(20 * 20 * 4);
      buf[0] = 200;
      buf[1] = 200;
      buf[2] = 200;
      buf[3] = 255;
      return {
        canvas: { width: 20, height: 20 },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        filter: "none",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        clearRect: () => {},
        clip: () => {},
        fill: () => {},
        stroke: () => {},
        drawImage: () => {},
        setLineDash: () => {},
        getImageData: () => ({ data: buf, width: 20, height: 20 }),
        putImageData: (img: { data: Uint8ClampedArray }) => {
          calls += 1;
          capturedAlpha = img.data[3];
          capturedOutsideAlpha = img.data[7];
        }
      };
    };
    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._ctx = makeCtx();
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseGroupScratchSurfaces();
      const mainCanvas = new (globalThis as any).OffscreenCanvas(20, 20);
      paintNodeList(mainCanvas.getContext("2d"), scene.nodes.map((n) => n.index), {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: mainCanvas,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 1
      });
      expect(calls).toBeGreaterThan(0);
      expect(capturedAlpha).toBeLessThan(65);
      expect(capturedAlpha).toBeGreaterThan(45);
      expect(capturedOutsideAlpha).toBe(0);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("matches SVG drop-shadow knockout predicate and uses shadow-only cast for translucent fills", () => {
    expect(shouldKnockOutDropShadow([{ type: "solid", color: "rgba(255,0,0,0.5)" }], [])).toBe(false);
    expect(shouldKnockOutDropShadow([{ type: "linear-gradient", from: "#fff", to: "#000", angle: 0 }], [])).toBe(false);
    expect(shouldKnockOutDropShadow([{ type: "solid", color: "#fff" }], [{ type: "backdrop-blur", blur: 10 }])).toBe(true);
    expect(shouldKnockOutDropShadow([{ type: "solid", color: "#fff", blendMode: "multiply" }], [])).toBe(true);
    expect(shouldKnockOutDropShadow([{ type: "solid", color: "#fff" }], [], "multiply")).toBe(true);

    const ops: string[] = [];
    const fillStyles: string[] = [];
    const drawImageXs: number[] = [];
    const makeShadowCtx = () => {
      const c: any = {
        canvas: { width: 300, height: 300 },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineJoin: "miter",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save: () => {},
        restore: () => {
          c.globalCompositeOperation = "source-over";
        },
        setTransform: () => {},
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        clearRect: () => {},
        fill: () => {
          ops.push(c.globalCompositeOperation);
          fillStyles.push(String(c.fillStyle));
        },
        stroke: () => {},
        drawImage: (_src: any, _sx: number, _sy: number, _sw: number, _sh: number, dx: number) => {
          drawImageXs.push(dx);
        }
      };
      return c;
    };
    const prevOff = (globalThis as any).OffscreenCanvas;
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._ctx = makeShadowCtx();
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseEffectScratchSurfaces();
      const ctx = makeShadowCtx();
      paintDropShadows(
        ctx,
        {} as Path2D,
        "nonzero",
        [{ type: "drop-shadow", color: "rgba(0,0,0,0.4)", blur: 6, offset: { x: 0, y: 4 } }],
        1,
        { knockOutInterior: false, opaqueBaseFill: false, width: 100, height: 100 }
      );
      expect(fillStyles[0]).toBe("#000000");
      expect(ops.includes("destination-out")).toBe(false);
      expect(drawImageXs.some((x) => x < -100)).toBe(true);

      ops.length = 0;
      paintDropShadows(
        ctx,
        {} as Path2D,
        "nonzero",
        [{ type: "drop-shadow", color: "rgba(0,0,0,0.4)", blur: 6, offset: { x: 0, y: 4 } }],
        1,
        { knockOutInterior: true, opaqueBaseFill: false, width: 100, height: 100 }
      );
      expect(ops.includes("destination-out")).toBe(true);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
    }
  });

  it("multiplies outline text stroke opacity by element opacity and justifies multi-line text", () => {
    const strokeAlphas: number[] = [];
    const fillTextXs: number[] = [];
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    const mockCtx: any = {
      globalAlpha: 1,
      fillStyle: "#000",
      strokeStyle: "#000",
      lineWidth: 1,
      font: "",
      textAlign: "left",
      textBaseline: "alphabetic",
      shadowColor: "transparent",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      fill: () => {},
      stroke: () => {
        strokeAlphas.push(mockCtx.globalAlpha);
      },
      fillText: (_t: string, x: number) => {
        fillTextXs.push(x);
      },
      strokeText: () => {},
      measureText: (t: string) => ({ width: t.length * 8 })
    };
    try {
      const outlineText: TextElement = {
        id: "ot",
        type: "text",
        x: 0,
        y: 0,
        width: 100,
        height: 40,
        content: "",
        opacity: 0.5,
        outline: { d: "M 0 0 H 10 V 10 H 0 Z" },
        style: { fontFamily: "Inter", fontSize: 16 }
      };
      mockCtx.globalAlpha = 0.5;
      paintTextNode(
        mockCtx,
        outlineText,
        [{ type: "solid", color: "#000" }],
        [{ color: "#f00", width: 2, opacity: 0.4 }],
        1,
        (d) => new Path2D(d)
      );
      expect(strokeAlphas[0]).toBeCloseTo(0.2);

      const justifyText: TextElement = {
        id: "jt",
        type: "text",
        x: 0,
        y: 0,
        width: 120,
        height: 80,
        content: "one two three four five six seven eight",
        style: { fontFamily: "Inter", fontSize: 16, align: "justify" }
      };
      mockCtx.globalAlpha = 1;
      paintTextNode(mockCtx, justifyText, [{ type: "solid", color: "#000" }], [], 1, () => null);
      const uniqueXs = new Set(fillTextXs.map((x) => Math.round(x)));
      expect(uniqueXs.size).toBeGreaterThan(2);
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("hashes full shapePathD and mask fillRule in contentSig", () => {
    const baseTail = " ".repeat(60);
    const p1: any = {
      id: "pd",
      type: "path",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      d: `M 0 0 L 10 10${baseTail} L 20 20`
    };
    const p2: any = {
      ...p1,
      d: `M 0 0 L 10 10${baseTail} L 30 30`
    };
    const s1 = compileRenderScene(makeDoc([p1]), [p1]);
    const s2 = compileRenderScene(makeDoc([p2]), [p2]);
    expect(s1.byId.get("pd")!.contentSig).not.toBe(s2.byId.get("pd")!.contentSig);

    const m1: any = { id: "mf", type: "path", x: 0, y: 0, width: 100, height: 100, d: "M 0 0 H 50 V 50 H 0 Z", isMask: true, fillRule: "nonzero" };
    const m2: any = { ...m1, fillRule: "evenodd" };
    const t: RectElement = { id: "mt", type: "rect", x: 0, y: 0, width: 50, height: 50, fills: [{ type: "solid", color: "#000" }] };
    const sm1 = compileRenderScene(makeDoc([m1, t]), [m1, t]);
    const sm2 = compileRenderScene(makeDoc([m2, t]), [m2, t]);
    expect(sm1.byId.get("mt")!.contentSig).not.toBe(sm2.byId.get("mt")!.contentSig);
  });


  it("casts drop-shadow and inner-shadow spread>0 through offscreen shadow-only buffers with baseFillAlpha", () => {
    const targetStrokes: number[] = [];
    const scratchAlphas: number[] = [];
    const offShiftDraws: number[] = [];
    const makeCtx = (isMain: boolean) => {
      const c: any = {
        canvas: { width: 300, height: 300 },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineJoin: "miter",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save: () => {},
        restore: () => {
          c.globalAlpha = 1;
          c.globalCompositeOperation = "source-over";
        },
        setTransform: () => {},
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        clearRect: () => {},
        clip: () => {},
        fill: () => {
          if (!isMain) scratchAlphas.push(c.globalAlpha);
        },
        stroke: () => {
          if (isMain) targetStrokes.push(c.lineWidth);
        },
        drawImage: (_src: any, _sx: number, _sy: number, _sw: number, _sh: number, dx: number) => {
          if (!isMain) offShiftDraws.push(dx);
        }
      };
      return c;
    };
    const prevOff = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
    };
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._ctx = makeCtx(false);
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      releaseEffectScratchSurfaces();
      const mainCtx = makeCtx(true);
      paintDropShadows(
        mainCtx,
        {} as Path2D,
        "nonzero",
        [{ type: "drop-shadow", color: "rgba(0,0,0,0.4)", blur: 10, spread: 4, offset: { x: 0, y: 6 } }],
        1,
        { knockOutInterior: false, opaqueBaseFill: false, baseFillAlpha: 0.45, width: 100, height: 100 }
      );
      expect(targetStrokes.length).toBe(0);
      expect(scratchAlphas.some((a) => Math.abs(a - 0.45) < 1e-3)).toBe(true);
      expect(offShiftDraws.some((x) => x < -100)).toBe(true);

      targetStrokes.length = 0;
      offShiftDraws.length = 0;
      paintInnerShadows(
        mainCtx,
        {} as Path2D,
        "nonzero",
        [{ type: "inner-shadow", color: "rgba(0,0,0,0.5)", blur: 12, spread: 6, offset: { x: 4, y: 6 } }],
        100,
        100,
        1
      );
      expect(targetStrokes.length).toBe(0);
      expect(offShiftDraws.some((x) => x < -100)).toBe(true);
    } finally {
      (globalThis as any).OffscreenCanvas = prevOff;
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("uses opaque #000000 silhouette fill on drop-shadow fast path to avoid alpha squaring", () => {
    const fillsUsed: string[] = [];
    const mockCtx: any = {
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      fillStyle: "#000",
      shadowColor: "transparent",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save: () => {},
      restore: () => {},
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      fill: () => {
        fillsUsed.push(String(mockCtx.fillStyle));
      },
      stroke: () => {}
    };
    paintDropShadows(
      mockCtx,
      {} as Path2D,
      "nonzero",
      [{ type: "drop-shadow", color: "rgba(34, 197, 94, 0.55)", blur: 16, spread: 0, offset: { x: 6, y: 10 } }],
      1,
      { knockOutInterior: false, opaqueBaseFill: true, width: 120, height: 80 }
    );
    expect(fillsUsed).toEqual(["#000000"]);
  });
  it("snaps axis-aligned box nodes to the device pixel grid and leaves rotated or sub-pixel boxes on their exact matrix", () => {
    let last: number[] = [];
    const ctx: any = {
      setTransform: (...args: number[]) => {
        last = args;
      }
    };
    const scale = 1.8461538;
    const originY = -20.923 / scale;
    const straight = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    applyDeviceTransform(ctx, straight, 390, 261, scale, 0, originY, true);
    expect(last[0]).toBeCloseTo(720 / 390, 6);
    expect(last[1]).toBe(0);
    expect(last[2]).toBe(0);
    expect(last[3]).toBeCloseTo(482 / 261, 6);
    expect(last[4]).toBe(0);
    expect(last[5]).toBe(21);
    expect(last[4] + last[0] * 390).toBe(720);
    expect(last[5] + last[3] * 261).toBe(503);

    applyDeviceTransform(ctx, straight, 390, 261, scale, 0, originY, false);
    expect(last[0]).toBe(scale);
    expect(last[3]).toBe(scale);
    expect(last[5]).toBeCloseTo(20.923, 6);

    const rotated = { a: 0.866, b: 0.5, c: -0.5, d: 0.866, e: 12.3, f: 45.6 };
    applyDeviceTransform(ctx, rotated, 100, 100, 1.5, 0, 0, true);
    expect(last[0]).toBeCloseTo(1.299, 6);
    expect(last[1]).toBeCloseTo(0.75, 6);
    expect(last[4]).toBeCloseTo(18.45, 6);
    expect(last[5]).toBeCloseTo(68.4, 6);

    applyDeviceTransform(ctx, straight, 390, 0.1, scale, 0, originY, true);
    expect(last[3]).toBe(scale);
    expect(last[5]).toBeCloseTo(20.923, 6);
  });

  it("paints abutting axis-aligned rects with one shared snapped device edge so fractional-scale renders leave no seam", () => {
    const phone: FrameElement = {
      id: "phone",
      type: "frame",
      x: 100,
      y: 100,
      width: 390,
      height: 844,
      fills: [{ type: "solid", color: "#DCE4EA" }],
      children: [
        { id: "header", type: "rect", x: 0, y: 0, width: 390, height: 261, fills: [{ type: "solid", color: "#DCE4EA" }] },
        { id: "photo", type: "rect", x: 0, y: 261, width: 390, height: 583, fills: [{ type: "solid", color: "#1A1A1A" }] }
      ]
    };
    const doc = makeDoc([phone]);
    const scene = compileRenderScene(doc, doc.pages[0].children);

    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const fills: number[][] = [];
      const stack: number[][] = [];
      let cur = [1, 0, 0, 1, 0, 0];
      const ctx: any = {
        canvas: { width: 720, height: 1600 },
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        filter: "none",
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "medium",
        save: () => {
          stack.push([...cur]);
        },
        restore: () => {
          const prev = stack.pop();
          if (prev) cur = prev;
        },
        setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
          cur = [a, b, c, d, e, f];
        },
        getTransform: () => ({ a: cur[0], b: cur[1], c: cur[2], d: cur[3], e: cur[4], f: cur[5] }),
        clip: () => {},
        fill: () => {
          fills.push([...cur]);
        },
        stroke: () => {},
        drawImage: () => {},
        setLineDash: () => {},
        clearRect: () => {},
        fillRect: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} })
      };
      const zoom = 360 / 390;
      const originY = 100 - 10.461538461538453 / zoom;
      paintNodeList(ctx, scene.nodes.map((n) => n.index), {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: ctx.canvas,
        tileOriginX: 100,
        tileOriginY: originY,
        worldScale: zoom * 2
      });

      expect(fills.length).toBe(3);
      for (const t of fills) {
        expect(Number.isInteger(t[4])).toBe(true);
        expect(Number.isInteger(t[5])).toBe(true);
        expect(Number.isInteger(t[4] + t[0] * 390)).toBe(true);
      }
      const frameBottom = fills[0][5] + fills[0][3] * 844;
      expect(Number.isInteger(frameBottom)).toBe(true);
      const headerBottom = fills[1][5] + fills[1][3] * 261;
      expect(Number.isInteger(headerBottom)).toBe(true);
      expect(fills[2][5]).toBe(headerBottom);
      expect(Number.isInteger(fills[2][5] + fills[2][3] * 583)).toBe(true);
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });
});
