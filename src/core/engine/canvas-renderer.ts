import { BitmapCache } from "./bitmap-cache";
import { getEffectScratchBytes, releaseEffectScratchSurfaces } from "./canvas2d-effects";
import { getGroupScratchBytes, paintNodeList, releaseGroupScratchSurfaces, trimGroupScratchSurfaces } from "./canvas2d-group";
import { releaseLiquidGlassSurfaces } from "./canvas2d-liquid-glass";
import { applyClipChain, LargeBlurCache } from "./canvas2d-painter";
import { nodeHasTilt3D } from "./canvas2d-tilt";
import { clearPatternTileCache } from "./canvas2d-patterns";
import { clearShaderTileCache, hasAnimatedShaderPaints, isShaderAnimationActive, subscribeShaderPreview } from "./canvas2d-shader";
import { invalidateTextLayoutCache } from "./canvas2d-text";
import { DragSnapshotCache } from "./drag-snapshot";
import { hitTestElement, hitTestScene, type HitTestOptions } from "./hit-test";
import { EngineMemoryBudget, resolveDefaultMemoryBudgetBytes } from "./memory-budget";
import { clearRootSubtreeCache } from "./scene-cache";
import { diffSceneDirtyRects, type RenderNode, type RenderScene, type SceneRect } from "./scene-graph";
import { TileCache } from "./tile-cache";
import { lodScale, MAX_LOD, TILE_PX, tileWorldBounds, visibleTilesForViewport } from "./tile-key";
import { onVideoPosterReady } from "./video-poster-cache";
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
  attach(canvas: HTMLCanvasElement, opts?: { alpha?: boolean }): void;
  detach(): void;
  resize(width: number, height: number, dpr: number): boolean;
  setBackground(color: string): void;
  setScene(scene: RenderScene, pageId?: string | null): void;
  setExcludedIds(ids: ReadonlySet<string> | null): void;
  setDragPreview(rootIds: ReadonlySet<string> | null, dx: number, dy: number): void;
  setHiddenIds(ids: ReadonlySet<string> | null): void;
  setAnimatedShaderIds(ids: ReadonlySet<string> | null): void;
  setDirectMode(enabled: boolean): void;
  invalidateTextTiles(): void;
  render(camera: CameraState, isGesturing: boolean): boolean;
  hitTest(worldX: number, worldY: number, options?: HitTestOptions): DesignElement | null;
  hitTestNode(worldX: number, worldY: number, options?: HitTestOptions): RenderNode | null;
  onAsyncUpdate(listener: () => void): () => void;
  getStats(): FrameStats;
}

const GESTURE_RASTER_BUDGET_MS = 4;
const IDLE_RASTER_BUDGET_MS = 10;
const PAGE_SWITCH_RASTER_BUDGET_MS = 48;
const DIRECT_RENDER_NODE_LIMIT = 256;

const activeRenderers = new Set<CanvasRenderer>();

function syncSharedScratchBytes(): void {
  const total = getGroupScratchBytes() + getEffectScratchBytes();
  const count = Math.max(1, activeRenderers.size);
  const share = Math.ceil(total / count);
  for (const renderer of activeRenderers) {
    renderer.syncSharedScratchShare(share);
  }
}

export class CanvasRenderer implements RenderBackend {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly memoryBudget = new EngineMemoryBudget();
  private readonly tiles = new TileCache(this.memoryBudget);
  private readonly bitmaps: BitmapCache;
  private readonly ownsBitmaps: boolean;
  private readonly blurCache = new LargeBlurCache(this.memoryBudget);
  private readonly dragSnapshot = new DragSnapshotCache(this.memoryBudget);
  private readonly asyncListeners = new Set<() => void>();
  private scene: RenderScene | null = null;
  private pageId: string | null = null;
  private pageSwitchBurst = false;
  private excludedIds: ReadonlySet<string> | null = null;
  private dragPreview: { rootIds: ReadonlySet<string>; dx: number; dy: number } | null = null;
  private hiddenIds: ReadonlySet<string> | null = null;
  private animatedShaderIds: ReadonlySet<string> | null = null;
  private directMode = false;
  private backgroundColor = "#f5f5f5";
  private viewWidth = 1;
  private viewHeight = 1;
  private dpr = 1;
  private unsubBitmaps: (() => void) | null = null;
  private unsubVideoPosters: (() => void) | null = null;
  private unsubShaderPreview: (() => void) | null = null;
  private shaderClockStartMs: number | null = null;
  private stats: FrameStats = {
    lastFrameMs: 0,
    tilesBlitted: 0,
    tilesFallback: 0,
    tilesRasterized: 0,
    tilesRemaining: 0,
    cachedTiles: 0,
    nodeCount: 0
  };

  constructor(sharedBitmaps?: BitmapCache) {
    this.ownsBitmaps = !sharedBitmaps;
    this.bitmaps = sharedBitmaps ?? new BitmapCache(this.memoryBudget);
    this.memoryBudget.registerEvictors(
      () => this.tiles.trimToBudget(),
      () => {
        if (this.ownsBitmaps) this.bitmaps.trimToBudget();
      },
      () => this.trimAuxMemory()
    );
  }

  syncSharedScratchShare(bytes: number): void {
    this.memoryBudget.setScratchBytes(bytes);
  }

  private trimAuxMemory(): void {
    this.blurCache.trimToBudget();
    if (this.memoryBudget.getAuxBytes() > this.memoryBudget.maxAuxBytes()) {
      const snap = this.memoryBudget.getSnapshot();
      const allowedShare = Math.max(0, this.memoryBudget.maxAuxBytes() - snap.snapshotBytes - this.blurCache.getTotalBytes());
      const allowedGlobal = allowedShare * Math.max(1, activeRenderers.size);
      trimGroupScratchSurfaces(allowedGlobal);
      if (getGroupScratchBytes() + getEffectScratchBytes() > allowedGlobal) {
        releaseEffectScratchSurfaces();
      }
      syncSharedScratchBytes();
      this.blurCache.trimToBudget();
    }
  }

  attach(canvas: HTMLCanvasElement, opts?: { alpha?: boolean }): void {
    activeRenderers.add(this);
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: Boolean(opts?.alpha) });
    this.unsubBitmaps?.();
    this.unsubBitmaps = this.bitmaps.onReady((uris) => {
      this.dragSnapshot.invalidate();
      this.blurCache.clear();
      if (!this.scene || uris.size === 0) {
        this.tiles.markAllStale();
      } else {
        const rects: SceneRect[] = [];
        let unmapped = false;
        for (const uri of uris) {
          const hit = this.scene.assetRectsByUri.get(uri);
          if (hit && hit.length > 0) {
            for (const r of hit) rects.push(r);
          } else {
            unmapped = true;
            break;
          }
        }
        if (unmapped) this.tiles.markAllStale();
        else if (rects.length > 0) this.tiles.markRectsStale(rects);
      }
      for (const listener of this.asyncListeners) listener();
    });
    this.unsubVideoPosters?.();
    this.unsubVideoPosters = onVideoPosterReady((uri) => {
      this.dragSnapshot.invalidate();
      this.blurCache.clear();
      if (!this.scene) {
        this.tiles.markAllStale();
      } else {
        const hit = this.scene.assetRectsByUri.get(uri);
        if (hit && hit.length > 0) this.tiles.markRectsStale(hit);
        else this.tiles.markAllStale();
      }
      for (const listener of this.asyncListeners) listener();
    });
    this.unsubShaderPreview?.();
    this.unsubShaderPreview = subscribeShaderPreview(() => {
      this.shaderClockStartMs = null;
      for (const listener of this.asyncListeners) listener();
    });
  }

  detach(): void {
    activeRenderers.delete(this);
    this.unsubBitmaps?.();
    this.unsubBitmaps = null;
    this.unsubVideoPosters?.();
    this.unsubVideoPosters = null;
    this.unsubShaderPreview?.();
    this.unsubShaderPreview = null;
    this.tiles.clear();
    if (this.ownsBitmaps) this.bitmaps.clear();
    this.blurCache.clear();
    this.dragSnapshot.clear();
    this.memoryBudget.setScratchBytes(0);
    if (activeRenderers.size === 0) {
      releaseEffectScratchSurfaces();
      releaseGroupScratchSurfaces();
      releaseLiquidGlassSurfaces();
      clearRootSubtreeCache();
      clearPatternTileCache();
      clearShaderTileCache();
    } else {
      syncSharedScratchBytes();
    }
    this.pageId = null;
    this.pageSwitchBurst = false;
    this.canvas = null;
    this.ctx = null;
  }

  resize(width: number, height: number, dpr: number): boolean {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const safeDpr = Math.max(1, Math.min(3, dpr || 1));
    const pw = Math.round(w * safeDpr);
    const ph = Math.round(h * safeDpr);
    const canvasMatches = !this.canvas || (this.canvas.width === pw && this.canvas.height === ph);
    if (this.viewWidth === w && this.viewHeight === h && this.dpr === safeDpr && canvasMatches) return false;
    this.viewWidth = w;
    this.viewHeight = h;
    this.dpr = safeDpr;
    if (this.canvas) {
      if (this.canvas.width !== pw) this.canvas.width = pw;
      if (this.canvas.height !== ph) this.canvas.height = ph;
    }
    return true;
  }

  setBackground(color: string): void {
    if (this.backgroundColor === color) return;
    this.backgroundColor = color;
    this.tiles.markAllStale();
  }

  setScene(scene: RenderScene, pageId?: string | null): void {
    const prev = this.scene;
    const switchedPage = pageId !== undefined && this.pageId !== null && pageId !== this.pageId;
    if (pageId !== undefined) this.pageId = pageId;
    if (prev === scene && !switchedPage) return;
    if (!this.directMode) {
      if (!prev || switchedPage) {
        this.tiles.invalidateAll();
        if (switchedPage) {
          this.blurCache.clear();
          this.pageSwitchBurst = true;
        }
      } else {
        const dirty = diffSceneDirtyRects(prev, scene, this.excludedIds);
        if (!dirty) {
          this.tiles.markAllStale();
        } else if (dirty.length > 0) {
          this.tiles.markRectsStale(dirty);
          this.tiles.stampRevision(scene.revision);
        } else {
          this.tiles.stampRevision(scene.revision);
        }
      }
    }
    this.scene = scene;
    this.dragSnapshot.invalidate();
    this.stats.nodeCount = scene.nodes.length;
  }

  setExcludedIds(ids: ReadonlySet<string> | null): void {
    if (setsEqual(this.excludedIds, ids)) return;
    this.dragSnapshot.invalidate();
    this.markIdsStale(this.excludedIds);
    this.excludedIds = ids && ids.size > 0 ? new Set(ids) : null;
    this.markIdsStale(this.excludedIds);
  }

  setDragPreview(rootIds: ReadonlySet<string> | null, dx: number, dy: number): void {
    if (!rootIds || rootIds.size === 0) {
      if (!this.dragPreview) return;
      this.dragPreview = null;
      this.dragSnapshot.clear();
      this.setExcludedIds(null);
      return;
    }
    const sameRoots = Boolean(this.dragPreview && setsEqual(this.dragPreview.rootIds, rootIds));
    if (!sameRoots && this.scene) {
      const expanded = new Set<string>();
      for (const id of rootIds) {
        const node = this.scene.byId.get(id);
        if (!node) continue;
        for (let k = node.index; k <= node.subtreeEndIndex; k++) {
          const nid = this.scene.nodes[k].id;
          if (!this.hiddenIds || !this.hiddenIds.has(nid)) {
            expanded.add(nid);
          }
        }
      }
      this.setExcludedIds(expanded.size > 0 ? expanded : null);
    }
    this.dragPreview = {
      rootIds: sameRoots && this.dragPreview ? this.dragPreview.rootIds : new Set(rootIds),
      dx,
      dy
    };
  }

  setHiddenIds(ids: ReadonlySet<string> | null): void {
    if (setsEqual(this.hiddenIds, ids)) return;
    this.dragSnapshot.invalidate();
    this.markIdsStale(this.hiddenIds);
    this.hiddenIds = ids && ids.size > 0 ? new Set(ids) : null;
    this.markIdsStale(this.hiddenIds);
  }

  setAnimatedShaderIds(ids: ReadonlySet<string> | null): void {
    if (setsEqual(this.animatedShaderIds, ids)) return;
    this.animatedShaderIds = ids && ids.size > 0 ? new Set(ids) : null;
  }

  setDirectMode(enabled: boolean): void {
    if (this.directMode === enabled) return;
    this.directMode = enabled;
    if (enabled && this.tiles.size() > 0) {
      this.tiles.clear();
    }
    this.memoryBudget.setTotalBytes(resolveDefaultMemoryBudgetBytes(enabled));
  }

  invalidateTextTiles(): void {
    invalidateTextLayoutCache();
    this.dragSnapshot.invalidate();
    this.blurCache.clear();
    if (!this.directMode && this.scene && this.scene.textRects.length > 0) {
      this.tiles.markRectsStale(this.scene.textRects);
    }
  }

  private markIdsStale(ids: ReadonlySet<string> | null): void {
    if (!ids || ids.size === 0 || !this.scene) return;
    if (ids.size > 64) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const id of ids) {
        const node = this.scene.byId.get(id);
        if (!node) continue;
        if (node.paintMinX < minX) minX = node.paintMinX;
        if (node.paintMinY < minY) minY = node.paintMinY;
        if (node.paintMaxX > maxX) maxX = node.paintMaxX;
        if (node.paintMaxY > maxY) maxY = node.paintMaxY;
      }
      if (minX <= maxX && minY <= maxY) {
        this.tiles.markRectsStale([{ minX, minY, maxX, maxY }]);
      }
      return;
    }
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
    const skipInTiles = mergeIdSets(this.excludedIds, this.hiddenIds);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    if (!this.backgroundColor || this.backgroundColor === "transparent") {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = this.backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const wantAnimate = scene.hasAnimatedShaders && isShaderAnimationActive(this.directMode);
    let allowedAnimatedIds: ReadonlySet<string> | null = null;
    if (wantAnimate && !this.directMode) {
      allowedAnimatedIds = expandSubtreeIds(scene, this.animatedShaderIds);
    }
    const canAnimateAny = wantAnimate && (this.directMode || (allowedAnimatedIds !== null && allowedAnimatedIds.size > 0));
    const highZoomDirect = !isGesturing && zoom * dpr > lodScale(MAX_LOD);

    let animateShaders = false;
    let liveShaderTime: number | null = null;
    let shaderResolutionScale = 1;
    let queriedHitIndices: number[] | null = null;
    const safeZoom = Math.max(1e-4, zoom);
    const minWX = -panX / safeZoom;
    const minWY = -panY / safeZoom;
    const maxWX = (this.viewWidth - panX) / safeZoom;
    const maxWY = (this.viewHeight - panY) / safeZoom;

    if (canAnimateAny) {
      queriedHitIndices = scene.spatial.queryRect(minWX, minWY, maxWX, maxWY);
      const excludeSet = this.directMode ? skipInTiles : this.hiddenIds;
      let visibleAnimatedCount = 0;
      for (let i = 0; i < queriedHitIndices.length; i++) {
        const node = scene.nodes[queriedHitIndices[i]];
        if (excludeSet && excludeSet.has(node.id)) continue;
        if (allowedAnimatedIds && !allowedAnimatedIds.has(node.id)) continue;
        if (hasAnimatedShaderPaints(node.fills, node.strokes)) visibleAnimatedCount += 1;
      }
      if (visibleAnimatedCount > 0) {
        animateShaders = true;
        if (this.shaderClockStartMs === null) this.shaderClockStartMs = t0;
        liveShaderTime = (t0 - this.shaderClockStartMs) / 1000;
        shaderResolutionScale =
          this.stats.lastFrameMs > 24
            ? 0.35
            : this.stats.lastFrameMs > 16
              ? 0.5
              : visibleAnimatedCount > 4
                ? 0.65
                : 1;
      } else {
        this.shaderClockStartMs = null;
      }
    } else {
      this.shaderClockStartMs = null;
    }

    if (this.directMode || animateShaders || highZoomDirect) {
      const hitIndices = queriedHitIndices ?? scene.spatial.queryRect(minWX, minWY, maxWX, maxWY);
      if (this.directMode || animateShaders || hitIndices.length <= DIRECT_RENDER_NODE_LIMIT) {
        hitIndices.sort((a, b) => a - b);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = isGesturing ? "medium" : "high";
        paintNodeList(ctx, hitIndices, {
          scene,
          bitmaps: this.bitmaps,
          blurCache: this.blurCache,
          targetCanvas: canvas,
          tileOriginX: minWX,
          tileOriginY: minWY,
          worldScale: zoom * dpr,
          excludeIds: (this.directMode ? skipInTiles : this.hiddenIds) ?? undefined,
          isGesturing,
          disableLowLodDegrade: this.directMode,
          liveShaderTime,
          shaderResolutionScale,
          animatedShaderIds: allowedAnimatedIds
        });
        if (this.directMode && this.excludedIds && this.excludedIds.size > 0) {
          this.renderExcludedLayer(ctx, scene, canvas, panX, panY, zoom, dpr);
        }
        syncSharedScratchBytes();
        this.stats = {
          lastFrameMs: nowMs() - t0,
          tilesBlitted: 0,
          tilesFallback: 0,
          tilesRasterized: 0,
          tilesRemaining: 0,
          cachedTiles: this.tiles.size(),
          nodeCount: scene.nodes.length
        };
        return animateShaders;
      }
    }

    const bursting = this.pageSwitchBurst;
    const { tiles: visibleCoords } = visibleTilesForViewport(
      panX,
      panY,
      zoom,
      this.viewWidth,
      this.viewHeight,
      dpr,
      isGesturing || bursting ? 0 : 1
    );

    const budget = isGesturing
      ? GESTURE_RASTER_BUDGET_MS
      : bursting
        ? PAGE_SWITCH_RASTER_BUDGET_MS
        : IDLE_RASTER_BUDGET_MS;
    const { rasterized, remaining } = this.tiles.rasterizeBudgeted(
      scene,
      this.bitmaps,
      visibleCoords,
      budget,
      this.backgroundColor,
      skipInTiles ?? undefined,
      isGesturing,
      this.blurCache
    );
    if (bursting) this.pageSwitchBurst = false;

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
      const exact1to1 = Math.abs(dw - TILE_PX) < 0.01 && Math.abs(dh - TILE_PX) < 0.01;
      const x0 = Math.floor(dx);
      const y0 = Math.floor(dy);
      const x1 = Math.ceil(dx + dw);
      const y1 = Math.ceil(dy + dh);

      const tile = this.tiles.get(coord.key, scene.revision);
      if (tile) {
        if (!tile.empty && tile.canvas) {
          if (exact1to1) {
            ctx.drawImage(tile.canvas as CanvasImageSource, Math.round(dx), Math.round(dy));
          } else {
            ctx.drawImage(tile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, x0, y0, x1 - x0, y1 - y0);
          }
        }
        blitted += 1;
        continue;
      }

      const staleTile = this.tiles.getStale(coord.key);
      if (staleTile) {
        if (!staleTile.empty && staleTile.canvas) {
          if (exact1to1) {
            ctx.drawImage(staleTile.canvas as CanvasImageSource, Math.round(dx), Math.round(dy));
          } else {
            ctx.drawImage(staleTile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, x0, y0, x1 - x0, y1 - y0);
          }
        }
        fallback += 1;
        continue;
      }

      const { hits: descendants, complete } = this.tiles.findDescendantFallbacks(coord.lod, coord.tx, coord.ty);
      if (descendants.length > 0) {
        if (!complete) {
          const baseFb = this.tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision);
          if (baseFb && baseFb.tile.canvas) {
            ctx.drawImage(
              baseFb.tile.canvas as CanvasImageSource,
              baseFb.slice.sx,
              baseFb.slice.sy,
              baseFb.slice.sw,
              baseFb.slice.sh,
              x0,
              y0,
              x1 - x0,
              y1 - y0
            );
          }
        }
        for (let j = 0; j < descendants.length; j++) {
          const d = descendants[j];
          if (d.tile.empty || !d.tile.canvas) continue;
          const sx0 = Math.floor(dx + d.nx * dw);
          const sy0 = Math.floor(dy + d.ny * dh);
          const sx1 = Math.ceil(dx + (d.nx + d.nw) * dw);
          const sy1 = Math.ceil(dy + (d.ny + d.nh) * dh);
          ctx.drawImage(
            d.tile.canvas as CanvasImageSource,
            0,
            0,
            TILE_PX,
            TILE_PX,
            sx0,
            sy0,
            sx1 - sx0,
            sy1 - sy0
          );
        }
        fallback += 1;
        continue;
      }

      const fb = this.tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision);
      if (fb && fb.tile.canvas) {
        ctx.drawImage(
          fb.tile.canvas as CanvasImageSource,
          fb.slice.sx,
          fb.slice.sy,
          fb.slice.sw,
          fb.slice.sh,
          x0,
          y0,
          x1 - x0,
          y1 - y0
        );
        fallback += 1;
      }
    }

    if (this.excludedIds && this.excludedIds.size > 0) {
      this.renderExcludedLayer(ctx, scene, canvas, panX, panY, zoom, dpr);
    }

    syncSharedScratchBytes();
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

  private renderExcludedLayer(
    ctx: CanvasRenderingContext2D,
    scene: RenderScene,
    canvas: HTMLCanvasElement,
    panX: number,
    panY: number,
    zoom: number,
    dpr: number
  ): void {
    if (!this.excludedIds || this.excludedIds.size === 0) return;
    const safeZoom = Math.max(1e-4, zoom);
    const baseOriginX = -panX / safeZoom;
    const baseOriginY = -panY / safeZoom;
    const viewWWorld = this.viewWidth / safeZoom;
    const viewHWorld = this.viewHeight / safeZoom;
    const worldScale = zoom * dpr;
    const drag = this.dragPreview;
    const dragDx = drag ? drag.dx : 0;
    const dragDy = drag ? drag.dy : 0;
    const vpMinX = baseOriginX - dragDx;
    const vpMinY = baseOriginY - dragDy;
    const vpMaxX = vpMinX + viewWWorld;
    const vpMaxY = vpMinY + viewHWorld;

    if (drag) {
      const roots: RenderNode[] = [];
      let hasOuterClip = false;
      for (const id of drag.rootIds) {
        const node = scene.byId.get(id);
        if (!node) continue;
        roots.push(node);
        if (node.clips.length > 0 || node.masks.length > 0) hasOuterClip = true;
      }
      if (hasOuterClip) {
        roots.sort((a, b) => a.index - b.index);
        const unshiftedPctx = {
          scene,
          bitmaps: this.bitmaps,
          blurCache: this.blurCache,
          targetCanvas: canvas,
          tileOriginX: baseOriginX,
          tileOriginY: baseOriginY,
          worldScale,
          excludeIds: this.hiddenIds ?? undefined,
          isGesturing: true,
          disableLowLodDegrade: this.directMode
        };
        for (let r = 0; r < roots.length; r++) {
          const root = roots[r];
          const subIndices = collectVisibleSubtreeIndices(
            scene,
            root.index,
            root.subtreeEndIndex,
            this.excludedIds,
            vpMinX,
            vpMinY,
            vpMaxX,
            vpMaxY
          );
          if (subIndices.length === 0) continue;
          ctx.save();
          applyClipChain(ctx, root, unshiftedPctx);
          paintNodeList(ctx, subIndices, {
            scene,
            bitmaps: this.bitmaps,
            blurCache: this.blurCache,
            targetCanvas: canvas,
            tileOriginX: vpMinX,
            tileOriginY: vpMinY,
            worldScale,
            excludeIds: this.hiddenIds ?? undefined,
            skipOuterClipDepth: root.clips.length,
            skipOuterMaskCount: root.masks.length,
            isGesturing: true,
            disableLowLodDegrade: this.directMode
          });
          ctx.restore();
        }
      } else {
        const usedSnapshot = this.dragSnapshot.blit(
          ctx,
          scene,
          this.bitmaps,
          this.excludedIds,
          this.hiddenIds,
          worldScale,
          baseOriginX,
          baseOriginY,
          dragDx,
          dragDy
        );
        if (!usedSnapshot) {
          const activeIndices = collectVisibleExcludedIndices(
            scene,
            this.excludedIds,
            vpMinX,
            vpMinY,
            vpMaxX,
            vpMaxY
          );
          if (activeIndices.length > 0) {
            paintNodeList(ctx, activeIndices, {
              scene,
              bitmaps: this.bitmaps,
              blurCache: this.blurCache,
              targetCanvas: canvas,
              tileOriginX: vpMinX,
              tileOriginY: vpMinY,
              worldScale,
              excludeIds: this.hiddenIds ?? undefined,
              isGesturing: true,
              disableLowLodDegrade: this.directMode
            });
          }
        }
      }
    } else {
      const activeIndices = collectVisibleExcludedIndices(
        scene,
        this.excludedIds,
        vpMinX,
        vpMinY,
        vpMaxX,
        vpMaxY
      );
      if (activeIndices.length > 0) {
        paintNodeList(ctx, activeIndices, {
          scene,
          bitmaps: this.bitmaps,
          blurCache: this.blurCache,
          targetCanvas: canvas,
          tileOriginX: baseOriginX,
          tileOriginY: baseOriginY,
          worldScale,
          excludeIds: this.hiddenIds ?? undefined,
          isGesturing: true,
          disableLowLodDegrade: this.directMode
        });
      }
    }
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

function nodeIntersectsViewport(
  node: RenderNode,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): boolean {
  return (
    node.paintMaxX >= vpMinX &&
    node.paintMinX <= vpMaxX &&
    node.paintMaxY >= vpMinY &&
    node.paintMinY <= vpMaxY
  );
}

function collectVisibleSubtreeIndices(
  scene: RenderScene,
  startIdx: number,
  endIdx: number,
  allowedIds: ReadonlySet<string>,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): number[] {
  const out: number[] = [];
  let k = startIdx;
  while (k <= endIdx) {
    const node = scene.nodes[k];
    if (!allowedIds.has(node.id)) {
      k += 1;
      continue;
    }
    if (!nodeIntersectsViewport(node, vpMinX, vpMinY, vpMaxX, vpMaxY)) {
      k += 1;
      continue;
    }
    if (nodeHasTilt3D(node) && node.subtreeEndIndex > k) {
      for (let t = k; t <= node.subtreeEndIndex && t <= endIdx; t++) {
        if (allowedIds.has(scene.nodes[t].id)) out.push(t);
      }
      k = node.subtreeEndIndex + 1;
      continue;
    }
    out.push(k);
    k += 1;
  }
  return out;
}

function collectVisibleExcludedIndices(
  scene: RenderScene,
  excludedIds: ReadonlySet<string>,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): number[] {
  const out: number[] = [];
  let forceTiltEnd = -1;
  const raw: number[] = [];
  for (const id of excludedIds) {
    const node = scene.byId.get(id);
    if (node) raw.push(node.index);
  }
  raw.sort((a, b) => a - b);
  for (let i = 0; i < raw.length; i++) {
    const idx = raw[i];
    const node = scene.nodes[idx];
    if (idx <= forceTiltEnd) {
      out.push(idx);
      continue;
    }
    if (!nodeIntersectsViewport(node, vpMinX, vpMinY, vpMaxX, vpMaxY)) continue;
    out.push(idx);
    if (nodeHasTilt3D(node) && node.subtreeEndIndex > forceTiltEnd) {
      forceTiltEnd = node.subtreeEndIndex;
    }
  }
  return out;
}

function expandSubtreeIds(
  scene: RenderScene,
  rootIds: ReadonlySet<string> | null
): Set<string> | null {
  if (!rootIds || rootIds.size === 0) return null;
  const expanded = new Set<string>();
  for (const id of rootIds) {
    const node = scene.byId.get(id);
    if (!node) continue;
    for (let k = node.index; k <= node.subtreeEndIndex; k++) {
      expanded.add(scene.nodes[k].id);
    }
  }
  return expanded.size > 0 ? expanded : null;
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
