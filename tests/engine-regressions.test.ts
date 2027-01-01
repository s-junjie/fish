import { describe, it, expect, afterEach } from "vitest";
import { drawTiltedCanvas } from "../src/core/engine/canvas2d-tilt";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import { paintDropShadows, paintInnerShadows, releaseEffectScratchSurfaces } from "../src/core/engine/canvas2d-effects";
import { paintNodeList, releaseGroupScratchSurfaces } from "../src/core/engine/canvas2d-group";
import { BitmapCache } from "../src/core/engine/bitmap-cache";
import { blitVisibleTiles } from "../src/core/engine/renderer-helpers";
import { TileCache } from "../src/core/engine/tile-cache";
import { TILE_PX, tileKey, type TileCoord } from "../src/core/engine/tile-key";
import { applyRuntimeNodeState, applyRuntimeElementStates } from "../src/core/prototype/element-states";
import { slideStartOffset } from "../src/ui/hooks/canvas-gestures/drag-apply";
import type { DesignDocument, DesignElement, FrameElement, TextElement } from "../src/core/dsl/types";

describe("engine audit regressions", () => {
  const origDocument = (globalThis as { document?: unknown }).document;

  afterEach(() => {
    if (origDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = origDocument;
    }
  });

  it("resets transform to identity before clipping triangles in drawTiltedCanvas", () => {
    const ops: Array<{ op: string; args: unknown[] }> = [];
    const ctx = {
      save: () => ops.push({ op: "save", args: [] }),
      restore: () => ops.push({ op: "restore", args: [] }),
      setTransform: (...args: unknown[]) => ops.push({ op: "setTransform", args }),
      beginPath: () => ops.push({ op: "beginPath", args: [] }),
      moveTo: (...args: unknown[]) => ops.push({ op: "moveTo", args }),
      lineTo: (...args: unknown[]) => ops.push({ op: "lineTo", args }),
      closePath: () => ops.push({ op: "closePath", args: [] }),
      clip: () => ops.push({ op: "clip", args: [] }),
      drawImage: (...args: unknown[]) => ops.push({ op: "drawImage", args })
    };

    const ok = drawTiltedCanvas(
      ctx as unknown as CanvasRenderingContext2D,
      {} as HTMLCanvasElement,
      100,
      100,
      0,
      0,
      100,
      100,
      100,
      100,
      { a: 1, b: 0, c: 0, d: 1, e: 50, f: 50 },
      0,
      0,
      2,
      { rotateX: 20, rotateY: -15, perspective: 800 }
    );

    expect(ok).toBe(true);
    expect(ops[0]).toEqual({ op: "save", args: [] });
    expect(ops[1]).toEqual({ op: "setTransform", args: [1, 0, 0, 1, 0, 0] });
    const firstClipIdx = ops.findIndex((o) => o.op === "clip");
    expect(firstClipIdx).toBeGreaterThan(1);
    expect(ops[ops.length - 1]).toEqual({ op: "restore", args: [] });
  });

  it("computes slideStartOffset via geometry helper without #guide_path DOM node", () => {
    (globalThis as { document?: unknown }).document = {
      getElementById: () => null,
      createElementNS: () => ({
        setAttribute: () => {},
        getTotalLength: () => 200,
        getPointAtLength: (len: number) => ({ x: len, y: 0 })
      })
    };

    const pathEl: DesignElement = {
      id: "arc_1",
      type: "path",
      name: "Arc",
      x: 100,
      y: 100,
      width: 200,
      height: 10,
      d: "M 0 0 L 200 0",
      fills: [],
      strokes: []
    };
    const textEl: TextElement = {
      id: "txt_on_path",
      type: "text",
      name: "Curved",
      x: 100,
      y: 100,
      width: 100,
      height: 24,
      content: "Hello",
      style: { fontFamily: "Inter", fontSize: 16 },
      onPath: { pathId: "arc_1", startOffset: 10 }
    };

    const next = slideStartOffset(10, 40, 0, textEl, [pathEl, textEl]);
    expect(next).toBe(30);
  });

  it("applies runtime hover state to cloned instance children in compileRenderScene", () => {
    const doc: DesignDocument = {
      id: "doc_1",
      name: "Test",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      version: "1.0",
      activePageId: "p1",
      canvas: { width: 800, height: 600, background: { type: "solid", color: "#ffffff" }, unit: "px" },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { width: 800, height: 600, background: { type: "solid", color: "#ffffff" }, unit: "px" },
          children: [
            {
              id: "cmp_follow_btn",
              type: "component",
              name: "Button",
              x: 0,
              y: 0,
              width: 160,
              height: 48,
              fills: [{ type: "solid", color: "#eeeeee" }],
              hover: { fills: [{ type: "solid", color: "#111111" }] },
              children: [
                {
                  id: "cmp_follow_txt",
                  type: "text",
                  name: "Label",
                  x: 20,
                  y: 12,
                  width: 120,
                  height: 24,
                  content: "Hover me",
                  style: { fontFamily: "Inter", fontSize: 16 },
                  fills: [{ type: "solid", color: "#111111" }],
                  followParentState: true,
                  hover: { fills: [{ type: "solid", color: "#ffffff" }] }
                }
              ]
            },
            {
              id: "inst_follow_btn",
              type: "instance",
              name: "Button Instance",
              componentId: "cmp_follow_btn",
              x: 240,
              y: 40,
              width: 160,
              height: 48
            }
          ]
        }
      ]
    };

    const settledModes = {
      inst_follow_btn: "hover" as const,
      inst_follow_btn_cmp_follow_txt: "hover" as const
    };
    const hoveredIds = new Set(["inst_follow_btn", "inst_follow_btn_cmp_follow_txt"]);
    const elements = applyRuntimeElementStates(
      doc.pages[0].children,
      {},
      settledModes,
      hoveredIds,
      doc
    );
    const scene = compileRenderScene(doc, elements, {
      applyNodeState: (el) => applyRuntimeNodeState(el, {}, settledModes, hoveredIds, doc)
    });

    const btnNode = scene.byId.get("inst_follow_btn");
    const txtNode = scene.byId.get("inst_follow_btn_cmp_follow_txt");
    expect(btnNode).toBeDefined();
    expect(txtNode).toBeDefined();
    expect(btnNode!.fills[0]).toMatchObject({ type: "solid", color: "#111111" });
    expect(txtNode!.fills[0]).toMatchObject({ type: "solid", color: "#ffffff" });
  });

  it("keeps paintDropShadows and paintInnerShadows zoom-invariant without shrinking padWorld or clamping blur at 16x", () => {
    const prevOff = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    const prevPath = (globalThis as { Path2D?: unknown }).Path2D;
    const recordedBlurs: number[] = [];
    const targetDrawRects: Array<{ dx: number; dy: number; dw: number; dh: number }> = [];

    const makeStubCtx = (isTarget: boolean) => {
      const c: Record<string, any> = {
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineJoin: "miter",
        filter: "none",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        transform: () => {},
        translate: () => {},
        scale: () => {},
        clearRect: () => {},
        fillRect: () => {},
        fill: () => {},
        stroke: () => {},
        clip: () => {},
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        drawImage: (...args: any[]) => {
          if (!isTarget && c.shadowBlur > 0) recordedBlurs.push(c.shadowBlur);
          if (isTarget && args.length >= 9) {
            targetDrawRects.push({ dx: args[5], dy: args[6], dw: args[7], dh: args[8] });
          }
        }
      };
      return c;
    };

    class StubOffscreenCanvas {
      width: number;
      height: number;
      private _ctx = makeStubCtx(false);
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return this._ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }

    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as { Path2D?: unknown }).Path2D = StubPath2D;
    releaseEffectScratchSurfaces();

    try {
      const path = new Path2D();
      const targetCtx = makeStubCtx(true);
      const drop = [{ type: "drop-shadow" as const, color: "rgba(0,0,0,0.9)", offset: { x: 0, y: 34 }, blur: 70, spread: -26 }];

      paintDropShadows(targetCtx as any, path, "nonzero", drop, 1, { width: 360, height: 442.5, cacheKey: "card_path" });
      const blursAfter1x = recordedBlurs.length;
      paintDropShadows(targetCtx as any, path, "nonzero", drop, 16, { width: 360, height: 442.5, cacheKey: "card_path" });

      expect(recordedBlurs.length).toBe(blursAfter1x);
      expect(recordedBlurs[0]).toBeLessThanOrEqual(20.01);
      expect(targetDrawRects).toHaveLength(2);
      expect(targetDrawRects[1]).toEqual(targetDrawRects[0]);

      recordedBlurs.length = 0;
      targetDrawRects.length = 0;
      const inner = [{ type: "inner-shadow" as const, color: "rgba(0,0,0,0.55)", offset: { x: 0, y: 14 }, blur: 34 }];
      paintInnerShadows(targetCtx as any, path, "nonzero", inner, 264, 264, 1, "dial_path");
      const innerBlursAfter1x = recordedBlurs.length;
      paintInnerShadows(targetCtx as any, path, "nonzero", inner, 264, 264, 8, "dial_path");

      expect(recordedBlurs.length).toBe(innerBlursAfter1x);
      expect(recordedBlurs[0]).toBeLessThanOrEqual(20.01);
      expect(targetDrawRects).toHaveLength(2);
      expect(targetDrawRects[1]).toEqual(targetDrawRects[0]);
    } finally {
      releaseEffectScratchSurfaces();
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = prevOff;
      (globalThis as { Path2D?: unknown }).Path2D = prevPath;
    }
  });

  it("paints group drop shadows onto shadow-only high-zoom tiles without clipping to the tile or clamping blur", () => {
    const prevOff = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    const prevPath = (globalThis as { Path2D?: unknown }).Path2D;
    const offscreenBlurs: number[] = [];
    const targetDraws: Array<{ dx: number; dy: number; dw: number; dh: number }> = [];

    const makeStubCtx = (isTarget: boolean) => {
      const c: Record<string, any> = {
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        fillStyle: "#000",
        strokeStyle: "#000",
        lineWidth: 1,
        lineJoin: "miter",
        lineCap: "butt",
        filter: "none",
        shadowColor: "transparent",
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "high",
        save: () => {},
        restore: () => {},
        setTransform: () => {},
        transform: () => {},
        translate: () => {},
        scale: () => {},
        clearRect: () => {},
        fillRect: () => {},
        fill: () => {},
        stroke: () => {},
        clip: () => {},
        beginPath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        closePath: () => {},
        setLineDash: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        drawImage: (...args: any[]) => {
          if (!isTarget && c.shadowBlur > 0) offscreenBlurs.push(c.shadowBlur);
          if (isTarget && args.length >= 9) {
            targetDraws.push({ dx: args[5], dy: args[6], dw: args[7], dh: args[8] });
          }
        }
      };
      return c;
    };

    class StubOffscreenCanvas {
      width: number;
      height: number;
      private _ctx = makeStubCtx(false);
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return this._ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }

    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as { Path2D?: unknown }).Path2D = StubPath2D;
    releaseEffectScratchSurfaces();
    releaseGroupScratchSurfaces();

    try {
      const card: FrameElement = {
        id: "clock_card",
        type: "frame",
        name: "Clock",
        x: 400,
        y: 0,
        width: 360,
        height: 442.5,
        overflow: "hidden",
        borderRadius: 30,
        fills: [{ type: "solid", color: "#101116", opacity: 0.92 }],
        effects: [
          { type: "drop-shadow", color: "rgba(0,0,0,0.9)", offset: { x: 0, y: 34 }, blur: 70, spread: -26, enabled: true },
          { type: "inner-shadow", color: "rgba(255,255,255,0.06)", offset: { x: 0, y: 1 }, blur: 0, enabled: true }
        ],
        children: [
          { id: "child_rect", type: "rect", x: 20, y: 20, width: 100, height: 100, fills: [{ type: "solid", color: "#ffffff" }] }
        ]
      };
      const doc: DesignDocument = {
        id: "doc_shadow_zoom",
        name: "ShadowZoom",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        version: "0.1",
        activePageId: "p1",
        canvas: { width: 1200, height: 900, background: { type: "solid", color: "#ffffff" }, unit: "px" },
        pages: [{ id: "p1", name: "Page 1", children: [card] }]
      };
      const scene = compileRenderScene(doc, doc.pages[0].children);
      expect(scene.byId.get("clock_card")?.needsGroupLayer).toBe(true);

      const tileCtx = makeStubCtx(true);
      const tileCanvas = { width: 1280, height: 1280, getContext: () => tileCtx } as unknown as HTMLCanvasElement;
      paintNodeList(tileCtx as any, [0, 1], {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: tileCanvas,
        targetWidth: 1280,
        targetHeight: 1280,
        tileOriginX: 400,
        tileOriginY: 456,
        worldScale: 16
      });

      expect(offscreenBlurs.length).toBeGreaterThan(0);
      expect(offscreenBlurs.every((b) => b <= 20.01)).toBe(true);
      expect(targetDraws.length).toBeGreaterThan(0);
      expect(targetDraws.some((d) => d.dh > 5000)).toBe(true);
    } finally {
      releaseEffectScratchSurfaces();
      releaseGroupScratchSurfaces();
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = prevOff;
      (globalThis as { Path2D?: unknown }).Path2D = prevPath;
    }
  });

  it("abuts tiles without 1px overlap or gaps in blitVisibleTiles at fractional zoom/pan so transparent overlay shadows never show grid seams", () => {
    const prevOff = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private _ctx = {
        setTransform: () => {},
        clearRect: () => {},
        fillRect: () => {},
        save: () => {},
        restore: () => {},
        fill: () => {},
        stroke: () => {},
        clip: () => {},
        drawImage: () => {},
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        filter: "none",
        fillStyle: "#000"
      };
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return this._ctx;
      }
    }
    (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    try {
      const doc: DesignDocument = {
        id: "doc_seam",
        name: "Seam",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        version: "0.1",
        activePageId: "p1",
        canvas: { width: 1200, height: 900, background: { type: "solid", color: "#ffffff" }, unit: "px" },
        pages: [
          {
            id: "p1",
            name: "Page 1",
            children: [
              { id: "r1", type: "rect", x: 0, y: 0, width: 1200, height: 900, fills: [{ type: "solid", color: "#111111" }] }
            ]
          }
        ]
      };
      const scene = compileRenderScene(doc, doc.pages[0].children);
      const tiles = new TileCache();
      const bitmaps = new BitmapCache();
      const coords: TileCoord[] = [
        { lod: 1, tx: 0, ty: 0, key: tileKey(1, 0, 0) },
        { lod: 1, tx: 1, ty: 0, key: tileKey(1, 1, 0) },
        { lod: 1, tx: 0, ty: 1, key: tileKey(1, 0, 1) },
        { lod: 1, tx: 1, ty: 1, key: tileKey(1, 1, 1) }
      ];
      tiles.rasterizeBudgeted(scene, bitmaps, coords, 200, "transparent");

      const rects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
      const mockCtx = {
        drawImage: (...args: any[]) => {
          if (args.length === 3) {
            rects.push({ x0: args[1], y0: args[2], x1: args[1] + TILE_PX, y1: args[2] + TILE_PX });
          } else {
            rects.push({ x0: args[5], y0: args[6], x1: args[5] + args[7], y1: args[6] + args[8] });
          }
        },
        clearRect: () => {}
      } as unknown as CanvasRenderingContext2D;

      blitVisibleTiles(mockCtx, tiles, scene, coords, 13.37, 27.83, 1.37, 2, 2400, 1800, true);
      expect(rects).toHaveLength(4);
      expect(rects[0].x1).toBe(rects[1].x0);
      expect(rects[2].x1).toBe(rects[3].x0);
      expect(rects[0].y1).toBe(rects[2].y0);
      expect(rects[1].y1).toBe(rects[3].y0);
    } finally {
      (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = prevOff;
    }
  });
});
