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
import { BitmapCache } from "../src/core/engine/bitmap-cache";
import { TileCache } from "../src/core/engine/tile-cache";
import { CanvasRenderer } from "../src/core/engine/canvas-renderer";
import { publishCamera, subscribeCamera } from "../src/core/engine/camera-bus";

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
    expect(descendants.length).toBeGreaterThan(0);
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
});
