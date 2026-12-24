import { describe, expect, it, vi } from "vitest";
import { compileRenderScene } from "../src/core/engine/scene-graph";
import { nodeIntersectsActiveTile, type PaintContext } from "../src/core/engine/canvas2d-painter";
import { TileCache } from "../src/core/engine/tile-cache";
import { BitmapCache } from "../src/core/engine/bitmap-cache";
import { CanvasRenderer } from "../src/core/engine/canvas-renderer";
import { tileKey, TILE_PX, type TileCoord } from "../src/core/engine/tile-key";
import { identityMatrix } from "../src/core/geometry/matrix";
import { paintDropShadows, releaseEffectScratchSurfaces } from "../src/core/engine/canvas2d-effects";
import { paintNodeList, releaseGroupScratchSurfaces } from "../src/core/engine/canvas2d-group";
import { collectMediaItems, shouldMountLiveHtmlEmbed, shouldMountLiveVideo } from "../src/ui/canvas/EmbeddedMediaOverlay";
import { clearVideoPosterCache, getVideoBlobUrl } from "../src/core/engine/video-poster-cache";
import { SvgVideoNode } from "../src/ui/canvas/SvgVideoNode";
import { SvgHtmlEmbedNode } from "../src/ui/canvas/SvgHtmlEmbedNode";
import type { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";
import type { DesignDocument, DesignElement, HtmlEmbedElement, VideoElement } from "../src/core/dsl/types";

function makeDoc(children: DesignElement[]): DesignDocument {
  const canvas = { background: { type: "solid" as const, color: "#ffffff" }, unit: "px" as const };
  return {
    version: "1.0",
    id: "doc1",
    name: "Perf Test",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas,
    activePageId: "p1",
    pages: [{ id: "p1", name: "Page 1", canvas, children }]
  };
}

function makeMock2DContext(drawImageSpy?: ReturnType<typeof vi.fn>) {
  const ctx = {
    canvas: { width: TILE_PX, height: TILE_PX },
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    transform: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    clip: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    drawImage: drawImageSpy ?? vi.fn(),
    createLinearGradient: vi.fn(),
    createRadialGradient: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    filter: "none",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "medium"
  };
  return ctx;
}

describe("2x DPR engine performance optimizations", () => {
  it("nodeIntersectsActiveTile skips padding-only nodes and keeps intersecting nodes", () => {
    const doc = makeDoc([
      {
        id: "inside",
        type: "rect",
        name: "Inside",
        x: 50,
        y: 50,
        width: 100,
        height: 100,
        fills: [{ type: "solid", color: "#ffffff" }]
      },
      {
        id: "pad_only",
        type: "rect",
        name: "PadOnly",
        x: 300,
        y: 50,
        width: 100,
        height: 100,
        fills: [{ type: "solid", color: "#ffffff" }]
      }
    ]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const inside = scene.byId.get("inside")!;
    const padOnly = scene.byId.get("pad_only")!;

    const baseCtx = {
      scene,
      bitmaps: new BitmapCache(),
      targetCanvas: { width: 512, height: 512 } as unknown as HTMLCanvasElement,
      tileOriginX: 0,
      tileOriginY: 0,
      worldScale: 2
    } as PaintContext;

    expect(nodeIntersectsActiveTile(padOnly, baseCtx)).toBe(true);

    const paddedCtx: PaintContext = {
      ...baseCtx,
      activeTileRect: { minX: 0, minY: 0, maxX: 256, maxY: 256 }
    };
    expect(nodeIntersectsActiveTile(inside, paddedCtx)).toBe(true);
    expect(nodeIntersectsActiveTile(padOnly, paddedCtx)).toBe(false);
  });

  it("defers heavy backdrop tile re-rasterization during gesture when fallback exists, but still rasterizes unseen tiles", () => {
    const origOffscreen = globalThis.OffscreenCanvas;
    const origPath2D = globalThis.Path2D;
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private ctx = makeMock2DContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return this.ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as unknown as { Path2D: unknown }).Path2D = StubPath2D;

    try {
      const doc = makeDoc([
        {
          id: "glass_card",
          type: "rect",
          name: "Glass",
          x: 20,
          y: 20,
          width: 120,
          height: 120,
          fills: [{ type: "solid", color: "#ffffff", opacity: 0.2 }],
          effects: [
            {
              type: "liquid-glass",
              enabled: true,
              frost: 0.2,
              refraction: 0.6,
              depth: 0.5,
              dispersion: 0.3,
              lightAngle: -45,
              lightIntensity: 0.8,
              splay: 0.4
            }
          ]
        }
      ]);
      const scene = compileRenderScene(doc, doc.pages[0].children);
      const cache = new TileCache();
      const bitmaps = new BitmapCache();
      const coord: TileCoord = { lod: 1, tx: 0, ty: 0, key: tileKey(1, 0, 0) };

      const first = cache.rasterizeBudgeted(scene, bitmaps, [coord], 4, "#ffffff", undefined, true);
      expect(first.rasterized).toBe(1);
      expect(first.remaining).toBe(0);

      cache.markAllStale();
      const duringGesture = cache.rasterizeBudgeted(scene, bitmaps, [coord], 4, "#ffffff", undefined, true);
      expect(duringGesture.rasterized).toBe(0);
      expect(duringGesture.remaining).toBe(1);

      const whenIdle = cache.rasterizeBudgeted(scene, bitmaps, [coord], 10, "#ffffff", undefined, false);
      expect(whenIdle.rasterized).toBe(1);
      expect(whenIdle.remaining).toBe(0);
    } finally {
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = origOffscreen;
      (globalThis as unknown as { Path2D: unknown }).Path2D = origPath2D;
    }
  });

  it("uses 3-argument integer drawImage fast path at exact 1:1 LOD scale", () => {
    const origOffscreen = globalThis.OffscreenCanvas;
    const origPath2D = globalThis.Path2D;
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private ctx = makeMock2DContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return this.ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as unknown as { Path2D: unknown }).Path2D = StubPath2D;

    try {
      const drawImageSpy = vi.fn();
      const mainCtx = makeMock2DContext(drawImageSpy);
      const mockCanvas = {
        width: 1024,
        height: 1024,
        getContext: vi.fn(() => mainCtx)
      } as unknown as HTMLCanvasElement;

      const doc = makeDoc([
        {
          id: "box",
          type: "rect",
          name: "Box",
          x: 10,
          y: 10,
          width: 100,
          height: 100,
          fills: [{ type: "solid", color: "#3b82f6" }]
        }
      ]);
      const scene = compileRenderScene(doc, doc.pages[0].children);
      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas);
      renderer.resize(512, 512, 2);
      renderer.setScene(scene);

      renderer.render({ panX: 12.3, panY: 8.7, zoom: 1 }, true);

      expect(drawImageSpy).toHaveBeenCalled();
      const calls = drawImageSpy.mock.calls;
      const fastCalls = calls.filter((args) => args.length === 3);
      expect(fastCalls.length).toBeGreaterThan(0);
      for (const args of fastCalls) {
        expect(Number.isInteger(args[1])).toBe(true);
        expect(Number.isInteger(args[2])).toBe(true);
      }

      renderer.detach();
    } finally {
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = origOffscreen;
      (globalThis as unknown as { Path2D: unknown }).Path2D = origPath2D;
    }
  });

  it("clears main canvas and recycled tiles with clearRect when backgroundColor is transparent", () => {
    const origOffscreen = globalThis.OffscreenCanvas;
    const origPath2D = globalThis.Path2D;
    const tileContexts: ReturnType<typeof makeMock2DContext>[] = [];
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private ctx = makeMock2DContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        tileContexts.push(this.ctx);
      }
      getContext() {
        return this.ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as unknown as { Path2D: unknown }).Path2D = StubPath2D;

    try {
      const mainCtx = makeMock2DContext();
      const getContext = vi.fn(() => mainCtx);
      const mockCanvas = { width: 512, height: 512, getContext } as unknown as HTMLCanvasElement;
      const doc = makeDoc([
        {
          id: "box",
          type: "rect",
          name: "Box",
          x: 10,
          y: 10,
          width: 100,
          height: 100,
          fills: [{ type: "solid", color: "#3b82f6" }]
        }
      ]);
      const scene = compileRenderScene(doc, doc.pages[0].children);
      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas, { alpha: true });
      expect(getContext).toHaveBeenCalledWith("2d", { alpha: true });
      renderer.setBackground("transparent");
      renderer.resize(512, 512, 1);
      renderer.setScene(scene);
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

      expect(mainCtx.clearRect).toHaveBeenCalledWith(0, 0, 512, 512);
      expect(mainCtx.fillRect).not.toHaveBeenCalled();
      expect(tileContexts.length).toBeGreaterThan(0);
      expect(tileContexts[0].clearRect).toHaveBeenCalledWith(0, 0, TILE_PX, TILE_PX);
      expect(tileContexts[0].fillRect).not.toHaveBeenCalled();

      renderer.detach();
    } finally {
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = origOffscreen;
      (globalThis as unknown as { Path2D: unknown }).Path2D = origPath2D;
    }
  });

  it("collectMediaItems tracks ancestorIds and clip ownerIds for fast drag", () => {
    const doc = makeDoc([
      {
        id: "frame1",
        type: "frame",
        name: "Frame",
        x: 0,
        y: 0,
        width: 400,
        height: 300,
        overflow: "hidden",
        children: [
          {
            id: "vid1",
            type: "video",
            name: "Video",
            x: 20,
            y: 20,
            width: 200,
            height: 120,
            assetId: "a1"
          }
        ]
      }
    ]);
    const items: any[] = [];
    collectMediaItems(doc.pages[0].children, identityMatrix(), 1, [], items, doc);
    expect(items).toHaveLength(1);
    expect(items[0].ancestorIds).toEqual(["frame1", "vid1"]);
    expect(items[0].clips).toHaveLength(1);
    expect(items[0].clips[0].ownerIds).toEqual(["frame1"]);
  });

  it("SvgVideoNode and SvgHtmlEmbedNode enable pointerEvents auto and live mount in presentMode", () => {
    const vid: VideoElement = {
      id: "vid1",
      type: "video",
      name: "Video",
      x: 0,
      y: 0,
      width: 320,
      height: 180,
      assetId: "a_vid",
      controls: true
    };
    const htmlEl: HtmlEmbedElement = {
      id: "html1",
      type: "html",
      name: "Html",
      x: 0,
      y: 200,
      width: 320,
      height: 180,
      srcdoc: "<button>Click</button>"
    };
    const doc: DesignDocument = {
      ...makeDoc([vid, htmlEl]),
      assets: [{ id: "a_vid", name: "demo.mp4", uri: "https://example.com/demo.mp4" }]
    };
    const ctx = {
      docRef: { current: doc },
      zoom: 1,
      rasterScale: 1,
      worldBounds: new Map(),
      viewportBox: null,
      selectedIds: new Set<string>(),
      setSelectedIds: () => {},
      activeTool: "select",
      dragOverFrameId: null,
      editingCanvasTextId: null,
      interactiveMediaId: null,
      forwardEmbedZoom: false,
      canvasTextDraft: "",
      setCanvasTextDraft: () => {},
      canvasTextInputRef: { current: null },
      onElementMouseDown: () => {},
      onStartCanvasTextEdit: () => {},
      onCommitCanvasText: () => {},
      onCancelCanvasText: () => {},
      frameTitles: false,
      presentMode: true
    } as NodeRenderContext;

    const vidTree = JSON.stringify(
      SvgVideoNode({
        el: vid,
        shapeLocalD: "M0 0 H320 V180 H0 Z",
        resolveAssetUri: () => "https://example.com/demo.mp4",
        ctx,
        onDoubleClick: () => {}
      })
    );
    const htmlTree = JSON.stringify(
      SvgHtmlEmbedNode({
        el: htmlEl,
        shapeLocalD: "M0 0 H320 V180 H0 Z",
        ctx,
        onDoubleClick: () => {}
      })
    );
    expect(vidTree).toContain("\"pointerEvents\":\"auto\"");
    expect(vidTree).not.toContain("data-hit");
    expect(htmlTree).toContain("\"data-html-embed-id\":\"html1\"");
    expect(htmlTree).toContain("\"pointerEvents\":\"auto\"");
    expect(htmlTree).not.toContain("data-hit");
  });

  it("shouldMountLiveHtmlEmbed keeps resting embeds off-DOM until interactive, alwaysLive, or presentMode", () => {
    const resting: HtmlEmbedElement = {
      id: "h_rest",
      type: "html",
      name: "Resting",
      x: 0,
      y: 0,
      width: 320,
      height: 200,
      srcdoc: "<div>Hi</div>"
    };
    const alwaysLive: HtmlEmbedElement = { ...resting, id: "h_live", alwaysLive: true };
    expect(shouldMountLiveHtmlEmbed(resting, { presentMode: false, isInteractive: false, zoom: 1 })).toBe(false);
    expect(shouldMountLiveHtmlEmbed(resting, { presentMode: false, isInteractive: true, zoom: 1 })).toBe(true);
    expect(shouldMountLiveHtmlEmbed(resting, { presentMode: true, isInteractive: false, zoom: 0.05 })).toBe(true);
    expect(shouldMountLiveHtmlEmbed(alwaysLive, { presentMode: false, isInteractive: false, zoom: 1 })).toBe(true);
    expect(shouldMountLiveHtmlEmbed(alwaysLive, { presentMode: false, isInteractive: false, zoom: 0.05 })).toBe(false);
  });

  it("paintDropShadows clears a 2px guard margin on reused scratch buffers for rotated elements", () => {
    const origOffscreen = globalThis.OffscreenCanvas;
    const origPath2D = globalThis.Path2D;
    const scratchInstances: Array<{ width: number; height: number; ctx: ReturnType<typeof makeMock2DContext> }> = [];
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private ctx = makeMock2DContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        scratchInstances.push({ width: w, height: h, ctx: this.ctx });
      }
      getContext() {
        return this.ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as unknown as { Path2D: unknown }).Path2D = StubPath2D;
    releaseEffectScratchSurfaces();

    try {
      const targetCtx = {
        ...makeMock2DContext(),
        getTransform: () => ({ a: 0.707, b: 0.707, c: -0.707, d: 0.707, e: 100, f: 100 })
      };
      const path = new Path2D();
      const shadow = [{ type: "drop-shadow" as const, color: "rgba(0,0,0,0.3)", offset: { x: 0, y: 8 }, blur: 16, spread: 0 }];

      paintDropShadows(targetCtx as any, path, "nonzero", shadow, 1, { width: 300, height: 300 });
      const shadowCanvas = scratchInstances[1];
      shadowCanvas.ctx.clearRect.mockClear();

      paintDropShadows(targetCtx as any, path, "nonzero", shadow, 1, { width: 100, height: 100 });
      const clearCalls = shadowCanvas.ctx.clearRect.mock.calls;
      expect(clearCalls.length).toBeGreaterThan(0);
      const lastClear = clearCalls[clearCalls.length - 1];
      const smallW = 100 + Math.ceil(16 * 2.5 + 8 + 12) * 2;
      expect(lastClear[2]).toBe(smallW + 2);
      expect(lastClear[3]).toBe(smallW + 2);
    } finally {
      releaseEffectScratchSurfaces();
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = origOffscreen;
      (globalThis as unknown as { Path2D: unknown }).Path2D = origPath2D;
    }
  });

  it("paintTiltedGroupLayer fits renderScale inside MAX_LAYER_DIM so tall elements never clip at 3x export", () => {
    const origOffscreen = globalThis.OffscreenCanvas;
    const origPath2D = globalThis.Path2D;
    const created: Array<{ width: number; height: number; ctx: ReturnType<typeof makeMock2DContext> }> = [];
    class StubOffscreenCanvas {
      width: number;
      height: number;
      private ctx = makeMock2DContext();
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        created.push({ width: w, height: h, ctx: this.ctx });
      }
      getContext() {
        return this.ctx;
      }
    }
    class StubPath2D {
      rect() {}
      addPath() {}
    }
    (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = StubOffscreenCanvas;
    (globalThis as unknown as { Path2D: unknown }).Path2D = StubPath2D;
    releaseGroupScratchSurfaces();

    try {
      const doc = makeDoc([
        {
          id: "tall_phone",
          type: "frame",
          name: "Explore",
          x: 0,
          y: 0,
          width: 390,
          height: 900,
          rotateY: 18,
          perspective: 1000,
          fills: [{ type: "solid", color: "#ffffff" }],
          effects: [{ type: "drop-shadow", color: "rgba(0,0,0,0.2)", offset: { x: 0, y: 20 }, blur: 40, spread: 0 }],
          children: [
            {
              id: "bottom_nav",
              type: "rect",
              name: "BottomNav",
              x: 20,
              y: 820,
              width: 350,
              height: 60,
              fills: [{ type: "solid", color: "#111111" }]
            }
          ]
        }
      ]);
      const scene = compileRenderScene(doc, doc.pages[0].children);
      const outCtx = makeMock2DContext();
      const outCanvas = { width: 2000, height: 3200, getContext: () => outCtx } as unknown as HTMLCanvasElement;
      const pctx: PaintContext = {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: outCanvas,
        tileOriginX: -200,
        tileOriginY: -200,
        worldScale: 3
      };

      paintNodeList(outCtx as any, [0, 1], pctx);

      expect(created.length).toBeGreaterThanOrEqual(2);
      const contentSurf = created[1];
      const setTransformCalls = contentSurf.ctx.setTransform.mock.calls;
      const bottomNavTransform = setTransformCalls.find((c) => c[0] > 0 && c[5] > 1500);
      expect(bottomNavTransform).toBeDefined();
      const paintedBottomY = bottomNavTransform![5] + 60 * bottomNavTransform![3];
      expect(paintedBottomY).toBeLessThanOrEqual(2048);
    } finally {
      releaseGroupScratchSurfaces();
      (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = origOffscreen;
      (globalThis as unknown as { Path2D: unknown }).Path2D = origPath2D;
    }
  });

  it("shouldMountLiveVideo keeps resting non-autoplay videos off-DOM while mounting on present, interactive, or autoplay", () => {
    const vid: VideoElement = {
      id: "v_rest",
      type: "video",
      name: "Demo",
      x: 0,
      y: 0,
      width: 640,
      height: 360,
      assetId: "a1",
      autoplay: false
    };
    const autoVid: VideoElement = { ...vid, id: "v_auto", autoplay: true };
    expect(shouldMountLiveVideo(vid, { presentMode: false, isInteractive: false, zoom: 1, isIframe: false })).toBe(false);
    expect(shouldMountLiveVideo(vid, { presentMode: false, isInteractive: true, zoom: 1, isIframe: false })).toBe(true);
    expect(shouldMountLiveVideo(vid, { presentMode: true, isInteractive: false, zoom: 0.05, isIframe: false })).toBe(true);
    expect(shouldMountLiveVideo(autoVid, { presentMode: false, isInteractive: false, zoom: 1, isIframe: false })).toBe(true);
    expect(shouldMountLiveVideo(autoVid, { presentMode: false, isInteractive: false, zoom: 0.05, isIframe: false })).toBe(false);
  });

  it("getVideoBlobUrl converts data:video URIs to cached blob URLs and passes through http URLs", () => {
    clearVideoPosterCache();
    expect(getVideoBlobUrl("https://example.com/v.mp4")).toBe("https://example.com/v.mp4");
    const dataUri = "data:video/mp4;base64,AAAA";
    const url1 = getVideoBlobUrl(dataUri);
    const url2 = getVideoBlobUrl(dataUri);
    expect(url1).toBe(url2);
    if (typeof URL.createObjectURL === "function") {
      expect(url1.startsWith("blob:")).toBe(true);
    }
    clearVideoPosterCache();
  });
});
