import { BitmapCache } from "./bitmap-cache";
import { getEffectScratchBytes, releaseEffectScratchSurfaces } from "./canvas2d-effects";
import { getGroupScratchBytes, paintNodeList, paintWithNonClipMasks, releaseGroupScratchSurfaces, trimGroupScratchSurfaces } from "./canvas2d-group";
import { hasNonClipMask } from "./display-list";
import { releaseLiquidGlassSurfaces } from "./canvas2d-liquid-glass";
import { applyClipChain, LargeBlurCache } from "./canvas2d-painter";
import { clearPatternTileCache } from "./canvas2d-patterns";
import { clearShaderTileCache, hasAnimatedShaderPaints, isShaderAnimationActive, subscribeShaderPreview } from "./canvas2d-shader";
import { invalidateTextLayoutCache } from "./canvas2d-text";
import { DragSnapshotCache } from "./drag-snapshot";
import { hitTestElement, hitTestScene, type HitTestOptions } from "./hit-test";
import { EngineMemoryBudget, resolveDefaultMemoryBudgetBytes } from "./memory-budget";
import {
  blitVisibleTiles,
  collectVisibleExcludedIndices,
  collectVisibleSubtreeIndices,
  computeOverviewTileCoords,
  computeSceneOverviewLod,
  expandSubtreeIds,
  hasVisibleNodeAboveExcluded,
  mergeIdSets,
  nowMs,
  rootsShareOuterClipAndMask,
  setsEqual
} from "./renderer-helpers";
import { clearRootSubtreeCache } from "./scene-cache";
import { diffSceneDirtyRects, type RenderNode, type RenderScene, type SceneRect } from "./scene-graph";
import { TileCache, tileIntersectsScene } from "./tile-cache";
import { lodScale, MAX_LOD, tileWorldBounds, visibleTilesForViewport, type TileCoord } from "./tile-key";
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
const IDLE_RASTER_BUDGET_MS = 6;
const PREFETCH_RASTER_BUDGET_MS = 3;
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
  private clearDragOnNextScene = false;
  private lastRenderZoom = -1;
  private lastViewLod: number | null = null;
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
        this.tiles.markAllStale(this.lastViewLod ?? undefined);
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
        if (unmapped) this.tiles.markAllStale(this.lastViewLod ?? undefined);
        else if (rects.length > 0) this.tiles.markRectsStale(rects, this.lastViewLod ?? undefined);
      }
      for (const listener of this.asyncListeners) listener();
    });
    this.unsubVideoPosters?.();
    this.unsubVideoPosters = onVideoPosterReady((uri) => {
      this.dragSnapshot.invalidate();
      this.blurCache.clear();
      if (!this.scene) {
        this.tiles.markAllStale(this.lastViewLod ?? undefined);
      } else {
        const hit = this.scene.assetRectsByUri.get(uri);
        if (hit && hit.length > 0) this.tiles.markRectsStale(hit, this.lastViewLod ?? undefined);
        else this.tiles.markAllStale(this.lastViewLod ?? undefined);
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
    this.clearDragOnNextScene = false;
    this.lastRenderZoom = -1;
    this.lastViewLod = null;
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
    this.tiles.markAllStale(this.lastViewLod ?? undefined);
  }

  setScene(scene: RenderScene, pageId?: string | null): void {
    const prev = this.scene;
    const switchedPage = pageId !== undefined && this.pageId !== null && pageId !== this.pageId;
    if (pageId !== undefined) this.pageId = pageId;
    const clearingDeferredDrag = this.clearDragOnNextScene && prev !== scene;
    if (clearingDeferredDrag) {
      this.clearDragOnNextScene = false;
      this.dragPreview = null;
      this.dragSnapshot.clear();
    }
    if (prev === scene && !switchedPage) return;
    if (!this.directMode) {
      if (!prev || switchedPage) {
        this.tiles.invalidateAll();
        if (switchedPage) {
          this.blurCache.clear();
          this.pageSwitchBurst = true;
        }
      } else {
        const dirty = diffSceneDirtyRects(prev, scene, clearingDeferredDrag ? null : this.excludedIds);
        const keepLod = this.lastViewLod ?? undefined;
        if (!dirty) {
          this.tiles.markAllStale(keepLod);
        } else if (dirty.length > 0) {
          this.tiles.markRectsStale(dirty, keepLod);
          this.tiles.stampRevision(scene.revision);
        } else {
          this.tiles.stampRevision(scene.revision);
        }
      }
    }
    if (clearingDeferredDrag) {
      this.excludedIds = null;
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

  deferClearDragPreview(): void {
    if (!this.dragPreview) return;
    this.clearDragOnNextScene = true;
  }

  isDragClearPending(): boolean {
    return this.clearDragOnNextScene;
  }

  setDragPreview(rootIds: ReadonlySet<string> | null, dx: number, dy: number): void {
    this.clearDragOnNextScene = false;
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
      this.tiles.markRectsStale(this.scene.textRects, this.lastViewLod ?? undefined);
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
        this.tiles.markRectsStale([{ minX, minY, maxX, maxY }], this.lastViewLod ?? undefined);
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
    if (rects.length > 0) this.tiles.markRectsStale(rects, this.lastViewLod ?? undefined);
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

    const hasExcluded = Boolean(this.excludedIds && this.excludedIds.size > 0);
    const canBypassExcludedInPlace =
      hasExcluded &&
      !this.dragPreview &&
      hasVisibleNodeAboveExcluded(
        scene,
        this.excludedIds!,
        this.hiddenIds,
        0,
        0,
        minWX,
        minWY,
        maxWX,
        maxWY
      );

    if (this.directMode || animateShaders || highZoomDirect || canBypassExcludedInPlace) {
      const hitIndices = queriedHitIndices ?? scene.spatial.queryRect(minWX, minWY, maxWX, maxWY);
      if (
        this.directMode ||
        animateShaders ||
        canBypassExcludedInPlace ||
        hitIndices.length <= DIRECT_RENDER_NODE_LIMIT
      ) {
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
          excludeIds: (this.directMode && !canBypassExcludedInPlace ? skipInTiles : this.hiddenIds) ?? undefined,
          isGesturing,
          disableLowLodDegrade: this.directMode,
          liveShaderTime,
          shaderResolutionScale,
          animatedShaderIds: allowedAnimatedIds
        });
        if (this.directMode && hasExcluded && !canBypassExcludedInPlace) {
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
    const isZooming =
      isGesturing && this.lastRenderZoom > 0 && Math.abs(zoom - this.lastRenderZoom) > 1e-4;
    this.lastRenderZoom = zoom;

    const { lod: viewLod, tiles: visibleCoords } = visibleTilesForViewport(
      panX,
      panY,
      zoom,
      this.viewWidth,
      this.viewHeight,
      dpr,
      0
    );
    if (this.lastViewLod !== null && this.lastViewLod !== viewLod) {
      this.tiles.pruneStaleOtherLods(viewLod);
    }
    this.lastViewLod = viewLod;

    const overviewLod = computeSceneOverviewLod(scene);
    const budget = isGesturing
      ? GESTURE_RASTER_BUDGET_MS
      : bursting
        ? PAGE_SWITCH_RASTER_BUDGET_MS
        : IDLE_RASTER_BUDGET_MS;
    const prevFrameMs = this.stats.lastFrameMs;
    const maxVisibleNonEmpty = bursting
      ? 12
      : isGesturing
        ? 1
        : prevFrameMs > 12
          ? 1
          : prevFrameMs > 6
            ? 2
            : 3;
    let rasterized = 0;
    let remaining = 0;
    if (
      !isGesturing &&
      overviewLod < viewLod &&
      scene.nodes.length > 0 &&
      (!skipInTiles || skipInTiles.size === 0)
    ) {
      const ovAll = computeOverviewTileCoords(scene, overviewLod);
      const missingOv: TileCoord[] = [];
      for (let i = 0; i < ovAll.length; i++) {
        if (!this.tiles.get(ovAll[i].key, scene.revision)) missingOv.push(ovAll[i]);
      }
      if (missingOv.length > 0) {
        const ovRes = this.tiles.rasterizeBudgeted(
          scene,
          this.bitmaps,
          missingOv,
          Math.min(3, budget),
          this.backgroundColor,
          undefined,
          false,
          this.blurCache,
          {
            checkInputPending: !bursting,
            protectedMaxLod: overviewLod,
            maxNonEmptyTiles: bursting ? 4 : 1
          }
        );
        rasterized += ovRes.rasterized;
        remaining += ovRes.remaining;
      }
    }
    const visBudget = Math.max(1, budget - (nowMs() - t0));
    const visRes = this.tiles.rasterizeBudgeted(
      scene,
      this.bitmaps,
      visibleCoords,
      visBudget,
      this.backgroundColor,
      skipInTiles ?? undefined,
      isGesturing,
      this.blurCache,
      {
        deferIfFallback: isZooming,
        checkInputPending: !isGesturing && !bursting,
        protectedMaxLod: overviewLod,
        maxNonEmptyTiles: maxVisibleNonEmpty
      }
    );
    rasterized += visRes.rasterized;
    remaining += visRes.remaining;

    if (!isGesturing && !bursting && remaining === 0) {
      const elapsed = nowMs() - t0;
      const prefetchBudget = Math.max(0, Math.min(PREFETCH_RASTER_BUDGET_MS, IDLE_RASTER_BUDGET_MS - elapsed));
      if (prefetchBudget >= 0.5) {
        const prefetchCoords: TileCoord[] = [];
        const { tiles: ringCoords } = visibleTilesForViewport(
          panX,
          panY,
          zoom,
          this.viewWidth,
          this.viewHeight,
          dpr,
          1
        );
        const visKeys = new Set<string>();
        for (let i = 0; i < visibleCoords.length; i++) visKeys.add(visibleCoords[i].key);
        for (let i = 0; i < ringCoords.length; i++) {
          const c = ringCoords[i];
          if (visKeys.has(c.key)) continue;
          const b = tileWorldBounds(c.lod, c.tx, c.ty);
          if (!tileIntersectsScene(scene, b.x, b.y, b.x + b.size, b.y + b.size)) continue;
          if (!this.tiles.get(c.key, scene.revision)) prefetchCoords.push(c);
        }
        if (prefetchCoords.length > 0) {
          const pfRes = this.tiles.rasterizeBudgeted(
            scene,
            this.bitmaps,
            prefetchCoords,
            prefetchBudget,
            this.backgroundColor,
            skipInTiles ?? undefined,
            false,
            this.blurCache,
            {
              checkInputPending: true,
              protectedMaxLod: overviewLod,
              maxNonEmptyTiles: 1
            }
          );
          rasterized += pfRes.rasterized;
          remaining += pfRes.remaining;
        }
      }
    }
    if (bursting) this.pageSwitchBurst = false;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = isGesturing ? "low" : "medium";

    const transparentBg = !this.backgroundColor || this.backgroundColor === "transparent";
    const { blitted, fallback } = blitVisibleTiles(
      ctx,
      this.tiles,
      scene,
      visibleCoords,
      panX,
      panY,
      zoom,
      dpr,
      canvas.width,
      canvas.height,
      transparentBg
    );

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
        const sharedRoot = roots.length > 0 && rootsShareOuterClipAndMask(roots) ? roots[0] : null;
        let usedClippedSnapshot = false;
        if (sharedRoot) {
          const snapOpts = {
            skipOuterClipDepth: sharedRoot.clips.length,
            skipOuterMaskCount: sharedRoot.masks.length,
            allowOuterClipAndMask: true,
            blurCache: this.blurCache
          };
          ctx.save();
          applyClipChain(ctx, sharedRoot, unshiftedPctx);
          if (hasNonClipMask(sharedRoot.masks)) {
            let bMinX = Infinity;
            let bMinY = Infinity;
            let bMaxX = -Infinity;
            let bMaxY = -Infinity;
            for (const id of this.excludedIds) {
              const n = scene.byId.get(id);
              if (!n) continue;
              if (n.paintMinX < bMinX) bMinX = n.paintMinX;
              if (n.paintMinY < bMinY) bMinY = n.paintMinY;
              if (n.paintMaxX > bMaxX) bMaxX = n.paintMaxX;
              if (n.paintMaxY > bMaxY) bMaxY = n.paintMaxY;
            }
            if (bMinX <= bMaxX && bMinY <= bMaxY) {
              usedClippedSnapshot = paintWithNonClipMasks(
                ctx,
                sharedRoot.masks,
                unshiftedPctx,
                bMinX + dragDx,
                bMinY + dragDy,
                bMaxX + dragDx,
                bMaxY + dragDy,
                (layerCtx, layerOriginX, layerOriginY, effScale) =>
                  this.dragSnapshot.blit(
                    layerCtx,
                    scene,
                    this.bitmaps,
                    this.excludedIds!,
                    this.hiddenIds,
                    effScale,
                    layerOriginX,
                    layerOriginY,
                    dragDx,
                    dragDy,
                    snapOpts
                  )
              );
            }
          } else {
            usedClippedSnapshot = this.dragSnapshot.blit(
              ctx,
              scene,
              this.bitmaps,
              this.excludedIds,
              this.hiddenIds,
              worldScale,
              baseOriginX,
              baseOriginY,
              dragDx,
              dragDy,
              snapOpts
            );
          }
          ctx.restore();
        }
        if (!usedClippedSnapshot) {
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
          dragDy,
          { blurCache: this.blurCache }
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
