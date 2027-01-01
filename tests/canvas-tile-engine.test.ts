import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { DesignDocument, FrameElement, RectElement } from "../src/core/dsl/types";
import { getActivePage } from "../src/core/dsl/document-ops";
import { SpatialIndex } from "../src/core/engine/spatial-index";
import {
  ancestorTileSlice,
  lodForZoom,
  TILE_PX,
  tileKey,
  tileWorldSize,
  visibleTilesForViewport
} from "../src/core/engine/tile-key";
import { compileRenderScene, diffSceneDirtyRects } from "../src/core/engine/scene-graph";
import { hitTestScene } from "../src/core/engine/hit-test";
import { BASE_MIP_TIER, BitmapCache } from "../src/core/engine/bitmap-cache";
import { TileCache } from "../src/core/engine/tile-cache";
import { CanvasRenderer } from "../src/core/engine/canvas-renderer";
import { publishCamera, subscribeCamera } from "../src/core/engine/camera-bus";
import { LargeBlurCache, paintRenderNode } from "../src/core/engine/canvas2d-painter";
import { getGroupScratchBytes, getTiltCacheStats, paintNodeList, releaseGroupScratchSurfaces } from "../src/core/engine/canvas2d-group";
import {
  DESKTOP_MEMORY_BUDGET_BYTES,
  DIRECT_MODE_MEMORY_BUDGET_BYTES,
  EngineMemoryBudget,
  LOW_MEMORY_BUDGET_BYTES,
  MAX_AUX_BUDGET_BYTES,
  MIN_BITMAP_BUDGET_BYTES,
  MIN_TILE_BUDGET_BYTES,
  resolveDefaultMemoryBudgetBytes
} from "../src/core/engine/memory-budget";
import { clearRootSubtreeCache, getRootSubtreeCacheStats, setCachedRootSubtree } from "../src/core/engine/scene-cache";
import { parseImageHeader } from "../src/core/engine/image-header";
import { buildDisplayList, LOW_LOD_EFFECT_SCALE } from "../src/core/engine/display-list";
import { hasVisibleNodeAboveExcluded } from "../src/core/engine/renderer-helpers";

function makeDoc(children: any[]): DesignDocument {
  return {
    version: "1.0",
    name: "Test",
    canvas: { width: 1440, height: 900, background: { type: "solid", color: "#ffffff" } },
    pages: [{ id: "p1", name: "Page 1", children }],
    activePageId: "p1",
    assets: [],
    styles: []
  } as unknown as DesignDocument;
}

function makeMockCanvas(w = 512, h = 512) {
  const ctx: any = {
    canvas: null as any,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "#000",
    strokeStyle: "#000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "12px sans-serif",
    textAlign: "left",
    textBaseline: "alphabetic",
    filter: "none",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: "medium",
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    transform: () => {},
    translate: () => {},
    scale: () => {},
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    setLineDash: () => {},
    drawImage: () => {},
    fillText: () => {},
    strokeText: () => {},
    measureText: (t: string) => ({ width: t.length * 7 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createConicGradient: () => ({ addColorStop: () => {} }),
    createPattern: () => ({})
  };
  const canvas: any = {
    width: w,
    height: h,
    getContext: () => ctx
  };
  ctx.canvas = canvas;
  return canvas;
}

function installMockOffscreenCanvas() {
  (globalThis as any).OffscreenCanvas = class MockOffscreenCanvas {
    width: number;
    height: number;
    private _inner: any;
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
      this._inner = makeMockCanvas(w, h);
    }
    getContext() {
      return this._inner.getContext("2d");
    }
  };
}

describe("SpatialIndex (Flat R-Tree)", () => {
  it("handles empty and single-item indices", () => {
    const empty = new SpatialIndex(0, new Float64Array(0), new Float64Array(0), new Float64Array(0), new Float64Array(0));
    expect(empty.queryRect(0, 0, 100, 100)).toEqual([]);
    expect(empty.queryPoint(10, 10)).toEqual([]);

    const single = new SpatialIndex(
      1,
      new Float64Array([10]),
      new Float64Array([20]),
      new Float64Array([50]),
      new Float64Array([60])
    );
    expect(single.queryRect(0, 0, 15, 25)).toEqual([0]);
    expect(single.queryRect(60, 70, 100, 100)).toEqual([]);
    expect(single.queryPoint(30, 40)).toEqual([0]);
    expect(single.queryPoint(5, 40)).toEqual([]);
  });

  it("matches brute-force results exactly on 10,000 items", () => {
    const n = 10000;
    const minX = new Float64Array(n);
    const minY = new Float64Array(n);
    const maxX = new Float64Array(n);
    const maxY = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const col = i % 100;
      const row = Math.floor(i / 100);
      minX[i] = col * 100;
      minY[i] = row * 100;
      maxX[i] = col * 100 + 80;
      maxY[i] = row * 100 + 80;
    }

    const index = new SpatialIndex(n, minX, minY, maxX, maxY);
    const qMinX = 1250;
    const qMinY = 3450;
    const qMaxX = 1850;
    const qMaxY = 4150;

    const actual = index.queryRect(qMinX, qMinY, qMaxX, qMaxY).sort((a, b) => a - b);
    const expected: number[] = [];
    for (let i = 0; i < n; i++) {
      if (maxX[i] >= qMinX && minX[i] <= qMaxX && maxY[i] >= qMinY && minY[i] <= qMaxY) {
        expected.push(i);
      }
    }
    expect(actual).toEqual(expected);

    const ptHits = index.queryPoint(1320, 3520);
    expect(ptHits).toEqual([35 * 100 + 13]);
  });
});

describe("Tile Key & LOD Pyramid", () => {
  it("snaps zoom levels to power-of-2 LOD buckets and computes ancestor slices", () => {
    expect(lodForZoom(1, 1)).toBe(0);
    expect(lodForZoom(2, 1)).toBe(1);
    expect(lodForZoom(0.5, 1)).toBe(-1);
    expect(lodForZoom(0.25, 1)).toBe(-2);
    expect(tileWorldSize(0)).toBe(TILE_PX);
    expect(tileWorldSize(-1)).toBe(TILE_PX * 2);

    const slice = ancestorTileSlice(0, 3, 5, -1);
    expect(slice.key).toBe(tileKey(-1, 1, 2));
    expect(slice.sx).toBe(256);
    expect(slice.sy).toBe(256);
    expect(slice.sw).toBe(256);
    expect(slice.sh).toBe(256);
  });

  it("enumerates visible tiles covering the viewport", () => {
    const res = visibleTilesForViewport(0, 0, 1, 1000, 500, 1, 0);
    expect(res.lod).toBe(0);
    expect(res.tiles.length).toBe(2);
    expect(res.tiles.map((t) => t.key).sort()).toEqual(["0:0:0", "0:1:0"]);
  });
});

describe("Scene Graph, Dirty Rects & Spatial Hit Testing", () => {
  it("compiles nested clipped frames and resolves rotated hit tests accurately", () => {
    const childInside: RectElement = {
      id: "child-in",
      type: "rect",
      name: "Inside",
      x: 20,
      y: 20,
      width: 60,
      height: 60,
      fills: [{ type: "solid", color: "#ff0000" }]
    };
    const childClipped: RectElement = {
      id: "child-out",
      type: "rect",
      name: "OutsideClip",
      x: 150,
      y: 20,
      width: 60,
      height: 60,
      fills: [{ type: "solid", color: "#00ff00" }]
    };
    const frame: FrameElement = {
      id: "frame-1",
      type: "frame",
      name: "ClipFrame",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      overflow: "hidden",
      fills: [{ type: "solid", color: "#eeeeee" }],
      children: [childInside, childClipped]
    };
    const rotated: RectElement = {
      id: "rot-1",
      type: "rect",
      name: "Rotated",
      x: 400,
      y: 100,
      width: 100,
      height: 20,
      rotation: 90,
      fills: [{ type: "solid", color: "#0000ff" }]
    };

    const doc = makeDoc([frame, rotated]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    expect(scene.nodes.length).toBe(4);

    expect(hitTestScene(scene, 140, 140)?.id).toBe("child-in");
    expect(hitTestScene(scene, 270, 140)).toBeNull();
    expect(hitTestScene(scene, 450, 150)?.id).toBe("rot-1");
    expect(hitTestScene(scene, 410, 110)).toBeNull();
  });

  it("computes minimal dirty rects when a single node moves", () => {
    const r1: RectElement = { id: "r1", type: "rect", name: "R1", x: 0, y: 0, width: 100, height: 100 };
    const r2: RectElement = { id: "r2", type: "rect", name: "R2", x: 500, y: 500, width: 100, height: 100 };
    const doc1 = makeDoc([r1, r2]);
    const s1 = compileRenderScene(doc1, doc1.pages[0].children);

    const r1Moved: RectElement = { ...r1, x: 200 };
    const doc2 = makeDoc([r1Moved, r2]);
    const s2 = compileRenderScene(doc2, doc2.pages[0].children);

    const dirty = diffSceneDirtyRects(s1, s2);
    expect(dirty).not.toBeNull();
    expect(dirty!.length).toBe(2);
    for (const d of dirty!) {
      expect(d.maxX).toBeLessThan(400);
    }
  });
});

describe("TileCache, CameraBus & CanvasRenderer", () => {
  it("supports budgeted rasterization and dirty-rect invalidation", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = { id: "r1", type: "rect", name: "R1", x: 10, y: 10, width: 100, height: 100 };
    const r2: RectElement = { id: "r2", type: "rect", name: "R2", x: 2000, y: 10, width: 100, height: 100 };
    const doc = makeDoc([r1, r2]);
    const scene = compileRenderScene(doc, doc.pages[0].children);

    const cache = new TileCache();
    const bitmaps = new BitmapCache();
    const { tiles } = visibleTilesForViewport(0, 0, 1, 2200, 200, 1, 0);
    const res = cache.rasterizeBudgeted(scene, bitmaps, tiles, 100, "#ffffff");
    expect(res.rasterized).toBe(tiles.length);
    expect(cache.size()).toBe(tiles.length);

    // Invalidate only near r1 (x:0..120) — tile 0:0:0 evicted, tile 0:3:0 remains cached
    cache.invalidateRects([{ minX: 0, minY: 0, maxX: 120, maxY: 120 }]);
    expect(cache.get("0:0:0", scene.revision)).toBeNull();
    expect(cache.get("0:3:0", scene.revision)).not.toBeNull();

    // Mark stale keeps pixels available via getStale (stale-while-revalidate)
    cache.markAllStale();
    expect(cache.get("0:3:0", scene.revision)).toBeNull();
    expect(cache.getStale("0:3:0")).not.toBeNull();

    // Descendant fallback covers zoom-out from lod=0 to lod=-1 without blank flash
    const descendants = cache.findDescendantFallbacks(-1, 1, 0);
    expect(descendants.hits.length).toBeGreaterThan(0);
    expect(descendants.complete).toBe(false);
    cache.clear();
  });

  it("delivers zero-Preact camera updates via camera-bus", () => {
    const received: Array<{ zoom: number; gesturing: boolean }> = [];
    const unsub = subscribeCamera((cam, g) => received.push({ zoom: cam.zoom, gesturing: g }));
    publishCamera({ panX: 10, panY: 20, zoom: 1.5 }, true);
    publishCamera({ panX: 15, panY: 25, zoom: 1.5 }, false);
    unsub();
    expect(received).toEqual([
      { zoom: 1.5, gesturing: true },
      { zoom: 1.5, gesturing: false }
    ]);
  });

  it("renders scenes through CanvasRenderer and reports accurate FrameStats", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = {
      id: "r1",
      type: "rect",
      name: "R1",
      x: 50,
      y: 50,
      width: 200,
      height: 150,
      fills: [{ type: "solid", color: "#3366ff" }]
    };
    const doc = makeDoc([r1]);
    const scene = compileRenderScene(doc, doc.pages[0].children);

    const mockSurface = makeMockCanvas(1280, 720);
    const renderer = new CanvasRenderer();
    renderer.attach(mockSurface as any);
    renderer.resize(1280, 720, 1);
    renderer.setScene(scene);

    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    const s1 = renderer.getStats();
    expect(s1.nodeCount).toBe(1);
    expect(s1.tilesBlitted).toBeGreaterThan(0);

    renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
    const s2 = renderer.getStats();
    expect(s2.tilesRasterized).toBe(0);
    expect(s2.tilesBlitted).toBeGreaterThan(0);

    renderer.detach();
  });

  it("allocates no surface for empty tiles", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = { id: "only", type: "rect", x: 10, y: 10, width: 40, height: 40 };
    const doc = makeDoc([r1]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const cache = new TileCache();
    const bitmaps = new BitmapCache();
    const { tiles } = visibleTilesForViewport(0, 0, 1, 2000, 200, 1, 0);
    cache.rasterizeBudgeted(scene, bitmaps, tiles, 100, "#ffffff");
    const emptyTile = cache.get("0:3:0", scene.revision);
    expect(emptyTile).not.toBeNull();
    expect(emptyTile!.empty).toBe(true);
    expect(emptyTile!.canvas).toBeNull();
    expect(emptyTile!.ctx).toBeNull();
    const nonEmpty = cache.get("0:0:0", scene.revision);
    expect(nonEmpty!.empty).toBe(false);
    expect(nonEmpty!.canvas).not.toBeNull();
    cache.clear();
  });

  it("renders high zoom (> MAX_LOD) via direct vector-crisp pass without rasterizing tiles", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = {
      id: "hz_rect",
      type: "rect",
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      fills: [{ type: "solid", color: "#3b82f6" }]
    };
    const doc = makeDoc([r1]);
    const scene = compileRenderScene(doc, doc.pages[0].children);
    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1024, 768) as any);
    renderer.resize(1024, 768, 2);
    renderer.setScene(scene);

    renderer.render({ panX: 0, panY: 0, zoom: 32 }, false);
    const stats = renderer.getStats();
    expect(stats.tilesBlitted).toBe(0);
    expect(stats.tilesRasterized).toBe(0);
    expect(stats.cachedTiles).toBe(0);
    renderer.detach();
  });

  it("ignores dirty rects for excluded IDs during live drag", () => {
    const r1: RectElement = { id: "drag1", type: "rect", x: 0, y: 0, width: 50, height: 50 };
    const r2: RectElement = { id: "stay2", type: "rect", x: 300, y: 0, width: 50, height: 50 };
    const s1 = compileRenderScene(makeDoc([r1, r2]), [r1, r2]);
    const r1Moved: RectElement = { ...r1, x: 100 };
    const s2 = compileRenderScene(makeDoc([r1Moved, r2]), [r1Moved, r2]);

    const dirtyWithExclude = diffSceneDirtyRects(s1, s2, new Set(["drag1"]));
    expect(dirtyWithExclude).toEqual([]);
    const dirtyNormal = diffSceneDirtyRects(s1, s2);
    expect(dirtyNormal!.length).toBeGreaterThan(0);
  });

  it("pads tile rasterization for drop-shadow so shadows do not clip at tile seams", () => {
    const drawImageCalls: Array<{ sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number }> = [];
    const createdSizes: Array<[number, number]> = [];
    (globalThis as any).OffscreenCanvas = class TrackingOffscreenCanvas {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        createdSizes.push([w, h]);
        this._inner = makeMockCanvas(w, h);
        const origDraw = this._inner.getContext("2d").drawImage;
        this._inner.getContext("2d").drawImage = (
          _src: any,
          sx: number,
          sy: number,
          sw: number,
          sh: number,
          dx: number,
          dy: number,
          dw: number,
          dh: number
        ) => {
          if (sw === TILE_PX && sh === TILE_PX && dx === 0 && dy === 0 && sx > 0 && sy > 0) {
            drawImageCalls.push({ sx, sy, sw, sh, dx, dy, dw, dh });
          }
          origDraw?.();
        };
      }
      getContext() {
        return this._inner.getContext("2d");
      }
    };

    const groupCard: FrameElement = {
      id: "shadow_group_card",
      type: "frame",
      x: 120,
      y: 126,
      width: 390,
      height: 844,
      fills: [{ type: "solid", color: "#141210", opacity: 0.9 }],
      effects: [
        {
          type: "drop-shadow",
          color: "#1b1b181f",
          offset: { x: 0, y: 28 },
          blur: 60,
          enabled: true
        }
      ],
      children: [{ id: "child", type: "rect", x: 10, y: 10, width: 100, height: 40, fills: [{ type: "solid", color: "#fff" }] }]
    };
    const scene = compileRenderScene(makeDoc([groupCard]), [groupCard]);
    expect(scene.byId.get("shadow_group_card")?.needsGroupLayer).toBe(true);
    const cache = new TileCache();
    const bitmaps = new BitmapCache();
    const neighborTile = { lod: 1, tx: 2, ty: 3, key: tileKey(1, 2, 3) };
    cache.rasterizeBudgeted(scene, bitmaps, [neighborTile], 100, "#e8e7e3");

    expect(createdSizes.some(([w, h]) => w > TILE_PX && h > TILE_PX)).toBe(true);
    expect(drawImageCalls.some((c) => c.sx >= 200 && c.sy >= 200 && c.sw === TILE_PX && c.sh === TILE_PX)).toBe(true);
    cache.clear();

    const opaqueCard: FrameElement = {
      ...groupCard,
      id: "shadow_opaque_card",
      fills: [{ type: "solid", color: "#141210" }]
    };
    const opaqueScene = compileRenderScene(makeDoc([opaqueCard]), [opaqueCard]);
    expect(opaqueScene.byId.get("shadow_opaque_card")?.needsGroupLayer).toBe(false);
  });
});

function makeSyntheticStressDoc(frameCount = 55, childrenPerFrame = 200): DesignDocument {
  const frames: FrameElement[] = [];
  for (let f = 0; f < frameCount; f++) {
    const col = f % 10;
    const row = Math.floor(f / 10);
    const children: RectElement[] = [];
    for (let c = 0; c < childrenPerFrame; c++) {
      const cx = (c % 20) * 60 + 10;
      const cy = Math.floor(c / 20) * 40 + 10;
      children.push({
        id: `n-${f}-${c}`,
        type: "rect",
        name: `Rect ${c}`,
        x: cx,
        y: cy,
        width: 48,
        height: 28,
        fills: [{ type: "solid", color: c % 2 === 0 ? "#3b82f6" : "#e2e8f0" }]
      });
    }
    frames.push({
      id: `f-${f}`,
      type: "frame",
      name: `Frame ${f}`,
      x: col * 1400,
      y: row * 600,
      width: 1240,
      height: 440,
      overflow: "hidden",
      fills: [{ type: "solid", color: "#ffffff" }],
      children
    });
  }
  return makeDoc(frames);
}

describe("Stress Benchmark (11k+ nodes)", () => {
  const perfPath = process.env.FISH_PERF_HTML;
  const hasExternalPerfFile = Boolean(perfPath && fs.existsSync(perfPath));

  it("compiles, queries, hit-tests, and renders 11k synthetic nodes within 60fps budget", () => {
    installMockOffscreenCanvas();
    const doc = makeSyntheticStressDoc(55, 200);
    const activePage = getActivePage(doc);

    const t0 = performance.now();
    const scene = compileRenderScene(doc, activePage.children);
    const compileMs = performance.now() - t0;

    expect(scene.nodes.length).toBeGreaterThan(10000);
    expect(compileMs).toBeLessThan(2000);

    const spanX = Math.max(1, scene.totalMaxX - scene.totalMinX);
    const spanY = Math.max(1, scene.totalMaxY - scene.totalMinY);

    const q0 = performance.now();
    let totalCulled = 0;
    for (let i = 0; i < 1000; i++) {
      const vx = scene.totalMinX + ((i * 137) % spanX);
      const vy = scene.totalMinY + ((i * 313) % spanY);
      totalCulled += scene.spatial.queryRect(vx, vy, vx + 1440, vy + 900).length;
    }
    const queryAvgMs = (performance.now() - q0) / 1000;
    expect(totalCulled).toBeGreaterThan(0);
    expect(queryAvgMs).toBeLessThan(2);

    const h0 = performance.now();
    let hitCount = 0;
    for (let i = 0; i < 1000; i++) {
      const sample = scene.nodes[(i * 11) % scene.nodes.length];
      const wx = (sample.minX + sample.maxX) * 0.5;
      const wy = (sample.minY + sample.maxY) * 0.5;
      if (hitTestScene(scene, wx, wy)) hitCount++;
    }
    const hitAvgMs = (performance.now() - h0) / 1000;
    expect(hitCount).toBeGreaterThan(0);
    expect(hitAvgMs).toBeLessThan(1);

    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1440, 900) as any);
    renderer.resize(1440, 900, 2);
    renderer.setScene(scene);

    const basePanX = -scene.totalMinX * 0.5;
    const basePanY = -scene.totalMinY * 0.5;
    for (let w = 0; w < 6; w++) {
      renderer.render({ panX: basePanX, panY: basePanY, zoom: 0.5 }, false);
    }

    const panTimes: number[] = [];
    for (let step = 0; step < 60; step++) {
      const ft0 = performance.now();
      renderer.render({ panX: basePanX - step * 24, panY: basePanY - step * 32, zoom: 0.5 }, true);
      panTimes.push(performance.now() - ft0);
    }
    const p95PanMs = [...panTimes].sort((a, b) => a - b)[Math.floor(panTimes.length * 0.95)];
    expect(p95PanMs).toBeLessThan(16);
    renderer.detach();
  });

  it.skipIf(!hasExternalPerfFile)("compiles, queries, hit-tests, and renders FISH_PERF_HTML within 60fps budget", () => {
    installMockOffscreenCanvas();
    const html = fs.readFileSync(perfPath!, "utf-8");
    const marker = '<script id="design-doc" type="application/json">';
    const start = html.indexOf(marker);
    expect(start).toBeGreaterThan(-1);
    const end = html.indexOf("</script>", start);
    const doc = JSON.parse(html.slice(start + marker.length, end)) as DesignDocument;
    const activePage = getActivePage(doc);

    const t0 = performance.now();
    const scene = compileRenderScene(doc, activePage.children);
    const compileMs = performance.now() - t0;

    expect(scene.nodes.length).toBeGreaterThan(10000);
    expect(compileMs).toBeLessThan(2000);

    const spanX = Math.max(1, scene.totalMaxX - scene.totalMinX);
    const spanY = Math.max(1, scene.totalMaxY - scene.totalMinY);

    const q0 = performance.now();
    let totalCulled = 0;
    for (let i = 0; i < 1000; i++) {
      const vx = scene.totalMinX + ((i * 137) % spanX);
      const vy = scene.totalMinY + ((i * 313) % spanY);
      totalCulled += scene.spatial.queryRect(vx, vy, vx + 1440, vy + 900).length;
    }
    const queryAvgMs = (performance.now() - q0) / 1000;
    expect(totalCulled).toBeGreaterThan(0);
    expect(queryAvgMs).toBeLessThan(2);

    const h0 = performance.now();
    let hitCount = 0;
    for (let i = 0; i < 1000; i++) {
      const sample = scene.nodes[(i * 11) % scene.nodes.length];
      const wx = (sample.minX + sample.maxX) * 0.5;
      const wy = (sample.minY + sample.maxY) * 0.5;
      if (hitTestScene(scene, wx, wy)) hitCount++;
    }
    const hitAvgMs = (performance.now() - h0) / 1000;
    expect(hitCount).toBeGreaterThan(0);
    expect(hitAvgMs).toBeLessThan(1);

    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1440, 900) as any);
    renderer.resize(1440, 900, 2);
    renderer.setScene(scene);

    const basePanX = -scene.totalMinX * 0.5;
    const basePanY = -scene.totalMinY * 0.5;

    for (let w = 0; w < 6; w++) {
      renderer.render({ panX: basePanX, panY: basePanY, zoom: 0.5 }, false);
    }

    const panTimes: number[] = [];
    for (let step = 0; step < 60; step++) {
      const ft0 = performance.now();
      renderer.render({ panX: basePanX - step * 24, panY: basePanY - step * 32, zoom: 0.5 }, true);
      panTimes.push(performance.now() - ft0);
    }

    const zoomTimes: number[] = [];
    let z = 0.5;
    for (let step = 0; step < 40; step++) {
      z *= step < 20 ? 1.05 : 0.95;
      const ft0 = performance.now();
      renderer.render({ panX: -scene.totalMinX * z, panY: -scene.totalMinY * z, zoom: z }, true);
      zoomTimes.push(performance.now() - ft0);
    }

    const avgPanMs = panTimes.reduce((a, b) => a + b, 0) / panTimes.length;
    const p95PanMs = [...panTimes].sort((a, b) => a - b)[Math.floor(panTimes.length * 0.95)];
    const avgZoomMs = zoomTimes.reduce((a, b) => a + b, 0) / zoomTimes.length;
    const p95ZoomMs = [...zoomTimes].sort((a, b) => a - b)[Math.floor(zoomTimes.length * 0.95)];

    console.info(
      `[perf.html benchmark] nodes=${scene.nodes.length} compile=${compileMs.toFixed(1)}ms ` +
        `queryAvg=${queryAvgMs.toFixed(3)}ms hitAvg=${hitAvgMs.toFixed(3)}ms ` +
        `panAvg=${avgPanMs.toFixed(2)}ms panP95=${p95PanMs.toFixed(2)}ms ` +
        `zoomAvg=${avgZoomMs.toFixed(2)}ms zoomP95=${p95ZoomMs.toFixed(2)}ms`
    );

    expect(p95PanMs).toBeLessThan(16);
    expect(p95ZoomMs).toBeLessThan(16);
    renderer.detach();
  });

  it("uses direct render at high zoom when settled under node limit and falls back to tiles during gestures or large scenes", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = { id: "hz1", type: "rect", x: 0, y: 0, width: 100, height: 100, fills: [{ type: "solid", color: "#2563eb" }] };
    const smallScene = compileRenderScene(makeDoc([r1]), [r1]);
    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(800, 600) as any);
    renderer.resize(800, 600, 1);
    renderer.setScene(smallScene);

    renderer.render({ panX: 0, panY: 0, zoom: 20 }, false);
    expect(renderer.getStats().tilesBlitted).toBe(0);

    renderer.render({ panX: 0, panY: 0, zoom: 20 }, true);
    expect(renderer.getStats().tilesBlitted).toBeGreaterThan(0);

    const many: RectElement[] = Array.from({ length: 270 }, (_, i) => ({
      id: `m_${i}`,
      type: "rect",
      x: (i % 18) * 1.5,
      y: Math.floor(i / 18) * 1.5,
      width: 1,
      height: 1,
      fills: [{ type: "solid", color: "#111" }]
    }));
    const bigScene = compileRenderScene(makeDoc(many), many);
    renderer.setScene(bigScene);
    renderer.render({ panX: 0, panY: 0, zoom: 20 }, false);
    expect(renderer.getStats().tilesBlitted).toBeGreaterThan(0);
    renderer.detach();
  });

  it("excludes hiddenIds from the live drag layer and restores cleanly after drag end", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const normal: RectElement = { id: "drag_norm", type: "rect", x: 10, y: 10, width: 50, height: 50, fills: [{ type: "solid", color: "#10b981" }] };
      const special: RectElement = { id: "drag_spec", type: "rect", x: 80, y: 10, width: 50, height: 50, fills: [{ type: "solid", color: "#f59e0b" }] };
      const scene = compileRenderScene(makeDoc([normal, special]), [normal, special]);

      const mockCanvas = makeMockCanvas(400, 300);
      let mainFillCount = 0;
      const mainCtx = mockCanvas.getContext("2d");
      mainCtx.fill = () => {
        mainFillCount += 1;
      };

      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas as any);
      renderer.resize(400, 300, 1);
      renderer.setScene(scene);
      renderer.setHiddenIds(new Set(["drag_spec"]));
      renderer.setExcludedIds(new Set(["drag_norm", "drag_spec"]));

      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
      expect(mainFillCount).toBe(1);

      renderer.setExcludedIds(null);
      mainFillCount = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
      expect(mainFillCount).toBe(0);
      expect(renderer.getStats().tilesBlitted).toBeGreaterThan(0);
      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });
});

describe("Phase 1 & Phase 2 Engine Optimizations", () => {
  it("parses PNG, GIF, WebP (VP8X/VP8/VP8L), and JPEG dimensions from binary headers", () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png[18] = 0x07;
    png[19] = 0x80;
    png[22] = 0x04;
    png[23] = 0x38;
    expect(parseImageHeader(png)).toEqual({ width: 1920, height: 1080 });

    const gif = new Uint8Array(12);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
    gif[6] = 0x40;
    gif[7] = 0x01;
    gif[8] = 0xf0;
    gif[9] = 0x00;
    expect(parseImageHeader(gif)).toEqual({ width: 320, height: 240 });

    const webpVp8x = new Uint8Array(30);
    webpVp8x.set([0x52, 0x49, 0x46, 0x46], 0);
    webpVp8x.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8);
    const wMinus1 = 4000 - 1;
    const hMinus1 = 3000 - 1;
    webpVp8x[24] = wMinus1 & 0xff;
    webpVp8x[25] = (wMinus1 >> 8) & 0xff;
    webpVp8x[26] = (wMinus1 >> 16) & 0xff;
    webpVp8x[27] = hMinus1 & 0xff;
    webpVp8x[28] = (hMinus1 >> 8) & 0xff;
    webpVp8x[29] = (hMinus1 >> 16) & 0xff;
    expect(parseImageHeader(webpVp8x)).toEqual({ width: 4000, height: 3000 });

    const jpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08,
      0x03, 0x00,
      0x04, 0x00,
      0x03, 0x01, 0x11, 0x00
    ]);
    expect(parseImageHeader(jpeg)).toEqual({ width: 1024, height: 768 });

    expect(parseImageHeader(new Uint8Array([0, 1, 2, 3]))).toBeNull();
  });

  it("balances tile and bitmap memory caps dynamically within EngineMemoryBudget", () => {
    const budget = new EngineMemoryBudget(200 * 1024 * 1024);
    budget.setBitmapBytes(140 * 1024 * 1024);
    expect(budget.maxTileBytes()).toBe(60 * 1024 * 1024);

    budget.setBitmapBytes(190 * 1024 * 1024);
    expect(budget.maxTileBytes()).toBe(MIN_TILE_BUDGET_BYTES);

    budget.setBitmapBytes(0);
    budget.setTileBytes(180 * 1024 * 1024);
    expect(budget.maxBitmapBytes()).toBe(MIN_BITMAP_BUDGET_BYTES);
  });

  it("culls sub-pixel nodes in buildDisplayList at low zoom and skips tile padding below LOW_LOD_EFFECT_SCALE", () => {
    const tiny: RectElement = { id: "tiny", type: "rect", x: 0, y: 0, width: 2, height: 2, fills: [{ type: "solid", color: "#000" }] };
    const large: RectElement = {
      id: "large",
      type: "rect",
      x: 100,
      y: 100,
      width: 200,
      height: 200,
      fills: [{ type: "solid", color: "#000" }],
      effects: [{ type: "drop-shadow", color: "#00000044", offset: { x: 0, y: 20 }, blur: 40, enabled: true }]
    };
    const scene = compileRenderScene(makeDoc([tiny, large]), [tiny, large]);

    const lowOps = buildDisplayList(scene, [0, 1], { worldScale: 0.05 });
    expect(lowOps.map((o) => scene.nodes[o.nodeIndex].id)).toEqual(["large"]);

    const fullOps = buildDisplayList(scene, [0, 1], { worldScale: 1 });
    expect(fullOps.map((o) => scene.nodes[o.nodeIndex].id)).toEqual(["tiny", "large"]);

    const createdSizes: Array<[number, number]> = [];
    (globalThis as any).OffscreenCanvas = class SizeSpyOffscreenCanvas {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        createdSizes.push([w, h]);
        this._inner = makeMockCanvas(w, h);
      }
      getContext() {
        return this._inner.getContext("2d");
      }
    };
    const cache = new TileCache();
    const bitmaps = new BitmapCache();
    const lowLod = -2;
    expect(Math.pow(2, lowLod)).toBeLessThan(LOW_LOD_EFFECT_SCALE);
    cache.rasterizeBudgeted(scene, bitmaps, [{ lod: lowLod, tx: 0, ty: 0, key: tileKey(lowLod, 0, 0) }], 100, "#ffffff");
    expect(createdSizes.every(([w, h]) => w === TILE_PX && h === TILE_PX)).toBe(true);
    cache.clear();
  });

  it("caches a single drag snapshot for large clipped subtrees (> 24 nodes) across drag frames", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const children: RectElement[] = Array.from({ length: 30 }, (_, i) => ({
        id: `drag_c_${i}`,
        type: "rect",
        x: (i % 6) * 20,
        y: Math.floor(i / 6) * 20,
        width: 16,
        height: 16,
        fills: [{ type: "solid", color: "#3b82f6" }]
      }));
      const frame: FrameElement = {
        id: "drag_frame",
        type: "frame",
        x: 40,
        y: 40,
        width: 140,
        height: 120,
        overflow: "hidden",
        fills: [{ type: "solid", color: "#ffffff" }],
        children
      };
      const scene = compileRenderScene(makeDoc([frame]), [frame]);
      const draggedIds = new Set<string>(scene.nodes.map((n) => n.id));
      expect(draggedIds.size).toBe(31);

      const mockCanvas = makeMockCanvas(800, 600);
      let mainFillCalls = 0;
      let mainDrawImageCalls = 0;
      const mainCtx = mockCanvas.getContext("2d");
      mainCtx.fill = () => {
        mainFillCalls += 1;
      };
      mainCtx.drawImage = () => {
        mainDrawImageCalls += 1;
      };

      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas as any);
      renderer.resize(800, 600, 1);
      renderer.setScene(scene);
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

      const dragRoots = new Set<string>(["drag_frame"]);
      renderer.setDragPreview(dragRoots, 10, 15);
      mainFillCalls = 0;
      mainDrawImageCalls = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
      expect(mainFillCalls).toBe(0);
      expect(mainDrawImageCalls).toBeGreaterThan(0);

      renderer.setDragPreview(dragRoots, 40, 55);
      mainFillCalls = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
      expect(mainFillCalls).toBe(0);
      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("bypasses drag snapshot when dragged subtree uses backdrop-blur or non-normal blendMode", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const children: RectElement[] = Array.from({ length: 26 }, (_, i) => ({
        id: `blend_c_${i}`,
        type: "rect",
        x: (i % 6) * 20,
        y: Math.floor(i / 6) * 20,
        width: 16,
        height: 16,
        fills: [{ type: "solid", color: "#3b82f6" }]
      }));
      const frame: FrameElement = {
        id: "blend_frame",
        type: "frame",
        x: 40,
        y: 40,
        width: 140,
        height: 120,
        blendMode: "multiply",
        fills: [{ type: "solid", color: "#ffffff" }],
        children
      };
      const scene = compileRenderScene(makeDoc([frame]), [frame]);
      const mockCanvas = makeMockCanvas(800, 600);
      let mainDrawImageCalls = 0;
      const mainCtx = mockCanvas.getContext("2d");
      mainCtx.drawImage = () => {
        mainDrawImageCalls += 1;
      };

      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas as any);
      renderer.resize(800, 600, 1);
      renderer.setScene(scene);
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

      renderer.setDragPreview(new Set(["blend_frame"]), 12, 18);
      mainDrawImageCalls = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
      expect(mainDrawImageCalls).toBeGreaterThan(0);
      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("swaps JPEG dimensions for EXIF orientation 6, preserves sub-pixel nodes when skipSubpixelCull is true, and triggers cross-cache budget eviction", () => {
    const exifJpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe1, 0x00, 0x22,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00,
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08,
      0x03, 0x00,
      0x04, 0x00,
      0x03, 0x01, 0x11, 0x00
    ]);
    expect(parseImageHeader(exifJpeg)).toEqual({ width: 768, height: 1024 });

    const tiny: RectElement = { id: "tiny_export", type: "rect", x: 0, y: 0, width: 2, height: 2, fills: [{ type: "solid", color: "#000" }] };
    const scene = compileRenderScene(makeDoc([tiny]), [tiny]);
    const exportOps = buildDisplayList(scene, [0], { worldScale: 0.05, skipSubpixelCull: true });
    expect(exportOps.length).toBe(1);

    const budget = new EngineMemoryBudget(200 * 1024 * 1024);
    let tileEvictions = 0;
    let bitmapEvictions = 0;
    budget.registerEvictors(
      () => { tileEvictions += 1; },
      () => { bitmapEvictions += 1; }
    );
    budget.setTileBytes(100 * 1024 * 1024);
    budget.setBitmapBytes(140 * 1024 * 1024);
    expect(tileEvictions).toBe(1);
    expect(bitmapEvictions).toBe(0);
  });

  it("renders atomically without tile cache or stale-tile fallback when directMode is enabled", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = {
      id: "slide_bg",
      type: "rect",
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      fills: [{ type: "solid", color: "#111111" }]
    };
    const s1 = compileRenderScene(makeDoc([r1]), [r1]);
    const r2: RectElement = { ...r1, x: 120 };
    const s2 = compileRenderScene(makeDoc([r2]), [r2]);

    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1920, 1080) as any);
    renderer.resize(1920, 1080, 2);
    renderer.setScene(s1);
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    expect(renderer.getStats().cachedTiles).toBeGreaterThan(0);

    renderer.setDirectMode(true);
    renderer.setScene(s2);
    const needsMoreFrames = renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    const stats = renderer.getStats();
    expect(needsMoreFrames).toBe(false);
    expect(stats.tilesBlitted).toBe(0);
    expect(stats.tilesRasterized).toBe(0);
    expect(stats.cachedTiles).toBe(0);
    renderer.detach();
  });

  it("still renders drag preview excludedIds in directMode", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const r1: RectElement = {
        id: "direct_drag_item",
        type: "rect",
        x: 20,
        y: 20,
        width: 80,
        height: 60,
        fills: [{ type: "solid", color: "#3b82f6" }]
      };
      const scene = compileRenderScene(makeDoc([r1]), [r1]);
      const mockCanvas = makeMockCanvas(400, 300);
      let fillCalls = 0;
      mockCanvas.getContext("2d").fill = () => {
        fillCalls += 1;
      };

      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas as any);
      renderer.resize(400, 300, 1);
      renderer.setDirectMode(true);
      renderer.setScene(scene);
      renderer.setDragPreview(new Set(["direct_drag_item"]), 30, 40);
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
      expect(fillCalls).toBe(1);
      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("downgrades evicted 2K bitmaps to 256px base mips instead of dropping to blank under tight budget", async () => {
    const prevOffscreen = (globalThis as any).OffscreenCanvas;
    const prevCreateBitmap = (globalThis as any).createImageBitmap;
    const prevFetch = (globalThis as any).fetch;
    (globalThis as any).OffscreenCanvas = class BaseMipMockOffscreen {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._inner = makeMockCanvas(w, h);
      }
      getContext() {
        return this._inner.getContext("2d");
      }
      transferToImageBitmap() {
        return { width: this.width, height: this.height, close: () => {} };
      }
    };
    (globalThis as any).fetch = async () => ({
      ok: true,
      blob: async () => new Blob([new Uint8Array(32)])
    });
    (globalThis as any).createImageBitmap = async (_blob: any, opts?: { resizeWidth?: number; resizeHeight?: number }) => ({
      width: opts?.resizeWidth ?? 2048,
      height: opts?.resizeHeight ?? 1536,
      close: () => {}
    });

    try {
      const budget = new EngineMemoryBudget(64 * 1024 * 1024);
      const cache = new BitmapCache(budget);
      for (let i = 0; i < 12; i++) {
        await cache.preload(`https://example.test/img-${i}.png`, 2048);
      }
      expect(cache.getTotalBytes()).toBeLessThanOrEqual(budget.maxBitmapBytes());
      const earlyHit = cache.get("https://example.test/img-0.png", 2048);
      expect(earlyHit).not.toBeNull();
      expect(earlyHit!.tier).toBe(BASE_MIP_TIER);
      expect(earlyHit!.width).toBe(256);
      cache.clear();
    } finally {
      (globalThis as any).OffscreenCanvas = prevOffscreen;
      (globalThis as any).createImageBitmap = prevCreateBitmap;
      (globalThis as any).fetch = prevFetch;
    }
  });

  it("enforces adaptive budget tiers and triggers aux eviction when blur/scratch exceed MAX_AUX_BUDGET_BYTES", () => {
    expect(DESKTOP_MEMORY_BUDGET_BYTES).toBe(288 * 1024 * 1024);
    expect(LOW_MEMORY_BUDGET_BYTES).toBe(128 * 1024 * 1024);
    expect(DIRECT_MODE_MEMORY_BUDGET_BYTES).toBe(96 * 1024 * 1024);
    expect(resolveDefaultMemoryBudgetBytes(true)).toBe(DIRECT_MODE_MEMORY_BUDGET_BYTES);

    const budget = new EngineMemoryBudget(DESKTOP_MEMORY_BUDGET_BYTES);
    expect(budget.maxAuxBytes()).toBe(MAX_AUX_BUDGET_BYTES);

    let auxEvictions = 0;
    budget.registerEvictors(
      () => {},
      () => {},
      () => { auxEvictions += 1; }
    );
    budget.setBlurBytes(30 * 1024 * 1024);
    budget.setScratchBytes(16 * 1024 * 1024);
    expect(auxEvictions).toBe(1);

    budget.setTotalBytes(DIRECT_MODE_MEMORY_BUDGET_BYTES);
    expect(budget.maxAuxBytes()).toBe(24 * 1024 * 1024);
  });

  it("preserves drop-shadow/inner-shadow on large layer-blur, skips large-blur cache for backdrop/glass, and isolates per-renderer blur caches", () => {
    const createdDims: Array<[number, number]> = [];
    const shadowColorsSeen: string[] = [];
    (globalThis as any).OffscreenCanvas = class BlurSpyOffscreen {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        createdDims.push([w, h]);
        this._inner = makeMockCanvas(w, h);
        const innerCtx = this._inner.getContext("2d");
        let _shadowColor = "transparent";
        Object.defineProperty(innerCtx, "shadowColor", {
          get: () => _shadowColor,
          set: (v: string) => {
            _shadowColor = v;
            if (v && v !== "transparent") shadowColorsSeen.push(v);
          }
        });
      }
      getContext() {
        return this._inner.getContext("2d");
      }
    };
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    try {
      const blurWithShadow: RectElement = {
        id: "blur_shadow",
        type: "rect",
        x: 0,
        y: 0,
        width: 1200,
        height: 1200,
        fills: [{ type: "solid", color: "#ff0000" }],
        effects: [
          { type: "layer-blur", blur: 40, enabled: true },
          { type: "drop-shadow", color: "#00000080", offset: { x: 0, y: 10 }, blur: 12, enabled: true },
          { type: "inner-shadow", color: "#ffffff80", offset: { x: 0, y: 2 }, blur: 6, enabled: true }
        ]
      };
      const blurWithBackdrop: RectElement = {
        id: "blur_backdrop",
        type: "rect",
        x: 0,
        y: 0,
        width: 300,
        height: 300,
        fills: [{ type: "solid", color: "#ffffff33" }],
        effects: [
          { type: "layer-blur", blur: 40, enabled: true },
          { type: "backdrop-blur", blur: 20, enabled: true }
        ]
      };
      const scene = compileRenderScene(makeDoc([blurWithShadow, blurWithBackdrop]), [blurWithShadow, blurWithBackdrop]);
      const bitmaps = new BitmapCache();
      const budgetA = new EngineMemoryBudget(DESKTOP_MEMORY_BUDGET_BYTES);
      const cacheA = new LargeBlurCache(budgetA);
      const cacheB = new LargeBlurCache();
      const target = makeMockCanvas(1024, 1024);
      const ctx = target.getContext("2d");

      paintRenderNode(ctx, scene.nodes[0], {
        scene,
        bitmaps,
        blurCache: cacheA,
        targetCanvas: target,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 2
      });
      expect(cacheA.size()).toBe(1);
      expect(cacheA.getTotalBytes()).toBeGreaterThan(0);
      expect(budgetA.getSnapshot().blurBytes).toBe(cacheA.getTotalBytes());
      expect(shadowColorsSeen.length).toBeGreaterThan(0);
      expect(createdDims.some(([w, h]) => w > 512 || h > 512)).toBe(true);
      expect(cacheB.size()).toBe(0);

      paintRenderNode(ctx, scene.nodes[1], {
        scene,
        bitmaps,
        blurCache: cacheB,
        targetCanvas: target,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 1
      });
      expect(cacheB.size()).toBe(0);

      cacheB.clear();
      expect(cacheA.size()).toBe(1);
      cacheA.clear();
      expect(budgetA.getSnapshot().blurBytes).toBe(0);
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("bounds rootSubtreeCache by total node count and preserves it until the last renderer detaches", () => {
    installMockOffscreenCanvas();
    clearRootSubtreeCache();
    const dummySpatial = new SpatialIndex(0, new Float64Array(0), new Float64Array(0), new Float64Array(0), new Float64Array(0));
    for (let i = 0; i < 4; i++) {
      const el: RectElement = { id: `big_root_${i}`, type: "rect", x: 0, y: 0, width: 10, height: 10 };
      setCachedRootSubtree(el, {
        envKey: "k",
        hasInstance: false,
        hasStyleRef: false,
        stylesRef: null,
        masterDeps: [],
        assetDeps: [],
        nodes: new Array(25_000),
        localSpatial: dummySpatial,
        textRects: [],
        assetRects: [],
        minX: 0,
        minY: 0,
        maxX: 10,
        maxY: 10
      });
    }
    const stats = getRootSubtreeCacheStats();
    expect(stats.nodes).toBeLessThanOrEqual(60_000);
    expect(stats.roots).toBe(2);

    const r1 = new CanvasRenderer();
    const r2 = new CanvasRenderer();
    r1.attach(makeMockCanvas(200, 200) as any);
    r2.attach(makeMockCanvas(200, 200) as any);
    r1.detach();
    expect(getRootSubtreeCacheStats().roots).toBe(2);
    r2.detach();
    expect(getRootSubtreeCacheStats().roots).toBe(0);
  });

  it("parses WebP VP8/VP8L, big-endian EXIF orientation, and rejects truncated headers", () => {
    const vp8 = new Uint8Array(30);
    vp8.set([0x52, 0x49, 0x46, 0x46], 0);
    vp8.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20], 8);
    vp8.set([0x9d, 0x01, 0x2a], 23);
    vp8[26] = 0x80;
    vp8[27] = 0x02;
    vp8[28] = 0xe0;
    vp8[29] = 0x01;
    expect(parseImageHeader(vp8)).toEqual({ width: 640, height: 480 });

    const vp8l = new Uint8Array(30);
    vp8l.set([0x52, 0x49, 0x46, 0x46], 0);
    vp8l.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c], 8);
    vp8l[20] = 0x2f;
    const wM1 = 800 - 1;
    const hM1 = 600 - 1;
    const packed = (wM1 & 0x3fff) | ((hM1 & 0x3fff) << 14);
    vp8l[21] = packed & 0xff;
    vp8l[22] = (packed >> 8) & 0xff;
    vp8l[23] = (packed >> 16) & 0xff;
    vp8l[24] = (packed >> 24) & 0xff;
    expect(parseImageHeader(vp8l)).toEqual({ width: 800, height: 600 });

    const bigEndianExifJpeg = new Uint8Array([
      0xff, 0xd8,
      0xff, 0xe1, 0x00, 0x22,
      0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
      0x00, 0x01,
      0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x0b, 0x08,
      0x02, 0x00,
      0x04, 0x00,
      0x03, 0x01, 0x11, 0x00
    ]);
    expect(parseImageHeader(bigEndianExifJpeg)).toEqual({ width: 512, height: 1024 });

    expect(parseImageHeader(vp8.slice(0, 20))).toBeNull();
    expect(parseImageHeader(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x05]))).toBeNull();
  });

  it("enforces combined aux budget, scales floors strictly under tight budgets, and rejects single oversized root in rootSubtreeCache", () => {
    const budget = new EngineMemoryBudget(DIRECT_MODE_MEMORY_BUDGET_BYTES);
    expect(budget.maxAuxBytes()).toBe(24 * 1024 * 1024);
    budget.setSnapshotBytes(16 * 1024 * 1024);
    expect(budget.maxBlurBytes()).toBe(6 * 1024 * 1024);

    const blurCache = new LargeBlurCache(budget);
    const dummyCanvas = makeMockCanvas(1024, 1024);
    for (let i = 0; i < 4; i++) {
      blurCache.set(`n_${i}`, {
        canvas: dummyCanvas,
        sig: `s_${i}`,
        pad: 10,
        totalW: 1024,
        totalH: 1024,
        bufW: 1024,
        bufH: 1024,
        bytes: 4 * 1024 * 1024
      });
    }
    expect(blurCache.getTotalBytes()).toBeLessThanOrEqual(8 * 1024 * 1024);
    expect(budget.getAuxBytes()).toBeLessThanOrEqual(budget.maxAuxBytes());

    expect(budget.maxBitmapBytes() + budget.getAuxBytes()).toBeLessThanOrEqual(DIRECT_MODE_MEMORY_BUDGET_BYTES);

    const lowMem = new EngineMemoryBudget(LOW_MEMORY_BUDGET_BYTES);
    lowMem.setBlurBytes(32 * 1024 * 1024);
    lowMem.setTileBytes(40 * 1024 * 1024);
    expect(lowMem.maxBitmapBytes() + 40 * 1024 * 1024 + lowMem.getAuxBytes()).toBeLessThanOrEqual(LOW_MEMORY_BUDGET_BYTES);

    clearRootSubtreeCache();
    const dummySpatial = new SpatialIndex(0, new Float64Array(0), new Float64Array(0), new Float64Array(0), new Float64Array(0));
    const giant: RectElement = { id: "giant_root", type: "rect", x: 0, y: 0, width: 10, height: 10 };
    setCachedRootSubtree(giant, {
      envKey: "k",
      hasInstance: false,
      hasStyleRef: false,
      stylesRef: null,
      masterDeps: [],
      assetDeps: [],
      nodes: new Array(70_000),
      localSpatial: dummySpatial,
      textRects: [],
      assetRects: [],
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 10
    });
    expect(getRootSubtreeCacheStats()).toEqual({ roots: 0, nodes: 0 });
  });

  it("preserves shadows on huge nodes in paintLargeLayerBlur when effScale < LOW_LOD_EFFECT_SCALE and in low-zoom directMode", () => {
    const shadowColorsSeen: string[] = [];
    const installShadowSpy = (ctx: any) => {
      let _shadowColor = "transparent";
      Object.defineProperty(ctx, "shadowColor", {
        get: () => _shadowColor,
        set: (v: string) => {
          _shadowColor = v;
          if (v && v !== "transparent") shadowColorsSeen.push(v);
        }
      });
    };
    (globalThis as any).OffscreenCanvas = class HugeBlurSpyOffscreen {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._inner = makeMockCanvas(w, h);
        installShadowSpy(this._inner.getContext("2d"));
      }
      getContext() {
        return this._inner.getContext("2d");
      }
    };
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    try {
      const hugeNode: RectElement = {
        id: "huge_blur_shadow",
        type: "rect",
        x: 0,
        y: 0,
        width: 4000,
        height: 4000,
        fills: [{ type: "solid", color: "#3b82f6" }],
        effects: [
          { type: "layer-blur", blur: 40, enabled: true },
          { type: "drop-shadow", color: "#00000099", offset: { x: 0, y: 20 }, blur: 24, enabled: true }
        ]
      };
      const scene = compileRenderScene(makeDoc([hugeNode]), [hugeNode]);
      const bitmaps = new BitmapCache();
      const target = makeMockCanvas(1024, 1024);
      paintRenderNode(target.getContext("2d"), scene.nodes[0], {
        scene,
        bitmaps,
        targetCanvas: target,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 1
      });
      expect(shadowColorsSeen.length).toBeGreaterThan(0);

      shadowColorsSeen.length = 0;
      const slideCard: RectElement = {
        id: "low_zoom_direct_shadow",
        type: "rect",
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        fills: [{ type: "solid", color: "#111111" }],
        effects: [{ type: "drop-shadow", color: "#00000088", offset: { x: 0, y: 12 }, blur: 20, enabled: true }]
      };
      const slideScene = compileRenderScene(makeDoc([slideCard]), [slideCard]);
      const mainCanvas = makeMockCanvas(640, 360);
      installShadowSpy(mainCanvas.getContext("2d"));
      const renderer = new CanvasRenderer();
      renderer.attach(mainCanvas as any);
      renderer.resize(640, 360, 1);
      renderer.setDirectMode(true);
      renderer.setScene(slideScene);
      renderer.render({ panX: 0, panY: 0, zoom: 0.2 }, false);
      expect(shadowColorsSeen.length).toBeGreaterThan(0);
      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("ignores in-flight BitmapCache decodes that finish after clear()", async () => {
    const prevCreateBitmap = (globalThis as any).createImageBitmap;
    const prevFetch = (globalThis as any).fetch;
    let resolveDecode!: (bm: any) => void;
    let closedLateBitmap = false;
    (globalThis as any).fetch = async () => ({
      ok: true,
      blob: async () => new Blob([new Uint8Array(16)])
    });
    (globalThis as any).createImageBitmap = () =>
      new Promise((resolve) => {
        resolveDecode = resolve;
      });
    try {
      const budget = new EngineMemoryBudget(DESKTOP_MEMORY_BUDGET_BYTES);
      const cache = new BitmapCache(budget);
      const pending = cache.preload("https://example.test/late.png", 512);
      await new Promise((r) => setTimeout(r, 10));
      cache.clear();
      resolveDecode({
        width: 512,
        height: 512,
        close: () => {
          closedLateBitmap = true;
        }
      });
      await pending;
      expect(closedLateBitmap).toBe(true);
      expect(cache.getTotalBytes()).toBe(0);
      expect(budget.getSnapshot().bitmapBytes).toBe(0);
    } finally {
      (globalThis as any).createImageBitmap = prevCreateBitmap;
      (globalThis as any).fetch = prevFetch;
    }
  });

  it("enforces tiltSurfaceCache 24 MiB cap with true LRU hit refresh", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    try {
      releaseGroupScratchSurfaces();
      const makeTiltedFrame = (id: string): FrameElement => ({
        id,
        type: "frame",
        x: 0,
        y: 0,
        width: 1000,
        height: 1000,
        rotateX: 15,
        fills: [{ type: "solid", color: "#3b82f6" }],
        children: [{ id: `${id}_c`, type: "rect", x: 10, y: 10, width: 100, height: 100, fills: [{ type: "solid", color: "#fff" }] }]
      } as unknown as FrameElement);

      const frames = Array.from({ length: 8 }, (_, i) => makeTiltedFrame(`tilt_${i}`));
      const scene = compileRenderScene(makeDoc(frames), frames);
      const bitmaps = new BitmapCache();
      const target = makeMockCanvas(1200, 1200);
      const ctx = target.getContext("2d");
      const paintTilt = (idx: number) => {
        const n = scene.byId.get(`tilt_${idx}`)!;
        const indices = Array.from({ length: n.subtreeEndIndex - n.index + 1 }, (_, k) => n.index + k);
        paintNodeList(ctx, indices, {
          scene,
          bitmaps,
          targetCanvas: target,
          tileOriginX: 0,
          tileOriginY: 0,
          worldScale: 1
        });
      };

      paintTilt(0);
      paintTilt(1);
      paintTilt(2);
      paintTilt(0);
      expect(getTiltCacheStats().keys.slice(-1)[0]).toBe("tilt_0");

      for (let i = 3; i < 8; i++) paintTilt(i);
      const stats = getTiltCacheStats();
      expect(stats.bytes).toBeLessThanOrEqual(24 * 1024 * 1024);
      expect(stats.keys).not.toContain("tilt_1");
      releaseGroupScratchSurfaces();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("paints every child into a tilted surface even when the tile hit list names only some", () => {
    releaseGroupScratchSurfaces();
    const prevOffscreen = (globalThis as any).OffscreenCanvas;
    const prevPath = (globalThis as any).Path2D;
    const painted: string[] = [];
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    (globalThis as any).OffscreenCanvas = class {
      width: number;
      height: number;
      private _ctx: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        const inner = makeMockCanvas(w, h);
        const ctx = inner.getContext("2d");
        ctx.fill = function (this: any) {
          painted.push(String(this.fillStyle));
        };
        ctx.fillRect = function (this: any) {
          painted.push(String(this.fillStyle));
        };
        this._ctx = ctx;
      }
      getContext() {
        return this._ctx;
      }
    };
    try {
      const frame = {
        id: "tilt_subset_frame",
        type: "frame",
        x: 0,
        y: 0,
        width: 900,
        height: 400,
        rotateY: 40,
        perspective: 800,
        fills: [{ type: "solid", color: "#111111" }],
        children: [
          { id: "tilt_subset_a", type: "rect", x: 20, y: 20, width: 200, height: 300, fills: [{ type: "solid", color: "#ff0000" }] },
          { id: "tilt_subset_b", type: "rect", x: 650, y: 20, width: 200, height: 300, fills: [{ type: "solid", color: "#0000ff" }] }
        ]
      } as unknown as FrameElement;
      const scene = compileRenderScene(makeDoc([frame]), [frame]);
      const root = scene.byId.get("tilt_subset_frame")!;
      const childA = scene.byId.get("tilt_subset_a")!;
      const target = makeMockCanvas(1024, 1024);
      const ctx = target.getContext("2d");
      paintNodeList(ctx, [root.index, childA.index], {
        scene,
        bitmaps: new BitmapCache(),
        targetCanvas: target,
        tileOriginX: 0,
        tileOriginY: 0,
        worldScale: 1
      });
      expect(painted).toContain("#ff0000");
      expect(painted).toContain("#0000ff");
    } finally {
      (globalThis as any).OffscreenCanvas = prevOffscreen;
      (globalThis as any).Path2D = prevPath;
      releaseGroupScratchSurfaces();
    }
  });

  it("splits shared scratch bytes across active renderers and preserves layerPool when blur hits aux cap", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    try {
      releaseGroupScratchSurfaces();
      const groupFrame: FrameElement = {
        id: "group_opacity",
        type: "frame",
        x: 0,
        y: 0,
        width: 500,
        height: 500,
        opacity: 0.8,
        fills: [{ type: "solid", color: "#2563eb" }],
        children: [{ id: "group_child", type: "rect", x: 20, y: 20, width: 100, height: 100, fills: [{ type: "solid", color: "#fff" }] }]
      };
      const scene = compileRenderScene(makeDoc([groupFrame]), [groupFrame]);

      const r1 = new CanvasRenderer();
      const r2 = new CanvasRenderer();
      r1.attach(makeMockCanvas(600, 600) as any);
      r2.attach(makeMockCanvas(600, 600) as any);
      r1.resize(600, 600, 1);
      r2.resize(600, 600, 1);
      r1.setDirectMode(true);
      r2.setDirectMode(true);
      r1.setScene(scene);
      r2.setScene(scene);

      r1.render({ panX: 0, panY: 0, zoom: 1 }, false);
      const totalScratch = getGroupScratchBytes();
      expect(totalScratch).toBeGreaterThan(0);
      const expectedHalf = Math.ceil(totalScratch / 2);
      expect((r1 as any).memoryBudget.getSnapshot().scratchBytes).toBe(expectedHalf);
      expect((r2 as any).memoryBudget.getSnapshot().scratchBytes).toBe(expectedHalf);

      r2.detach();
      expect((r1 as any).memoryBudget.getSnapshot().scratchBytes).toBe(totalScratch);

      const blurCache: LargeBlurCache = (r1 as any).blurCache;
      const dummyCanvas = makeMockCanvas(1024, 1024);
      for (let i = 0; i < 8; i++) {
        blurCache.set(`blur_cap_${i}`, {
          canvas: dummyCanvas,
          sig: `sig_${i}`,
          pad: 10,
          totalW: 1024,
          totalH: 1024,
          bufW: 1024,
          bufH: 1024,
          bytes: 4 * 1024 * 1024
        });
      }
      r1.render({ panX: 0, panY: 0, zoom: 1 }, false);
      const snap = (r1 as any).memoryBudget.getSnapshot();
      expect(snap.auxBytes).toBeLessThanOrEqual((r1 as any).memoryBudget.maxAuxBytes());
      expect(getGroupScratchBytes()).toBeGreaterThan(0);
      r1.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("caches blurred and masked group layers at full Retina resolution across tiles without caching large non-blurred containers", () => {
    let conicCalls = 0;
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      rect() {}
      addPath() {}
      constructor(_d?: string) {}
    };
    (globalThis as any).OffscreenCanvas = class HaloSpyOffscreen {
      width: number;
      height: number;
      private _inner: any;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        this._inner = makeMockCanvas(w, h);
        const ctx = this._inner.getContext("2d");
        ctx.createConicGradient = () => {
          conicCalls += 1;
          return { addColorStop: () => {} };
        };
      }
      getContext() {
        return this._inner.getContext("2d");
      }
    };

    try {
      const halo: FrameElement = {
        id: "halo_upper",
        type: "frame",
        name: "halo-upper",
        x: 0,
        y: 0,
        width: 880,
        height: 880,
        effects: [{ type: "layer-blur", blur: 3.5, enabled: true }],
        children: [
          {
            id: "halo_mask",
            type: "rect",
            name: "mask",
            x: 0,
            y: 0,
            width: 880,
            height: 880,
            isMask: true,
            fills: [
              {
                type: "radial-gradient",
                stops: [
                  { offset: 0, color: "#00000000" },
                  { offset: 0.6, color: "#000000ff" },
                  { offset: 1, color: "#00000000" }
                ]
              }
            ]
          } as unknown as RectElement,
          {
            id: "halo_conic",
            type: "rect",
            name: "inner",
            x: 0,
            y: 0,
            width: 880,
            height: 880,
            fills: [
              {
                type: "angular-gradient",
                stops: [
                  { offset: 0, color: "#9eb8dc00" },
                  { offset: 0.5, color: "#9eb8dcff" },
                  { offset: 1, color: "#9eb8dc00" }
                ]
              }
            ]
          } as unknown as RectElement
        ]
      };
      const stage: FrameElement = {
        id: "stage_root",
        type: "frame",
        name: "stage",
        x: 0,
        y: 0,
        width: 1200,
        height: 893,
        effects: [{ type: "drop-shadow", color: "#00000044", offset: { x: 0, y: 12 }, blur: 24, enabled: true }],
        children: [halo]
      };
      const scene = compileRenderScene(makeDoc([stage]), [stage]);
      const tileCache = new TileCache();
      const bitmaps = new BitmapCache();
      const blurCache = new LargeBlurCache();
      const { tiles } = visibleTilesForViewport(0, 0, 1, 900, 900, 2, 0);
      expect(tiles.length).toBeGreaterThanOrEqual(4);

      tileCache.rasterizeBudgeted(scene, bitmaps, tiles, 500, "#000000", undefined, false, blurCache);
      expect(blurCache.size()).toBe(1);
      expect(conicCalls).toBe(1);

      tileCache.clear();
      blurCache.clear();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("invalidates previous page tiles on page switch instead of blitting stale old-page tiles", () => {
    installMockOffscreenCanvas();
    const p1Rect: RectElement = { id: "p1_r", type: "rect", x: 10, y: 10, width: 200, height: 200, fills: [{ type: "solid", color: "#ef4444" }] };
    const p2Rect: RectElement = { id: "p2_r", type: "rect", x: 10, y: 10, width: 200, height: 200, fills: [{ type: "solid", color: "#3b82f6" }] };
    const s1 = compileRenderScene(makeDoc([p1Rect]), [p1Rect]);
    const s2 = compileRenderScene(makeDoc([p2Rect]), [p2Rect]);

    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1024, 768) as any);
    renderer.resize(1024, 768, 1);
    renderer.setScene(s1, "page-1");
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    expect(renderer.getStats().cachedTiles).toBeGreaterThan(0);

    renderer.setScene(s2, "page-2");
    expect((renderer as any).tiles.size()).toBe(0);
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    const stats = renderer.getStats();
    expect(stats.tilesFallback).toBe(0);
    expect(stats.tilesBlitted).toBeGreaterThan(0);
    renderer.detach();
  });

  it("does not defer gesture rasterization for partial descendant coverage and paints ancestor fallback underneath", () => {
    installMockOffscreenCanvas();
    const r1: RectElement = { id: "z_r1", type: "rect", x: 10, y: 10, width: 400, height: 400, fills: [{ type: "solid", color: "#22c55e" }] };
    const scene = compileRenderScene(makeDoc([r1]), [r1]);
    const cache = new TileCache();
    const bitmaps = new BitmapCache();

    cache.rasterizeBudgeted(scene, bitmaps, [{ lod: 0, tx: 0, ty: 0, key: tileKey(0, 0, 0) }], 100, "#ffffff");
    const partial = cache.findDescendantFallbacks(-1, 0, 0);
    expect(partial.hits.length).toBe(1);
    expect(partial.complete).toBe(false);

    const gestureRes = cache.rasterizeBudgeted(
      scene,
      bitmaps,
      [{ lod: -1, tx: 0, ty: 0, key: tileKey(-1, 0, 0) }],
      100,
      "#ffffff",
      undefined,
      true
    );
    expect(gestureRes.rasterized).toBe(1);
    expect(cache.get(tileKey(-1, 0, 0), scene.revision)).not.toBeNull();
    cache.clear();
  });

  it("isolates non-clip gradient masks on the masked container and computes opaque sub-rect", () => {
    const maskRect: RectElement = {
      id: "grad_mask",
      type: "rect",
      x: 0,
      y: 0,
      width: 400,
      height: 500,
      isMask: true,
      fills: [
        {
          type: "linear-gradient",
          from: "#000000",
          to: "#00000000",
          angle: 180,
          stops: [
            { color: "#000000", offset: 0 },
            { color: "#000000", offset: 0.7 },
            { color: "#00000000", offset: 1 }
          ]
        }
      ]
    };
    const childLeaf: RectElement = {
      id: "masked_leaf",
      type: "rect",
      x: 20,
      y: 20,
      width: 100,
      height: 100,
      fills: [{ type: "solid", color: "#3b82f6" }]
    };
    const maskedContainer: FrameElement = {
      id: "masked_container",
      type: "frame",
      x: 0,
      y: 0,
      width: 400,
      height: 500,
      children: [childLeaf]
    };
    const host: FrameElement = {
      id: "mask_host",
      type: "frame",
      x: 0,
      y: 0,
      width: 400,
      height: 500,
      children: [maskRect, maskedContainer]
    };
    const scene = compileRenderScene(makeDoc([host]), [host]);
    const cNode = scene.byId.get("masked_container")!;
    expect(cNode.needsGroupLayer).toBe(true);
    expect(cNode.masks.length).toBe(1);
    expect(cNode.masks[0].isSimpleClip).toBe(false);
    expect(cNode.masks[0].opaqueRect).toEqual({ minX: 0, minY: 0, maxX: 400, maxY: 350 });
  });

  it("clamps paint bounds of clipped descendants with huge drop-shadow spread to ancestor clip bounds", () => {
    const spotlight: FrameElement = {
      id: "spotlight",
      type: "frame",
      x: 50,
      y: 50,
      width: 100,
      height: 60,
      effects: [{ type: "drop-shadow", color: "rgba(0,0,0,0.5)", offset: { x: 0, y: 0 }, blur: 0, spread: 9999, enabled: true }],
      children: [{ id: "sp_child", type: "rect", x: 10, y: 10, width: 20, height: 20, fills: [{ type: "solid", color: "#fff" }] }]
    };
    const clipParent: FrameElement = {
      id: "clip_parent",
      type: "frame",
      x: 0,
      y: 0,
      width: 300,
      height: 200,
      overflow: "hidden",
      children: [spotlight]
    };
    const scene = compileRenderScene(makeDoc([clipParent]), [clipParent]);
    const spNode = scene.byId.get("spotlight")!;
    expect(spNode.paintMinX).toBeGreaterThanOrEqual(0);
    expect(spNode.paintMinY).toBeGreaterThanOrEqual(0);
    expect(spNode.paintMaxX).toBeLessThanOrEqual(300);
    expect(spNode.paintMaxY).toBeLessThanOrEqual(200);
    expect(scene.totalMaxX - scene.totalMinX).toBeLessThan(320);
    expect(scene.totalMaxY - scene.totalMinY).toBeLessThan(220);
  });

  it("evicts dirty off-LOD tiles on delete/move so zooming never shows ghosts of old layers", () => {
    installMockOffscreenCanvas();
    const bg: RectElement = { id: "bg", type: "rect", x: 0, y: 0, width: 1200, height: 800, fills: [{ type: "solid", color: "#ffffff" }] };
    const target: RectElement = { id: "victim", type: "rect", x: 100, y: 100, width: 120, height: 120, fills: [{ type: "solid", color: "#ff0000" }] };

    const s1 = compileRenderScene(makeDoc([bg, target]), [bg, target]);
    const renderer = new CanvasRenderer();
    renderer.attach(makeMockCanvas(1024, 768) as any);
    renderer.resize(1024, 768, 1);
    renderer.setScene(s1, "p1");

    // Populate tiles at lod = -1 (zoom 0.5), lod = 0 (zoom 1), and lod = 1 (zoom 2)
    renderer.render({ panX: 0, panY: 0, zoom: 0.5 }, false);
    renderer.render({ panX: 0, panY: 0, zoom: 2 }, false);
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

    const tiles: TileCache = (renderer as any).tiles;
    expect(tiles.getStale(tileKey(-1, 0, 0))).not.toBeNull();
    expect(tiles.getStale(tileKey(0, 0, 0))).not.toBeNull();
    expect(tiles.getStale(tileKey(1, 0, 0))).not.toBeNull();

    // Delete `victim` while at lod = 0
    const s2 = compileRenderScene(makeDoc([bg]), [bg]);
    renderer.setScene(s2, "p1");

    // Off-LOD dirty tiles (-1 and +1) MUST be evicted immediately, not left stale as ghosts
    expect(tiles.getStale(tileKey(-1, 0, 0))).toBeNull();
    expect(tiles.getStale(tileKey(1, 0, 0))).toBeNull();
    // Active LOD (0) stays stale until re-rasterized on next render
    expect(tiles.get(tileKey(0, 0, 0), s2.revision)).toBeNull();
    expect(tiles.getStale(tileKey(0, 0, 0))).not.toBeNull();

    // Re-render at lod = 0 so active LOD refreshes cleanly
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    expect(tiles.get(tileKey(0, 0, 0), s2.revision)).not.toBeNull();

    // Now move a new rect and immediately zoom away before active LOD re-rasterizes
    const mover1: RectElement = { id: "mover", type: "rect", x: 100, y: 100, width: 100, height: 100, fills: [{ type: "solid", color: "#00ff00" }] };
    const s3 = compileRenderScene(makeDoc([bg, mover1]), [bg, mover1]);
    renderer.setScene(s3, "p1");
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
    renderer.render({ panX: 0, panY: 0, zoom: 2 }, false);
    renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

    const mover2: RectElement = { ...mover1, x: 700, y: 100 };
    const s4 = compileRenderScene(makeDoc([bg, mover2]), [bg, mover2]);
    renderer.setScene(s4, "p1");

    // Immediately zoom to lod = 1 BEFORE rendering lod = 0: stale lod = 0 tile must be pruned
    renderer.render({ panX: 0, panY: 0, zoom: 2 }, true);
    expect(tiles.getStale(tileKey(0, 0, 0))).toBeNull();

    renderer.detach();
  });

  it("keeps overlapping foreground layers visible when resizing an excluded background layer", () => {
    installMockOffscreenCanvas();
    const prevPath = (globalThis as any).Path2D;
    (globalThis as any).Path2D = class {
      constructor(_d?: string) {}
    };
    try {
      const bg: RectElement = {
        id: "bg",
        type: "rect",
        x: 0,
        y: 0,
        width: 200,
        height: 200,
        fills: [{ type: "solid", color: "#0e0f12" }]
      };
      const fg: RectElement = {
        id: "fg",
        type: "rect",
        x: 40,
        y: 40,
        width: 80,
        height: 80,
        fills: [{ type: "solid", color: "#e8a33d" }]
      };
      const frame: FrameElement = {
        id: "frame",
        type: "frame",
        x: 0,
        y: 0,
        width: 300,
        height: 300,
        fills: [{ type: "solid", color: "#ffffff" }],
        children: [bg, fg]
      };
      const s1 = compileRenderScene(makeDoc([frame]), [frame]);
      expect(hasVisibleNodeAboveExcluded(s1, new Set(["bg"]))).toBe(true);
      expect(hasVisibleNodeAboveExcluded(s1, new Set(["fg"]))).toBe(false);
      expect(hasVisibleNodeAboveExcluded(s1, new Set(["frame", "bg", "fg"]))).toBe(false);

      const mockCanvas = makeMockCanvas(400, 400);
      const paintedFills: string[] = [];
      const mainCtx = mockCanvas.getContext("2d");
      mainCtx.fill = function () {
        paintedFills.push(String(this.fillStyle));
      };

      const renderer = new CanvasRenderer();
      renderer.attach(mockCanvas as any);
      renderer.resize(400, 400, 1);
      renderer.setScene(s1, "p1");
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);

      renderer.setExcludedIds(new Set(["bg"]));
      const resizedBg: RectElement = { ...bg, width: 260 };
      const s2 = compileRenderScene(makeDoc([{ ...frame, children: [resizedBg, fg] }]), [
        { ...frame, children: [resizedBg, fg] }
      ]);
      renderer.setScene(s2, "p1");
      paintedFills.length = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);

      const bgIdx = paintedFills.indexOf("#0e0f12");
      const fgIdx = paintedFills.indexOf("#e8a33d");
      expect(bgIdx).toBeGreaterThanOrEqual(0);
      expect(fgIdx).toBeGreaterThan(bgIdx);

      renderer.setDirectMode(true);
      paintedFills.length = 0;
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, true);
      expect(paintedFills.indexOf("#e8a33d")).toBeGreaterThan(paintedFills.indexOf("#0e0f12"));

      renderer.setDirectMode(false);
      renderer.setExcludedIds(null);
      renderer.render({ panX: 0, panY: 0, zoom: 1 }, false);
      expect(renderer.getStats().tilesBlitted).toBeGreaterThan(0);

      renderer.detach();
    } finally {
      (globalThis as any).Path2D = prevPath;
    }
  });

  it("detects overlap dynamically when an excluded layer is shifted underneath a higher layer", () => {
    const lower: RectElement = {
      id: "lower",
      type: "rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      fills: [{ type: "solid", color: "#0e0f12" }]
    };
    const upper: RectElement = {
      id: "upper",
      type: "rect",
      x: 100,
      y: 0,
      width: 50,
      height: 50,
      fills: [{ type: "solid", color: "#e8a33d" }]
    };
    const scene = compileRenderScene(makeDoc([lower, upper]), [lower, upper]);
    expect(hasVisibleNodeAboveExcluded(scene, new Set(["lower"]), null, 0, 0)).toBe(false);
    expect(hasVisibleNodeAboveExcluded(scene, new Set(["lower"]), null, 80, 0)).toBe(true);
    expect(hasVisibleNodeAboveExcluded(scene, new Set(["lower"]), new Set(["upper"]), 80, 0)).toBe(false);
  });
});
