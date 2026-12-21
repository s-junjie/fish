import type { BitmapCache } from "./bitmap-cache";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import { paintRenderNode } from "./canvas2d-painter";
import type { RenderScene } from "./scene-graph";
import {
  ancestorTileSlice,
  MAX_LOD,
  MIN_LOD,
  TILE_PX,
  tileKey,
  tileWorldBounds,
  type AncestorSlice,
  type TileCoord
} from "./tile-key";

const MAX_CACHED_TILES = 384;

export interface CachedTile {
  key: string;
  lod: number;
  tx: number;
  ty: number;
  worldX: number;
  worldY: number;
  worldSize: number;
  revision: number;
  stale: boolean;
  canvas: AnyCanvas;
  ctx: Any2DContext;
  lastUsed: number;
  empty: boolean;
}

export interface FallbackHit {
  tile: CachedTile;
  slice: AncestorSlice;
}

export interface DescendantFallbackHit {
  tile: CachedTile;
  // Normalized sub-rect [0..1] inside the parent tile
  nx: number;
  ny: number;
  nw: number;
  nh: number;
}

function createTileSurface(): { canvas: AnyCanvas; ctx: Any2DContext } | null {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(TILE_PX, TILE_PX);
    const ctx = canvas.getContext("2d");
    if (ctx) return { canvas, ctx };
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = TILE_PX;
    canvas.height = TILE_PX;
    const ctx = canvas.getContext("2d");
    if (ctx) return { canvas, ctx };
  }
  return null;
}

export class TileCache {
  private readonly tiles = new Map<string, CachedTile>();
  private readonly pool: Array<{ canvas: AnyCanvas; ctx: Any2DContext }> = [];
  private padSurface: { canvas: AnyCanvas; ctx: Any2DContext } | null = null;
  private tick = 0;

  get(key: string, revision: number): CachedTile | null {
    const tile = this.tiles.get(key);
    if (!tile || tile.stale || tile.revision !== revision) return null;
    tile.lastUsed = ++this.tick;
    return tile;
  }

  getStale(key: string): CachedTile | null {
    const tile = this.tiles.get(key);
    if (!tile) return null;
    tile.lastUsed = ++this.tick;
    return tile;
  }

  findFallback(lod: number, tx: number, ty: number, revision: number): FallbackHit | null {
    let staleFallback: FallbackHit | null = null;
    for (let ancLod = lod - 1; ancLod >= MIN_LOD; ancLod--) {
      const slice = ancestorTileSlice(lod, tx, ty, ancLod);
      const tile = this.tiles.get(slice.key);
      if (!tile) continue;
      tile.lastUsed = ++this.tick;
      if (!tile.stale && tile.revision === revision) {
        return { tile, slice };
      }
      if (!staleFallback) staleFallback = { tile, slice };
    }
    return staleFallback;
  }

  findDescendantFallbacks(lod: number, tx: number, ty: number): DescendantFallbackHit[] {
    for (let delta = 1; delta <= 2; delta++) {
      const childLod = lod + delta;
      if (childLod > MAX_LOD) break;
      const factor = 1 << delta;
      const inv = 1 / factor;
      const hits: DescendantFallbackHit[] = [];
      const baseTx = tx * factor;
      const baseTy = ty * factor;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const tile = this.tiles.get(tileKey(childLod, baseTx + dx, baseTy + dy));
          if (!tile) continue;
          tile.lastUsed = ++this.tick;
          hits.push({ tile, nx: dx * inv, ny: dy * inv, nw: inv, nh: inv });
        }
      }
      if (hits.length > 0) return hits;
    }
    return [];
  }

  invalidateAll(): void {
    for (const tile of this.tiles.values()) {
      this.recycleSurface(tile.canvas, tile.ctx);
    }
    this.tiles.clear();
  }

  markAllStale(): void {
    for (const tile of this.tiles.values()) {
      tile.stale = true;
    }
  }

  invalidateRects(rects: ReadonlyArray<{ minX: number; minY: number; maxX: number; maxY: number }>): void {
    if (rects.length === 0) return;
    for (const [key, tile] of this.tiles) {
      const tx0 = tile.worldX;
      const ty0 = tile.worldY;
      const tx1 = tx0 + tile.worldSize;
      const ty1 = ty0 + tile.worldSize;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.maxX >= tx0 && r.minX <= tx1 && r.maxY >= ty0 && r.minY <= ty1) {
          this.tiles.delete(key);
          this.recycleSurface(tile.canvas, tile.ctx);
          break;
        }
      }
    }
  }

  markRectsStale(rects: ReadonlyArray<{ minX: number; minY: number; maxX: number; maxY: number }>): void {
    if (rects.length === 0) return;
    for (const tile of this.tiles.values()) {
      const tx0 = tile.worldX;
      const ty0 = tile.worldY;
      const tx1 = tx0 + tile.worldSize;
      const ty1 = ty0 + tile.worldSize;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.maxX >= tx0 && r.minX <= tx1 && r.maxY >= ty0 && r.minY <= ty1) {
          tile.stale = true;
          break;
        }
      }
    }
  }

  stampRevision(newRevision: number): void {
    for (const tile of this.tiles.values()) {
      tile.revision = newRevision;
    }
  }

  rasterizeBudgeted(
    scene: RenderScene,
    bitmaps: BitmapCache,
    coords: readonly TileCoord[],
    budgetMs: number,
    backgroundColor: string,
    excludeIds?: ReadonlySet<string>
  ): { rasterized: number; remaining: number } {
    const start = nowMs();
    let rasterized = 0;
    let remaining = 0;

    for (let i = 0; i < coords.length; i++) {
      const coord = coords[i];
      const existing = this.tiles.get(coord.key);
      if (existing && !existing.stale && existing.revision === scene.revision) continue;

      if (rasterized > 0 && nowMs() - start >= budgetMs) {
        remaining += 1;
        continue;
      }

      this.rasterizeOne(scene, bitmaps, coord, backgroundColor, excludeIds);
      rasterized += 1;
    }

    return { rasterized, remaining };
  }

  size(): number {
    return this.tiles.size;
  }

  clear(): void {
    this.tiles.clear();
    this.pool.length = 0;
    this.padSurface = null;
  }

  private rasterizeOne(
    scene: RenderScene,
    bitmaps: BitmapCache,
    coord: TileCoord,
    backgroundColor: string,
    excludeIds?: ReadonlySet<string>
  ): void {
    const bounds = tileWorldBounds(coord.lod, coord.tx, coord.ty);
    const minX = bounds.x;
    const minY = bounds.y;
    const maxX = bounds.x + bounds.size;
    const maxY = bounds.y + bounds.size;

    const hitIndices = scene.spatial.queryRect(minX, minY, maxX, maxY);
    const surface = this.acquireSurface();
    if (!surface) return;

    const { canvas, ctx } = surface;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    if (backgroundColor) {
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, TILE_PX, TILE_PX);
    } else {
      ctx.clearRect(0, 0, TILE_PX, TILE_PX);
    }

    if (hitIndices.length > 0) {
      hitIndices.sort((a, b) => a - b);

      let maxBlurPx = 0;
      for (let i = 0; i < hitIndices.length; i++) {
        const node = scene.nodes[hitIndices[i]];
        if (!node || !node.effects || node.effects.length === 0) continue;
        if (excludeIds && excludeIds.has(node.id)) continue;
        for (let j = 0; j < node.effects.length; j++) {
          const ef = node.effects[j];
          if (ef && ef.enabled !== false && ef.type === "backdrop-blur") {
            const blurPx = (Number((ef as { blur?: number }).blur) || 0) * bounds.scale;
            if (blurPx > maxBlurPx) maxBlurPx = blurPx;
          }
        }
      }

      if (maxBlurPx >= 0.5) {
        const padPx = Math.min(128, Math.ceil(maxBlurPx * 1.5) + 4);
        const padWorld = padPx / Math.max(1e-4, bounds.scale);
        const padSize = TILE_PX + padPx * 2;
        const scratch = this.acquirePadSurface(padSize);
        if (scratch) {
          const pIndices = scene.spatial.queryRect(
            minX - padWorld,
            minY - padWorld,
            maxX + padWorld,
            maxY + padWorld
          );
          pIndices.sort((a, b) => a - b);
          const sctx = scratch.ctx;
          sctx.setTransform(1, 0, 0, 1, 0, 0);
          sctx.globalAlpha = 1;
          sctx.globalCompositeOperation = "source-over";
          sctx.filter = "none";
          if (backgroundColor) {
            sctx.fillStyle = backgroundColor;
            sctx.fillRect(0, 0, padSize, padSize);
          } else {
            sctx.clearRect(0, 0, padSize, padSize);
          }
          const pctx = {
            scene,
            bitmaps,
            targetCanvas: scratch.canvas,
            tileOriginX: minX - padWorld,
            tileOriginY: minY - padWorld,
            worldScale: bounds.scale,
            excludeIds
          };
          for (let i = 0; i < pIndices.length; i++) {
            const node = scene.nodes[pIndices[i]];
            if (node) paintRenderNode(sctx, node, pctx);
          }
          ctx.drawImage(
            scratch.canvas as CanvasImageSource,
            padPx,
            padPx,
            TILE_PX,
            TILE_PX,
            0,
            0,
            TILE_PX,
            TILE_PX
          );
        } else {
          const pctx = {
            scene,
            bitmaps,
            targetCanvas: canvas,
            tileOriginX: minX,
            tileOriginY: minY,
            worldScale: bounds.scale,
            excludeIds
          };
          for (let i = 0; i < hitIndices.length; i++) {
            const node = scene.nodes[hitIndices[i]];
            if (node) paintRenderNode(ctx, node, pctx);
          }
        }
      } else {
        const pctx = {
          scene,
          bitmaps,
          targetCanvas: canvas,
          tileOriginX: minX,
          tileOriginY: minY,
          worldScale: bounds.scale,
          excludeIds
        };
        for (let i = 0; i < hitIndices.length; i++) {
          const node = scene.nodes[hitIndices[i]];
          if (node) paintRenderNode(ctx, node, pctx);
        }
      }
    }

    const old = this.tiles.get(coord.key);
    if (old) this.recycleSurface(old.canvas, old.ctx);

    this.tiles.set(coord.key, {
      key: coord.key,
      lod: coord.lod,
      tx: coord.tx,
      ty: coord.ty,
      worldX: minX,
      worldY: minY,
      worldSize: bounds.size,
      revision: scene.revision,
      stale: false,
      canvas,
      ctx,
      lastUsed: ++this.tick,
      empty: hitIndices.length === 0
    });

    this.evictIfNeeded(coord.key);
  }

  private acquireSurface(): { canvas: AnyCanvas; ctx: Any2DContext } | null {
    return this.pool.pop() ?? createTileSurface();
  }

  private acquirePadSurface(size: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
    const dim = Math.max(TILE_PX, Math.min(1024, Math.ceil(size)));
    if (this.padSurface) {
      if (this.padSurface.canvas.width < dim || this.padSurface.canvas.height < dim) {
        this.padSurface.canvas.width = dim;
        this.padSurface.canvas.height = dim;
      }
      return this.padSurface;
    }
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(dim, dim);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        this.padSurface = { canvas, ctx };
        return this.padSurface;
      }
    }
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = dim;
      canvas.height = dim;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        this.padSurface = { canvas, ctx };
        return this.padSurface;
      }
    }
    return null;
  }

  private recycleSurface(canvas: AnyCanvas, ctx: Any2DContext): void {
    if (this.pool.length < 32) {
      this.pool.push({ canvas, ctx });
    }
  }

  private evictIfNeeded(keepKey: string): void {
    if (this.tiles.size <= MAX_CACHED_TILES) return;
    let oldestKey: string | null = null;
    let oldestTick = Infinity;
    for (const [key, tile] of this.tiles) {
      if (key === keepKey) continue;
      if (tile.lastUsed < oldestTick) {
        oldestTick = tile.lastUsed;
        oldestKey = key;
      }
    }
    if (oldestKey) {
      const evicted = this.tiles.get(oldestKey);
      this.tiles.delete(oldestKey);
      if (evicted) this.recycleSurface(evicted.canvas, evicted.ctx);
    }
  }
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
