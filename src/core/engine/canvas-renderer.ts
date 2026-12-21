import { BitmapCache } from "./bitmap-cache";
import { paintRenderNode } from "./canvas2d-painter";
import { hitTestElement, hitTestScene, type HitTestOptions } from "./hit-test";
import { diffSceneDirtyRects, type RenderNode, type RenderScene } from "./scene-graph";
import { TileCache } from "./tile-cache";
import { TILE_PX, tileWorldBounds, visibleTilesForViewport } from "./tile-key";
import type { DesignElement } from "../dsl/types";

export interface CameraState {
  panX: number;
  panY: number;
  zoom: number;
}

export interface FrameStats {
  lastFrameMs: number;
  tilesBlitted: number;
  tilesFallback: number;
  tilesRasterized: number;
  tilesRemaining: number;
  cachedTiles: number;
  nodeCount: number;
}

export interface RenderBackend {
  attach(canvas: HTMLCanvasElement): void;
  detach(): void;
  resize(width: number, height: number, dpr: number): void;
  setBackground(color: string): void;
  setScene(scene: RenderScene): void;
  setExcludedIds(ids: ReadonlySet<string> | null): void;
  setHiddenIds(ids: ReadonlySet<string> | null): void;
  render(camera: CameraState, isGesturing: boolean): boolean;
  hitTest(worldX: number, worldY: number, options?: HitTestOptions): DesignElement | null;
  hitTestNode(worldX: number, worldY: number, options?: HitTestOptions): RenderNode | null;
  onAsyncUpdate(listener: () => void): () => void;
  getStats(): FrameStats;
}

const GESTURE_RASTER_BUDGET_MS = 4;
const IDLE_RASTER_BUDGET_MS = 10;

export class CanvasRenderer implements RenderBackend {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly tiles = new TileCache();
  private readonly bitmaps = new BitmapCache();
  private readonly asyncListeners = new Set<() => void>();
  private scene: RenderScene | null = null;
  private excludedIds: ReadonlySet<string> | null = null;
  private hiddenIds: ReadonlySet<string> | null = null;
  private backgroundColor = "#f5f5f5";
  private viewWidth = 1;
  private viewHeight = 1;
  private dpr = 1;
  private unsubBitmaps: (() => void) | null = null;
  private stats: FrameStats = {
    lastFrameMs: 0,
    tilesBlitted: 0,
    tilesFallback: 0,
    tilesRasterized: 0,
    tilesRemaining: 0,
    cachedTiles: 0,
    nodeCount: 0
  };

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.unsubBitmaps?.();
    this.unsubBitmaps = this.bitmaps.onReady(() => {
      this.tiles.markAllStale();
      for (const listener of this.asyncListeners) listener();
    });
  }

  detach(): void {
    this.unsubBitmaps?.();
    this.unsubBitmaps = null;
    this.tiles.clear();
    this.bitmaps.clear();
    this.canvas = null;
    this.ctx = null;
  }

  resize(width: number, height: number, dpr: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const safeDpr = Math.max(1, Math.min(3, dpr || 1));
    if (this.viewWidth === w && this.viewHeight === h && this.dpr === safeDpr) return;
    this.viewWidth = w;
    this.viewHeight = h;
    this.dpr = safeDpr;
    if (this.canvas) {
      const pw = Math.round(w * safeDpr);
      const ph = Math.round(h * safeDpr);
      if (this.canvas.width !== pw) this.canvas.width = pw;
      if (this.canvas.height !== ph) this.canvas.height = ph;
    }
  }

  setBackground(color: string): void {
    if (this.backgroundColor === color) return;
    this.backgroundColor = color;
    this.tiles.markAllStale();
  }

  setScene(scene: RenderScene): void {
    const prev = this.scene;
    if (prev === scene) return;
    if (!prev) {
      this.tiles.invalidateAll();
    } else {
      const dirty = diffSceneDirtyRects(prev, scene);
      if (!dirty) {
        this.tiles.markAllStale();
      } else if (dirty.length > 0) {
        this.tiles.markRectsStale(dirty);
        this.tiles.stampRevision(scene.revision);
      } else {
        this.tiles.stampRevision(scene.revision);
      }
    }
    this.scene = scene;
    this.stats.nodeCount = scene.nodes.length;
  }

  setExcludedIds(ids: ReadonlySet<string> | null): void {
    if (setsEqual(this.excludedIds, ids)) return;
    this.markIdsStale(this.excludedIds);
    this.excludedIds = ids && ids.size > 0 ? new Set(ids) : null;
    this.markIdsStale(this.excludedIds);
  }

  setHiddenIds(ids: ReadonlySet<string> | null): void {
    if (setsEqual(this.hiddenIds, ids)) return;
    this.markIdsStale(this.hiddenIds);
    this.hiddenIds = ids && ids.size > 0 ? new Set(ids) : null;
    this.markIdsStale(this.hiddenIds);
  }

  private markIdsStale(ids: ReadonlySet<string> | null): void {
    if (!ids || ids.size === 0 || !this.scene) return;
    const rects: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
    for (const id of ids) {
      const node = this.scene.byId.get(id);
      if (node) {
        rects.push({
          minX: node.paintMinX,
          minY: node.paintMinY,
          maxX: node.paintMaxX,
          maxY: node.paintMaxY
        });
      }
    }
    if (rects.length > 0) this.tiles.markRectsStale(rects);
  }

  onAsyncUpdate(listener: () => void): () => void {
    this.asyncListeners.add(listener);
    return () => this.asyncListeners.delete(listener);
  }

  render(camera: CameraState, isGesturing: boolean): boolean {
    const ctx = this.ctx;
    const canvas = this.canvas;
    const scene = this.scene;
    if (!ctx || !canvas || !scene) return false;

    const t0 = nowMs();
    const { panX, panY, zoom } = camera;
    const dpr = this.dpr;

    const { tiles: visibleCoords } = visibleTilesForViewport(
      panX,
      panY,
      zoom,
      this.viewWidth,
      this.viewHeight,
      dpr,
      isGesturing ? 0 : 1
    );

    const skipInTiles = mergeIdSets(this.excludedIds, this.hiddenIds);
    const budget = isGesturing ? GESTURE_RASTER_BUDGET_MS : IDLE_RASTER_BUDGET_MS;
    const { rasterized, remaining } = this.tiles.rasterizeBudgeted(
      scene,
      this.bitmaps,
      visibleCoords,
      budget,
      this.backgroundColor,
      skipInTiles ?? undefined
    );

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.fillStyle = this.backgroundColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = isGesturing ? "low" : "medium";

    let blitted = 0;
    let fallback = 0;

    for (let i = 0; i < visibleCoords.length; i++) {
      const coord = visibleCoords[i];
      const wb = tileWorldBounds(coord.lod, coord.tx, coord.ty);
      const dx = (wb.x * zoom + panX) * dpr;
      const dy = (wb.y * zoom + panY) * dpr;
      const dw = wb.size * zoom * dpr;
      const dh = wb.size * zoom * dpr;

      const tile = this.tiles.get(coord.key, scene.revision);
      if (tile) {
        if (!tile.empty) {
          ctx.drawImage(tile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, dx, dy, dw + 0.5, dh + 0.5);
        }
        blitted += 1;
        continue;
      }

      const staleTile = this.tiles.getStale(coord.key);
      if (staleTile) {
        if (!staleTile.empty) {
          ctx.drawImage(staleTile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, dx, dy, dw + 0.5, dh + 0.5);
        }
        fallback += 1;
        continue;
      }

      const descendants = this.tiles.findDescendantFallbacks(coord.lod, coord.tx, coord.ty);
      if (descendants.length > 0) {
        for (let j = 0; j < descendants.length; j++) {
          const d = descendants[j];
          if (d.tile.empty) continue;
          ctx.drawImage(
            d.tile.canvas as CanvasImageSource,
            0,
            0,
            TILE_PX,
            TILE_PX,
            dx + d.nx * dw,
            dy + d.ny * dh,
            d.nw * dw + 0.5,
            d.nh * dh + 0.5
          );
        }
        fallback += 1;
        continue;
      }

      const fb = this.tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision);
      if (fb) {
        ctx.drawImage(
          fb.tile.canvas as CanvasImageSource,
          fb.slice.sx,
          fb.slice.sy,
          fb.slice.sw,
          fb.slice.sh,
          dx,
          dy,
          dw + 0.5,
          dh + 0.5
        );
        fallback += 1;
      }
    }

    if (this.excludedIds && this.excludedIds.size > 0) {
      const activeNodes: RenderNode[] = [];
      for (const id of this.excludedIds) {
        const node = scene.byId.get(id);
        if (node) activeNodes.push(node);
      }
      activeNodes.sort((a, b) => a.index - b.index);
      const pctx = {
        scene,
        bitmaps: this.bitmaps,
        targetCanvas: canvas,
        tileOriginX: -panX / Math.max(1e-4, zoom),
        tileOriginY: -panY / Math.max(1e-4, zoom),
        worldScale: zoom * dpr
      };
      for (let i = 0; i < activeNodes.length; i++) {
        paintRenderNode(ctx, activeNodes[i], pctx);
      }
    }

    this.stats = {
      lastFrameMs: nowMs() - t0,
      tilesBlitted: blitted,
      tilesFallback: fallback,
      tilesRasterized: rasterized,
      tilesRemaining: remaining,
      cachedTiles: this.tiles.size(),
      nodeCount: scene.nodes.length
    };

    return remaining > 0;
  }

  hitTest(worldX: number, worldY: number, options?: HitTestOptions): DesignElement | null {
    if (!this.scene) return null;
    return hitTestElement(this.scene, worldX, worldY, options);
  }

  hitTestNode(worldX: number, worldY: number, options?: HitTestOptions): RenderNode | null {
    if (!this.scene) return null;
    return hitTestScene(this.scene, worldX, worldY, options);
  }

  getStats(): FrameStats {
    return this.stats;
  }
}

function mergeIdSets(
  a: ReadonlySet<string> | null,
  b: ReadonlySet<string> | null
): ReadonlySet<string> | null {
  if (!a || a.size === 0) return b && b.size > 0 ? b : null;
  if (!b || b.size === 0) return a;
  const merged = new Set<string>(a);
  for (const v of b) merged.add(v);
  return merged;
}

function setsEqual(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
