import type { BitmapCache } from "./bitmap-cache";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import { paintNodeList } from "./canvas2d-group";
import type { LargeBlurCache } from "./canvas2d-painter";
import type { EngineMemoryBudget } from "./memory-budget";
import type { RenderScene } from "./scene-graph";

export interface DragSnapshotBlitOptions {
  skipOuterClipDepth?: number;
  skipOuterMaskCount?: number;
  allowOuterClipAndMask?: boolean;
  blurCache?: LargeBlurCache;
}

const SNAPSHOT_NODE_THRESHOLD = 24;
const MAX_SNAPSHOT_DIM = 2048;

interface CachedDragSnapshot {
  sceneRevision: number;
  rootKey: string;
  hiddenKey: string;
  worldMinX: number;
  worldMinY: number;
  worldW: number;
  worldH: number;
  requestedScale: number;
  renderScale: number;
  pixelW: number;
  pixelH: number;
  canvas: AnyCanvas;
}

function createSnapshotSurface(w: number, h: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d") as Any2DContext | null;
    return ctx ? { canvas, ctx } : null;
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d") as Any2DContext | null;
    return ctx ? { canvas, ctx } : null;
  }
  return null;
}

function keyOfSet(s: ReadonlySet<string> | null): string {
  if (!s || s.size === 0) return "";
  if (s.size === 1) return s.values().next().value ?? "";
  return Array.from(s).sort().join(",");
}

export class DragSnapshotCache {
  private readonly budget: EngineMemoryBudget | null;
  private entry: CachedDragSnapshot | null = null;
  private surface: { canvas: AnyCanvas; ctx: Any2DContext } | null = null;
  private lastExcludedRef: ReadonlySet<string> | null = null;
  private lastRootKey = "";
  private lastHiddenRef: ReadonlySet<string> | null = null;
  private lastHiddenKey = "";

  constructor(budget?: EngineMemoryBudget) {
    this.budget = budget ?? null;
  }

  getTotalBytes(): number {
    return this.surface ? this.surface.canvas.width * this.surface.canvas.height * 4 : 0;
  }

  clear(): void {
    this.entry = null;
    this.surface = null;
    this.lastExcludedRef = null;
    this.lastHiddenRef = null;
    this.budget?.setSnapshotBytes(0);
  }

  invalidate(): void {
    this.entry = null;
  }

  blit(
    ctx: Any2DContext,
    scene: RenderScene,
    bitmaps: BitmapCache,
    excludedIds: ReadonlySet<string>,
    hiddenIds: ReadonlySet<string> | null,
    worldScale: number,
    baseOriginX: number,
    baseOriginY: number,
    dragDx: number,
    dragDy: number,
    options?: DragSnapshotBlitOptions
  ): boolean {
    if (excludedIds.size <= SNAPSHOT_NODE_THRESHOLD) return false;

    if (excludedIds !== this.lastExcludedRef) {
      this.lastExcludedRef = excludedIds;
      this.lastRootKey = keyOfSet(excludedIds);
    }
    if (hiddenIds !== this.lastHiddenRef) {
      this.lastHiddenRef = hiddenIds;
      this.lastHiddenKey = keyOfSet(hiddenIds);
    }
    const rootKey = this.lastRootKey;
    const hiddenKey = this.lastHiddenKey;

    let snap = this.entry;
    const scaleValid =
      snap !== null &&
      snap.sceneRevision === scene.revision &&
      snap.rootKey === rootKey &&
      snap.hiddenKey === hiddenKey &&
      Math.abs(snap.requestedScale - worldScale) / Math.max(0.01, worldScale) < 0.15;

    if (!scaleValid) {
      snap = this.buildSnapshot(scene, bitmaps, excludedIds, hiddenIds, worldScale, rootKey, hiddenKey, options);
      this.entry = snap;
    }
    if (!snap) return false;

    const dx = (snap.worldMinX + dragDx - baseOriginX) * worldScale;
    const dy = (snap.worldMinY + dragDy - baseOriginY) * worldScale;
    const dw = snap.worldW * worldScale;
    const dh = snap.worldH * worldScale;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(snap.canvas as CanvasImageSource, 0, 0, snap.pixelW, snap.pixelH, dx, dy, dw, dh);
    ctx.restore();
    return true;
  }

  private buildSnapshot(
    scene: RenderScene,
    bitmaps: BitmapCache,
    excludedIds: ReadonlySet<string>,
    hiddenIds: ReadonlySet<string> | null,
    worldScale: number,
    rootKey: string,
    hiddenKey: string,
    options?: DragSnapshotBlitOptions
  ): CachedDragSnapshot | null {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const indices: number[] = [];
    const allowOuter = Boolean(options?.allowOuterClipAndMask);

    for (const id of excludedIds) {
      const node = scene.byId.get(id);
      if (!node) continue;
      const parent = node.parentIndex >= 0 ? scene.nodes[node.parentIndex] : null;
      const isDraggedRoot = !parent || !excludedIds.has(parent.id);
      if (!allowOuter && isDraggedRoot && (node.clips.length > 0 || node.masks.length > 0)) return null;
      if (isDraggedRoot && node.blendMode && node.blendMode !== "normal" && node.blendMode !== "pass-through") return null;
      if (isDraggedRoot) {
        for (let e = 0; e < node.effects.length; e++) {
          const ef = node.effects[e];
          if (!ef || ef.enabled === false) continue;
          if (ef.type === "backdrop-blur" || ef.type === "liquid-glass") return null;
        }
      }
      indices.push(node.index);
      if (node.paintMinX < minX) minX = node.paintMinX;
      if (node.paintMinY < minY) minY = node.paintMinY;
      if (node.paintMaxX > maxX) maxX = node.paintMaxX;
      if (node.paintMaxY > maxY) maxY = node.paintMaxY;
    }

    if (indices.length === 0 || !Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;
    indices.sort((a, b) => a - b);

    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);
    const fitScale = MAX_SNAPSHOT_DIM / Math.max(worldW, worldH);
    const renderScale = Math.max(0.05, Math.min(worldScale, fitScale));
    const pixelW = Math.max(1, Math.min(MAX_SNAPSHOT_DIM, Math.ceil(worldW * renderScale)));
    const pixelH = Math.max(1, Math.min(MAX_SNAPSHOT_DIM, Math.ceil(worldH * renderScale)));

    if (!this.surface) {
      this.surface = createSnapshotSurface(pixelW, pixelH);
    } else if (this.surface.canvas.width < pixelW || this.surface.canvas.height < pixelH) {
      this.surface.canvas.width = Math.max(this.surface.canvas.width, pixelW);
      this.surface.canvas.height = Math.max(this.surface.canvas.height, pixelH);
    }
    if (!this.surface) return null;
    this.budget?.setSnapshotBytes(this.getTotalBytes());

    const { canvas, ctx } = this.surface;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.filter = "none";
    ctx.clearRect(0, 0, pixelW, pixelH);

    paintNodeList(ctx, indices, {
      scene,
      bitmaps,
      blurCache: options?.blurCache,
      targetCanvas: canvas,
      tileOriginX: minX,
      tileOriginY: minY,
      worldScale: renderScale,
      excludeIds: hiddenIds ?? undefined,
      skipOuterClipDepth: options?.skipOuterClipDepth,
      skipOuterMaskCount: options?.skipOuterMaskCount,
      isGesturing: true
    });

    return {
      sceneRevision: scene.revision,
      rootKey,
      hiddenKey,
      worldMinX: minX,
      worldMinY: minY,
      worldW,
      worldH,
      requestedScale: worldScale,
      renderScale,
      pixelW,
      pixelH,
      canvas
    };
  }
}
