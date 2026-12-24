import type { BitmapCache } from "./bitmap-cache";
import { MAX_SHADOW_BLUR_PX, type Any2DContext, type AnyCanvas } from "./canvas2d-effects";
import { isCacheableGroupLayer, paintNodeList } from "./canvas2d-group";
import { CACHED_BLUR_THRESHOLD_PX, type LargeBlurCache } from "./canvas2d-painter";
import { LOW_LOD_EFFECT_SCALE } from "./display-list";
import type { EngineMemoryBudget } from "./memory-budget";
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

const MAX_CACHED_TILES = 192;
const TILE_BYTES = TILE_PX * TILE_PX * 4;
const MAX_TILE_PAD_PX = 384;
const MAX_PAD_SURFACE_DIM = TILE_PX + MAX_TILE_PAD_PX * 2;
const GESTURE_DEFER_NODE_LIMIT = 320;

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
  canvas: AnyCanvas | null;
  ctx: Any2DContext | null;
  lastUsed: number;
  empty: boolean;
}

export interface FallbackHit {
  tile: CachedTile;
  slice: AncestorSlice;
}

export interface DescendantFallbackHit {
  tile: CachedTile;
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
  private readonly budget: EngineMemoryBudget | null;
  private padSurface: { canvas: AnyCanvas; ctx: Any2DContext } | null = null;
  private cachedSurfaceBytes = 0;
  private tick = 0;

  constructor(budget?: EngineMemoryBudget) {
    this.budget = budget ?? null;
  }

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

  findDescendantFallbacks(lod: number, tx: number, ty: number): { hits: DescendantFallbackHit[]; complete: boolean } {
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
      if (hits.length > 0) return { hits, complete: hits.length === factor * factor };
    }
    return { hits: [], complete: false };
  }

  invalidateAll(): void {
    for (const tile of this.tiles.values()) {
      if (tile.canvas && tile.ctx) this.recycleSurface(tile.canvas, tile.ctx);
    }
    this.tiles.clear();
    this.cachedSurfaceBytes = 0;
    this.syncBudget();
  }

  markAllStale(): void {
    for (const tile of this.tiles.values()) {
      tile.stale = true;
    }
  }

  invalidateRects(rects: ReadonlyArray<{ minX: number; minY: number; maxX: number; maxY: number }>): void {
    if (rects.length === 0) return;
    let changed = false;
    for (const [key, tile] of this.tiles) {
      const tx0 = tile.worldX;
      const ty0 = tile.worldY;
      const tx1 = tx0 + tile.worldSize;
      const ty1 = ty0 + tile.worldSize;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.maxX >= tx0 && r.minX <= tx1 && r.maxY >= ty0 && r.minY <= ty1) {
          this.tiles.delete(key);
          if (tile.canvas && tile.ctx) {
            this.cachedSurfaceBytes = Math.max(0, this.cachedSurfaceBytes - TILE_BYTES);
            this.recycleSurface(tile.canvas, tile.ctx);
            changed = true;
          }
          break;
        }
      }
    }
    if (changed) this.syncBudget();
  }

  trimToBudget(): void {
    this.evictIfNeeded("");
    this.syncBudget();
  }

  totalSurfaceBytes(): number {
    const poolBytes = this.pool.length * TILE_BYTES;
    const padBytes = this.padSurface ? this.padSurface.canvas.width * this.padSurface.canvas.height * 4 : 0;
    return this.cachedSurfaceBytes + poolBytes + padBytes;
  }

  private syncBudget(): void {
    this.budget?.setTileBytes(this.totalSurfaceBytes());
  }

  markRectsStale(rects: ReadonlyArray<{ minX: number; minY: number; maxX: number; maxY: number }>): void {
    if (rects.length === 0 || this.tiles.size === 0) return;
    let uMinX = Infinity;
    let uMinY = Infinity;
    let uMaxX = -Infinity;
    let uMaxY = -Infinity;
    const useMerged = rects.length > 64;
    const merged: Array<{ minX: number; minY: number; maxX: number; maxY: number }> = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (r.minX < uMinX) uMinX = r.minX;
      if (r.minY < uMinY) uMinY = r.minY;
      if (r.maxX > uMaxX) uMaxX = r.maxX;
      if (r.maxY > uMaxY) uMaxY = r.maxY;
      if (!useMerged) continue;
      let absorbed = false;
      for (let m = 0; m < merged.length; m++) {
        const g = merged[m];
        if (r.maxX >= g.minX && r.minX <= g.maxX && r.maxY >= g.minY && r.minY <= g.maxY) {
          if (r.minX < g.minX) g.minX = r.minX;
          if (r.minY < g.minY) g.minY = r.minY;
          if (r.maxX > g.maxX) g.maxX = r.maxX;
          if (r.maxY > g.maxY) g.maxY = r.maxY;
          absorbed = true;
          break;
        }
      }
      if (!absorbed) {
        if (merged.length < 32) {
          merged.push({ minX: r.minX, minY: r.minY, maxX: r.maxX, maxY: r.maxY });
        } else {
          const g = merged[0];
          if (r.minX < g.minX) g.minX = r.minX;
          if (r.minY < g.minY) g.minY = r.minY;
          if (r.maxX > g.maxX) g.maxX = r.maxX;
          if (r.maxY > g.maxY) g.maxY = r.maxY;
        }
      }
    }
    const checkList = useMerged ? merged : rects;
    for (const tile of this.tiles.values()) {
      if (tile.stale) continue;
      const tx0 = tile.worldX;
      const ty0 = tile.worldY;
      const tx1 = tx0 + tile.worldSize;
      const ty1 = ty0 + tile.worldSize;
      if (uMaxX < tx0 || uMinX > tx1 || uMaxY < ty0 || uMinY > ty1) continue;
      for (let i = 0; i < checkList.length; i++) {
        const r = checkList[i];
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
    excludeIds?: ReadonlySet<string>,
    isGesturing = false,
    blurCache?: LargeBlurCache
  ): { rasterized: number; remaining: number } {
    const start = nowMs();
    let rasterized = 0;
    let remaining = 0;

    for (let i = 0; i < coords.length; i++) {
      const coord = coords[i];
      const existing = this.tiles.get(coord.key);
      if (existing && !existing.stale && existing.revision === scene.revision) continue;

      const hasFallback = isGesturing && this.hasAnyFallback(coord, scene.revision);
      if (hasFallback && (nowMs() - start >= budgetMs || tileShouldDeferInGesture(scene, coord, excludeIds))) {
        remaining += 1;
        continue;
      }

      if (rasterized > 0 && nowMs() - start >= budgetMs) {
        remaining += 1;
        continue;
      }

      this.rasterizeOne(scene, bitmaps, coord, backgroundColor, excludeIds, isGesturing, blurCache);
      rasterized += 1;
    }

    return { rasterized, remaining };
  }

  private hasAnyFallback(coord: TileCoord, revision: number): boolean {
    if (this.tiles.has(coord.key)) return true;
    if (this.findDescendantFallbacks(coord.lod, coord.tx, coord.ty).complete) return true;
    return this.findFallback(coord.lod, coord.tx, coord.ty, revision) !== null;
  }

  size(): number {
    return this.tiles.size;
  }

  clear(): void {
    this.tiles.clear();
    this.pool.length = 0;
    this.padSurface = null;
    this.cachedSurfaceBytes = 0;
    this.budget?.setTileBytes(0);
  }

  private rasterizeOne(
    scene: RenderScene,
    bitmaps: BitmapCache,
    coord: TileCoord,
    backgroundColor: string,
    excludeIds?: ReadonlySet<string>,
    isGesturing = false,
    blurCache?: LargeBlurCache
  ): void {
    const bounds = tileWorldBounds(coord.lod, coord.tx, coord.ty);
    const minX = bounds.x;
    const minY = bounds.y;
    const maxX = bounds.x + bounds.size;
    const maxY = bounds.y + bounds.size;

    const hitIndices = scene.spatial.queryRect(minX, minY, maxX, maxY);
    if (hitIndices.length === 0) {
      const oldEmpty = this.tiles.get(coord.key);
      if (oldEmpty && oldEmpty.canvas && oldEmpty.ctx) {
        this.cachedSurfaceBytes = Math.max(0, this.cachedSurfaceBytes - TILE_BYTES);
        this.recycleSurface(oldEmpty.canvas, oldEmpty.ctx);
      }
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
        canvas: null,
        ctx: null,
        lastUsed: ++this.tick,
        empty: true
      });
      this.evictIfNeeded(coord.key);
      this.syncBudget();
      return;
    }

    const surface = this.acquireSurface();
    if (!surface) return;

    const { canvas, ctx } = surface;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    const transparentBg = !backgroundColor || backgroundColor === "transparent";
    if (transparentBg) {
      ctx.clearRect(0, 0, TILE_PX, TILE_PX);
    } else {
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, TILE_PX, TILE_PX);
    }

    if (hitIndices.length > 0) {
      hitIndices.sort((a, b) => a - b);

      const padPx = computeTilePadPx(scene, hitIndices, bounds.scale, excludeIds, Boolean(blurCache));
      const scratch = padPx > 0 ? this.acquirePadSurface(TILE_PX + padPx * 2) : null;
      if (padPx > 0 && scratch) {
        const padWorld = padPx / Math.max(1e-4, bounds.scale);
        const padSize = TILE_PX + padPx * 2;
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
        if (transparentBg) {
          sctx.clearRect(0, 0, padSize, padSize);
        } else {
          sctx.fillStyle = backgroundColor;
          sctx.fillRect(0, 0, padSize, padSize);
        }
        paintNodeList(sctx, pIndices, {
          scene,
          bitmaps,
          blurCache,
          targetCanvas: scratch.canvas,
          tileOriginX: minX - padWorld,
          tileOriginY: minY - padWorld,
          worldScale: bounds.scale,
          excludeIds,
          isGesturing,
          activeTileRect: { minX, minY, maxX, maxY }
        });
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
        paintNodeList(ctx, hitIndices, {
          scene,
          bitmaps,
          blurCache,
          targetCanvas: canvas,
          tileOriginX: minX,
          tileOriginY: minY,
          worldScale: bounds.scale,
          excludeIds,
          isGesturing
        });
      }
    }

    const old = this.tiles.get(coord.key);
    if (old && old.canvas && old.ctx) {
      this.cachedSurfaceBytes = Math.max(0, this.cachedSurfaceBytes - TILE_BYTES);
      this.recycleSurface(old.canvas, old.ctx);
    }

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
      empty: false
    });
    this.cachedSurfaceBytes += TILE_BYTES;
    this.evictIfNeeded(coord.key);
    this.syncBudget();
  }

  private acquireSurface(): { canvas: AnyCanvas; ctx: Any2DContext } | null {
    return this.pool.pop() ?? createTileSurface();
  }

  private acquirePadSurface(size: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
    const dim = Math.max(TILE_PX, Math.min(MAX_PAD_SURFACE_DIM, Math.ceil(size)));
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
    if (this.pool.length < 24) {
      this.pool.push({ canvas, ctx });
    }
  }

  private evictIfNeeded(keepKey: string): void {
    const maxBytes = this.budget ? this.budget.maxTileBytes() : MAX_CACHED_TILES * TILE_BYTES;
    while (this.pool.length > 0 && this.totalSurfaceBytes() > maxBytes) {
      this.pool.pop();
    }
    if (this.padSurface && this.totalSurfaceBytes() > maxBytes) {
      this.padSurface = null;
    }
    while (this.tiles.size > MAX_CACHED_TILES || this.totalSurfaceBytes() > maxBytes) {
      let oldestKey: string | null = null;
      let oldestTick = Infinity;
      const overBytes = this.totalSurfaceBytes() > maxBytes;
      for (const [key, tile] of this.tiles) {
        if (key === keepKey) continue;
        if (overBytes && !tile.canvas) continue;
        if (tile.lastUsed < oldestTick) {
          oldestTick = tile.lastUsed;
          oldestKey = key;
        }
      }
      if (!oldestKey) break;
      const evicted = this.tiles.get(oldestKey);
      this.tiles.delete(oldestKey);
      if (evicted && evicted.canvas && evicted.ctx) {
        this.cachedSurfaceBytes = Math.max(0, this.cachedSurfaceBytes - TILE_BYTES);
        if (!overBytes) this.recycleSurface(evicted.canvas, evicted.ctx);
      }
    }
  }
}

function computeTilePadPx(
  scene: RenderScene,
  hitIndices: readonly number[],
  scale: number,
  excludeIds?: ReadonlySet<string>,
  hasBlurCache = false
): number {
  const lowLod = scale < LOW_LOD_EFFECT_SCALE;
  const blurThreshold = hasBlurCache ? CACHED_BLUR_THRESHOLD_PX : 24;
  let maxPadPx = 0;
  for (let i = 0; i < hitIndices.length; i++) {
    const node = scene.nodes[hitIndices[i]];
    if (!node || !node.effects || node.effects.length === 0) continue;
    if (excludeIds && excludeIds.has(node.id)) continue;
    for (let j = 0; j < node.effects.length; j++) {
      const ef = node.effects[j];
      if (!ef || ef.enabled === false) continue;
      if (ef.type === "layer-blur") {
        const blurWorld = Number((ef as { blur?: number }).blur) || 0;
        const blurPx = blurWorld * scale;
        const groupCached = hasBlurCache && node.needsGroupLayer && isCacheableGroupLayer(scene, node, scale, excludeIds);
        const leafCached =
          hasBlurCache &&
          !node.needsGroupLayer &&
          blurPx > blurThreshold &&
          (blurPx > 24 ||
            (Math.ceil((Math.max(1, node.width) + (blurWorld * 2.5 + 4) * 2) * scale) <= 2048 &&
              Math.ceil((Math.max(1, node.height) + (blurWorld * 2.5 + 4) * 2) * scale) <= 2048));
        if (blurPx >= 0.5 && !groupCached && !leafCached && (node.needsGroupLayer || blurPx <= 24)) {
          const pad = Math.min(256, blurPx) * 1.5 + 4;
          if (pad > maxPadPx) maxPadPx = pad;
        }
      } else if (!lowLod && ef.type === "backdrop-blur") {
        const blurPx = (Number((ef as { blur?: number }).blur) || 0) * scale;
        if (blurPx >= 0.5) {
          const pad = blurPx * 1.5 + 4;
          if (pad > maxPadPx) maxPadPx = pad;
        }
      } else if (!lowLod && ef.type === "drop-shadow") {
        const sh = ef as { blur?: number; spread?: number; offset?: { x?: number; y?: number } };
        const blurPx = Math.min(MAX_SHADOW_BLUR_PX, (Number(sh.blur) || 0) * scale);
        const oxPx = Math.abs(Number(sh.offset?.x) || 0) * scale;
        const oyPx = Math.abs(Number(sh.offset?.y) || 0) * scale;
        const spreadPx = Math.max(0, Number(sh.spread) || 0) * scale;
        const pad = blurPx * 1.5 + Math.max(oxPx, oyPx) + spreadPx + 4;
        if (pad > maxPadPx) maxPadPx = pad;
      } else if (!lowLod && ef.type === "inner-shadow") {
        const sh = ef as { blur?: number; offset?: { x?: number; y?: number } };
        const blurPx = Math.min(MAX_SHADOW_BLUR_PX, (Number(sh.blur) || 0) * scale);
        const oxPx = Math.abs(Number(sh.offset?.x) || 0) * scale;
        const oyPx = Math.abs(Number(sh.offset?.y) || 0) * scale;
        if (blurPx >= 0.5 || oxPx >= 0.5 || oyPx >= 0.5) {
          const pad = blurPx * 1.5 + Math.max(oxPx, oyPx) + 4;
          if (pad > maxPadPx) maxPadPx = pad;
        }
      }
    }
  }
  return maxPadPx > 0 ? Math.min(MAX_TILE_PAD_PX, Math.ceil(maxPadPx)) : 0;
}

function tileShouldDeferInGesture(
  scene: RenderScene,
  coord: TileCoord,
  excludeIds?: ReadonlySet<string>
): boolean {
  const bounds = tileWorldBounds(coord.lod, coord.tx, coord.ty);
  const hits = scene.spatial.queryRect(bounds.x, bounds.y, bounds.x + bounds.size, bounds.y + bounds.size);
  if (hits.length > GESTURE_DEFER_NODE_LIMIT) return true;
  if (bounds.scale < LOW_LOD_EFFECT_SCALE) return false;
  for (let i = 0; i < hits.length; i++) {
    const node = scene.nodes[hits[i]];
    if (!node || !node.effects || node.effects.length === 0) continue;
    if (excludeIds && excludeIds.has(node.id)) continue;
    for (let j = 0; j < node.effects.length; j++) {
      const ef = node.effects[j];
      if (!ef || ef.enabled === false) continue;
      if (ef.type === "liquid-glass" || ef.type === "backdrop-blur") return true;
    }
  }
  return false;
}

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
