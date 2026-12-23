import type { CornerRadius, DesignElement, LiquidGlassEffect } from "../dsl/types";
import { glassDerived, liquidGlassParams } from "../dsl/liquid-glass";
import { cornerRadiiOf, effectiveCornerSmoothing } from "../geometry/shape-path";
import { isContainer } from "../geometry/tree-ops";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import {
  buildPackedPathField,
  releasePathFieldScratch,
  type AnalyticShape,
  type PackedPathField
} from "./glass-path-field";
import {
  releaseLiquidGlassGl,
  renderLiquidGlassBackdropGl,
  renderLiquidGlassOpticsGl
} from "./canvas2d-liquid-glass-gl";
import type { RenderNode } from "./scene-graph";

interface PooledSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

interface CachedOpticsNode {
  key: string;
  lastChangeMs: number;
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
  ow: number;
  oh: number;
  bytes: number;
}

const MAX_PATH_FIELD_CACHE = 24;
const MAX_PATH_FIELD_BYTES = 2 * 1024 * 1024;
const MAX_PATH_FIELD_SIDE = 192;
const MAX_OPTICS_NODE_CACHE = 32;
const MAX_OPTICS_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_SRC_SURFACE_POOL = 16;
const MAX_IDLE_BACKDROP_SIDE = 640;
const MAX_GESTURE_BACKDROP_SIDE = 320;
const MAX_IDLE_BACKDROP_PIXELS = 262144;
const MAX_GESTURE_BACKDROP_PIXELS = 40000;
const MAX_GL_OPTICS_SIDE = 384;
const MAX_SCRUB_OPTICS_SIDE = 224;
const SCRUB_WINDOW_MS = 180;

const pathFieldCache = new Map<string, PackedPathField>();
let pathFieldBytes = 0;
const opticsNodeCache = new Map<string, CachedOpticsNode>();
let opticsCacheBytes = 0;
const srcSurfacePool = new Map<string, PooledSurface>();

export function acquireBackdropSrcSurface(w: number, h: number): PooledSurface | null {
  if (typeof document === "undefined") return null;
  const rw = Math.max(1, w);
  const rh = Math.max(1, h);
  const key = `${rw}x${rh}`;
  const hit = srcSurfacePool.get(key);
  if (hit) {
    srcSurfacePool.delete(key);
    srcSurfacePool.set(key, hit);
    hit.ctx.setTransform(1, 0, 0, 1, 0, 0);
    hit.ctx.clearRect(0, 0, rw, rh);
    return hit;
  }
  const canvas = document.createElement("canvas");
  canvas.width = rw;
  canvas.height = rh;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const surf: PooledSurface = { canvas, ctx };
  if (srcSurfacePool.size >= MAX_SRC_SURFACE_POOL) {
    const oldest = srcSurfacePool.keys().next().value;
    if (oldest !== undefined) srcSurfacePool.delete(oldest);
  }
  srcSurfacePool.set(key, surf);
  return surf;
}

function getCachedPathField(
  width: number,
  height: number,
  pad: number,
  pathD: string
): PackedPathField | null {
  const scale = Math.max(0.25, Math.min(1, MAX_PATH_FIELD_SIDE / Math.max(1, width, height)));
  const key = `${width}|${height}|${pad}|${pathD}`;
  const hit = pathFieldCache.get(key);
  if (hit) {
    pathFieldCache.delete(key);
    pathFieldCache.set(key, hit);
    return hit;
  }
  const field = buildPackedPathField(width, height, pad, pathD, scale);
  if (!field) return null;
  const bytes = field.data.byteLength;
  while (
    pathFieldCache.size > 0 &&
    (pathFieldCache.size >= MAX_PATH_FIELD_CACHE || pathFieldBytes + bytes > MAX_PATH_FIELD_BYTES)
  ) {
    const oldest = pathFieldCache.keys().next().value;
    if (oldest === undefined) break;
    const removed = pathFieldCache.get(oldest);
    pathFieldCache.delete(oldest);
    if (removed) pathFieldBytes = Math.max(0, pathFieldBytes - removed.data.byteLength);
  }
  pathFieldCache.set(key, field);
  pathFieldBytes += bytes;
  return field;
}

function trimOpticsCache(keepId: string): void {
  while (
    opticsNodeCache.size > 0 &&
    (opticsNodeCache.size > MAX_OPTICS_NODE_CACHE || opticsCacheBytes > MAX_OPTICS_CACHE_BYTES)
  ) {
    let evictId: string | null = null;
    for (const [id, ent] of opticsNodeCache) {
      if (id === keepId && opticsNodeCache.size > 1) continue;
      if (ent.bytes > 0 || opticsNodeCache.size > MAX_OPTICS_NODE_CACHE) {
        evictId = id;
        break;
      }
    }
    if (!evictId) break;
    const removed = opticsNodeCache.get(evictId);
    opticsNodeCache.delete(evictId);
    if (removed) opticsCacheBytes = Math.max(0, opticsCacheBytes - removed.bytes);
    if (evictId === keepId) break;
  }
}

export function analyticShapeOf(
  el: DesignElement,
  width: number,
  height: number,
  smoothing: number,
  borderRadius?: CornerRadius,
  borderRadiusY?: CornerRadius
): AnalyticShape | null {
  if (el.type === "line" || el.type === "arrow") return null;
  if (
    el.type === "ellipse" &&
    ((el as { sweep?: number }).sweep ?? 360) >= 360 &&
    !(el as { innerRadius?: number }).innerRadius &&
    !(el as { gap?: number }).gap
  ) {
    if (width === height) {
      const r = width / 2;
      return { kind: "rect", radii: [r, r, r, r], smoothing: 0 };
    }
    return { kind: "ellipse" };
  }
  if (el.type === "rect" || el.type === "text" || el.type === "instance" || isContainer(el)) {
    if (borderRadiusY !== undefined) return null;
    const radii = cornerRadiiOf(borderRadius, width, height);
    return { kind: "rect", radii, smoothing };
  }
  return null;
}

function resolveNodeShape(node: RenderNode, w: number, h: number): AnalyticShape | null {
  const box = node.instanceBox;
  const borderRadius = box ? box.borderRadius : (node.el as { borderRadius?: CornerRadius }).borderRadius;
  const borderRadiusY = box ? box.borderRadiusY : node.el.borderRadiusY;
  const rawSmoothing = box ? box.cornerSmoothing : (node.el as { cornerSmoothing?: number }).cornerSmoothing;
  const smoothing = effectiveCornerSmoothing(rawSmoothing, borderRadius, w, h);
  return analyticShapeOf(node.el, w, h, smoothing, borderRadius, borderRadiusY);
}

export function releaseLiquidGlassSurfaces(): void {
  srcSurfacePool.clear();
  pathFieldCache.clear();
  pathFieldBytes = 0;
  opticsNodeCache.clear();
  opticsCacheBytes = 0;
  releasePathFieldScratch();
  releaseLiquidGlassGl();
}

export function findLiquidGlassEffect(node: RenderNode): LiquidGlassEffect | null {
  for (let i = 0; i < node.effects.length; i++) {
    const ef = node.effects[i];
    if (ef && ef.enabled !== false && ef.type === "liquid-glass") {
      return ef as LiquidGlassEffect;
    }
  }
  return null;
}

export interface LiquidGlassBackdropOptions {
  isGesturing?: boolean;
  backdropCanvas?: AnyCanvas;
  backdropOriginX?: number;
  backdropOriginY?: number;
}

export function paintLiquidGlassBackdrop(
  ctx: Any2DContext,
  targetCanvas: AnyCanvas,
  node: RenderNode,
  path: Path2D,
  effect: LiquidGlassEffect,
  worldScale: number,
  tileOriginX: number,
  tileOriginY: number,
  opts?: LiquidGlassBackdropOptions
): void {
  if (typeof document === "undefined" || !node.invMatrix) return;
  const params = liquidGlassParams(effect);
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const dv = glassDerived(params, w, h);

  const frostPx = Math.min(48, dv.frostPx * worldScale);
  const refractActive = params.refraction > 0.01;
  const refractPeak = refractActive ? Math.max(dv.peakR, dv.peakB) * worldScale : 0;
  const padPx = Math.ceil(Math.max(frostPx * 2, refractPeak) + 6);

  const tx0 = Math.max(0, Math.floor((node.minX - tileOriginX) * worldScale) - padPx);
  const ty0 = Math.max(0, Math.floor((node.minY - tileOriginY) * worldScale) - padPx);
  const tx1 = Math.min(targetCanvas.width, Math.ceil((node.maxX - tileOriginX) * worldScale) + padPx);
  const ty1 = Math.min(targetCanvas.height, Math.ceil((node.maxY - tileOriginY) * worldScale) + padPx);
  const sw = tx1 - tx0;
  const sh = ty1 - ty0;
  if (sw <= 1 || sh <= 1) return;

  const isGesturing = Boolean(opts?.isGesturing);
  const maxPixels = isGesturing ? MAX_GESTURE_BACKDROP_PIXELS : MAX_IDLE_BACKDROP_PIXELS;
  const maxSide = isGesturing ? MAX_GESTURE_BACKDROP_SIDE : MAX_IDLE_BACKDROP_SIDE;
  const areaScale = sw * sh > maxPixels ? Math.sqrt(maxPixels / (sw * sh)) : 1;
  const sideScale = Math.min(1, maxSide / Math.max(sw, sh));
  const refractScale = Math.min(areaScale, sideScale);
  const rw = Math.max(2, Math.round(sw * refractScale));
  const rh = Math.max(2, Math.round(sh * refractScale));

  const srcSurf = acquireBackdropSrcSurface(rw, rh);
  if (!srcSurf) return;
  srcSurf.ctx.save();
  if (opts?.backdropCanvas && opts.backdropOriginX !== undefined && opts.backdropOriginY !== undefined) {
    const worldX0 = tileOriginX + tx0 / Math.max(1e-4, worldScale);
    const worldY0 = tileOriginY + ty0 / Math.max(1e-4, worldScale);
    const bx0 = (worldX0 - opts.backdropOriginX) * worldScale;
    const by0 = (worldY0 - opts.backdropOriginY) * worldScale;
    srcSurf.ctx.drawImage(opts.backdropCanvas as CanvasImageSource, bx0, by0, sw, sh, 0, 0, rw, rh);
  }
  srcSurf.ctx.drawImage(targetCanvas as CanvasImageSource, tx0, ty0, sw, sh, 0, 0, rw, rh);
  srcSurf.ctx.restore();

  const analytic = resolveNodeShape(node, w, h);
  const pathField =
    !analytic && refractActive ? getCachedPathField(w, h, 4, node.shapePathD) : null;

  const glCanvas = renderLiquidGlassBackdropGl({
    srcCanvas: srcSurf.canvas,
    rw,
    rh,
    w,
    h,
    frostPx,
    analytic,
    pathField,
    depth: dv.depth,
    peakR: refractActive ? dv.peakR : 0,
    peakG: refractActive ? dv.peakG : 0,
    peakB: refractActive ? dv.peakB : 0,
    chromatic: refractActive && params.dispersion > 0.001,
    inv: node.invMatrix,
    wm: node.worldMatrix,
    tileOriginX,
    tileOriginY,
    tx0,
    ty0,
    worldScale,
    refractScale
  });
  if (!glCanvas) return;

  ctx.save();
  ctx.clip(path, node.fillRule);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(glCanvas, 0, 0, rw, rh, tx0, ty0, sw, sh);
  ctx.restore();
}

export function paintLiquidGlassOptics(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  effect: LiquidGlassEffect,
  worldScale: number
): void {
  if (typeof document === "undefined") return;
  const params = liquidGlassParams(effect);
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const dv = glassDerived(params, w, h);
  if (dv.intensity <= 0.001) return;

  const maxDim = Math.max(w, h);
  const quantizedScale = Math.round(Math.max(0.5, Math.min(2, worldScale)) * 2) / 2;
  const optScale = Math.max(0.5, Math.min(quantizedScale, MAX_GL_OPTICS_SIDE / maxDim));
  const ow = Math.max(2, Math.round(w * optScale));
  const oh = Math.max(2, Math.round(h * optScale));
  const analytic = resolveNodeShape(node, w, h);
  const shapeKey = analytic
    ? analytic.kind === "ellipse"
      ? "e"
      : `r:${analytic.radii.join(",")}:${analytic.smoothing.toFixed(2)}`
    : `p:${node.shapePathD.length}`;
  const cacheKey = `${w}|${h}|${ow}x${oh}|${shapeKey}|${dv.depth.toFixed(2)}|${dv.lx.toFixed(3)}|${dv.ly.toFixed(3)}|${dv.intensity.toFixed(3)}|${dv.spread.toFixed(3)}`;

  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  const entry = opticsNodeCache.get(node.id);
  if (entry && entry.key === cacheKey && entry.canvas) {
    opticsNodeCache.delete(node.id);
    opticsNodeCache.set(node.id, entry);
    ctx.save();
    ctx.clip(path, node.fillRule);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(entry.canvas, 0, 0, entry.ow, entry.oh, 0, 0, node.width, node.height);
    ctx.restore();
    return;
  }

  const isScrubbing = Boolean(entry && entry.key !== cacheKey && now - entry.lastChangeMs < SCRUB_WINDOW_MS);
  const renderScale = isScrubbing ? Math.min(optScale, MAX_SCRUB_OPTICS_SIDE / maxDim) : optScale;
  const rw = Math.max(2, Math.round(w * renderScale));
  const rh = Math.max(2, Math.round(h * renderScale));
  const pathField = !analytic ? getCachedPathField(w, h, 4, node.shapePathD) : null;

  const glCanvas = renderLiquidGlassOpticsGl({
    ow: rw,
    oh: rh,
    w,
    h,
    aaScale: renderScale,
    analytic,
    pathField,
    depth: dv.depth,
    lx: dv.lx,
    ly: dv.ly,
    intensity: dv.intensity,
    spread: dv.spread
  });
  if (!glCanvas) return;

  if (entry && entry.key === cacheKey && !isScrubbing) {
    // 2nd consecutive hit with stable key: promote to cached 2D canvas for zero-GL pan/drag
    const canvas = document.createElement("canvas");
    canvas.width = rw;
    canvas.height = rh;
    const octx = canvas.getContext("2d");
    if (octx) {
      octx.drawImage(glCanvas, 0, 0, rw, rh, 0, 0, rw, rh);
      opticsCacheBytes = Math.max(0, opticsCacheBytes - entry.bytes);
      const bytes = rw * rh * 4;
      entry.canvas = canvas;
      entry.ctx = octx;
      entry.ow = rw;
      entry.oh = rh;
      entry.bytes = bytes;
      opticsCacheBytes += bytes;
      opticsNodeCache.delete(node.id);
      opticsNodeCache.set(node.id, entry);
      trimOpticsCache(node.id);
    }
  } else {
    // 1st-seen or actively scrubbing: draw directly from WebGL without extra 2D readback/allocation
    if (entry) {
      opticsCacheBytes = Math.max(0, opticsCacheBytes - entry.bytes);
      entry.key = cacheKey;
      entry.lastChangeMs = now;
      entry.canvas = null;
      entry.ctx = null;
      entry.ow = rw;
      entry.oh = rh;
      entry.bytes = 0;
      opticsNodeCache.delete(node.id);
      opticsNodeCache.set(node.id, entry);
    } else {
      opticsNodeCache.set(node.id, {
        key: cacheKey,
        lastChangeMs: now,
        canvas: null,
        ctx: null,
        ow: rw,
        oh: rh,
        bytes: 0
      });
      trimOpticsCache(node.id);
    }
  }

  ctx.save();
  ctx.clip(path, node.fillRule);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(glCanvas, 0, 0, rw, rh, 0, 0, node.width, node.height);
  ctx.restore();
}
