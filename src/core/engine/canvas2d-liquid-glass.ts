import type { CornerRadius, LiquidGlassEffect } from "../dsl/types";
import { glassDerived, glassProfile, liquidGlassParams, type GlassDerived } from "../dsl/liquid-glass";
import { effectiveCornerSmoothing } from "../geometry/shape-path";
import { analyticShapeOf } from "../../ui/canvas/liquid-glass";
import { evalAnalyticSdf, samplePathField, type AnalyticShape } from "../../ui/canvas/glass-field";

type CachedPathField = NonNullable<ReturnType<typeof samplePathField>>;
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import { releaseLiquidGlassGl, renderLiquidGlassGl } from "./canvas2d-liquid-glass-gl";
import type { RenderNode } from "./scene-graph";

interface CachedGlassOptics {
  light: HTMLCanvasElement | null;
  dark: HTMLCanvasElement | null;
  width: number;
  height: number;
}

interface PooledSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

const MAX_OPTICS_CACHE = 128;
const MAX_PATH_FIELD_CACHE = 48;
const opticsCache = new Map<string, CachedGlassOptics>();
const pathFieldCache = new Map<string, CachedPathField>();
let glSrcSurface: PooledSurface | null = null;
let cpuSrcSurface: PooledSurface | null = null;
let cpuOutSurface: PooledSurface | null = null;

const BEVEL_PER_DEPTH = 1 / 0.35;
const INNER_GAIN = 1.5;
const DEEP_GAIN = 0.8;
const RING_GAIN = 0.8;
const RIM_LINE_GAIN = 1.1;
const RIM_GLOW_GAIN = 0.22;
const CAUSTIC_GAIN = 0.07;
const GAMMA = 1 / 2.2;

function smooth01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = Math.max(1, w);
  c.height = Math.max(1, h);
  return c;
}

function acquirePooledSurface(
  slot: "glSrc" | "cpuSrc" | "cpuOut",
  w: number,
  h: number
): PooledSurface | null {
  if (typeof document === "undefined") return null;
  const rw = Math.max(1, w);
  const rh = Math.max(1, h);
  let current = slot === "glSrc" ? glSrcSurface : slot === "cpuSrc" ? cpuSrcSurface : cpuOutSurface;
  if (!current) {
    const canvas = document.createElement("canvas");
    canvas.width = rw;
    canvas.height = rh;
    const ctx = canvas.getContext("2d", slot === "cpuSrc" ? { willReadFrequently: true } : undefined);
    if (!ctx) return null;
    current = { canvas, ctx };
    if (slot === "glSrc") glSrcSurface = current;
    else if (slot === "cpuSrc") cpuSrcSurface = current;
    else cpuOutSurface = current;
    return current;
  }
  if (current.canvas.width !== rw || current.canvas.height !== rh) {
    current.canvas.width = rw;
    current.canvas.height = rh;
  } else {
    current.ctx.setTransform(1, 0, 0, 1, 0, 0);
    current.ctx.clearRect(0, 0, rw, rh);
  }
  return current;
}

function getCachedPathField(
  width: number,
  height: number,
  pad: number,
  pathD: string,
  scale: number
): CachedPathField | null {
  const key = `${width}|${height}|${pad}|${scale.toFixed(2)}|${pathD}`;
  const hit = pathFieldCache.get(key);
  if (hit) {
    pathFieldCache.delete(key);
    pathFieldCache.set(key, hit);
    return hit;
  }
  const field = samplePathField(width, height, pad, pathD, scale);
  if (!field) return null;
  if (pathFieldCache.size >= MAX_PATH_FIELD_CACHE) {
    const oldest = pathFieldCache.keys().next().value;
    if (oldest !== undefined) pathFieldCache.delete(oldest);
  }
  pathFieldCache.set(key, field);
  return field;
}

export function releaseLiquidGlassSurfaces(): void {
  glSrcSurface = null;
  cpuSrcSurface = null;
  cpuOutSurface = null;
  opticsCache.clear();
  pathFieldCache.clear();
  releaseLiquidGlassGl();
}

function buildOpticsCanvases(
  width: number,
  height: number,
  dv: GlassDerived,
  scale: number,
  analytic: AnalyticShape | null,
  pathD: string,
  cacheKey: string
): CachedGlassOptics {
  const hit = opticsCache.get(cacheKey);
  if (hit) return hit;

  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const empty: CachedGlassOptics = { light: null, dark: null, width, height };
  if (typeof document === "undefined" || dv.intensity <= 0.001) return empty;

  const darkCanvas = makeCanvas(w, h);
  const lightCanvas = makeCanvas(w, h);
  const dCtx = darkCanvas?.getContext("2d");
  const lCtx = lightCanvas?.getContext("2d");
  if (!darkCanvas || !lightCanvas || !dCtx || !lCtx) return empty;

  const darkImg = dCtx.createImageData(w, h);
  const lightImg = lCtx.createImageData(w, h);
  const dd = darkImg.data;
  const ld = lightImg.data;

  const si = dv.intensity;
  const depth = dv.depth;
  const bevel = depth * BEVEL_PER_DEPTH;
  const inner = 0.1 * si;
  const innerStart = 0.024 * bevel;
  const innerEnd = 0.19 * bevel;
  const deepStart = 0.13 * bevel;
  const deepEnd = 0.73 * bevel;
  const ringCenter = 0.45 * bevel;
  const ringInv = 1 / Math.max(0.26 * bevel, 1e-3);
  const lx = dv.lx;
  const ly = dv.ly;
  const invScale = 1 / scale;
  const invDepth = 1 / Math.max(depth, 1e-3);
  const rimFeather = 0.1 + 3.0 * dv.spread;
  const rimInset = Math.max(0.35, rimFeather * 0.85);
  const reach = Math.max(bevel + 2, rimInset + rimFeather + 2, rimFeather * 4 + 2);

  let hasDark = false;
  let hasLight = false;

  const writePixel = (i: number, j: number, d: number, nx: number, ny: number, cov: number) => {
    if (cov <= 0) return;
    const inward = d < 0 ? -d : 0;
    const t = Math.min(1, inward * invDepth);
    const up = ny < 0 ? -ny : 0;
    const down = ny > 0 ? ny : 0;
    const left = nx < 0 ? -nx : 0;
    const right = nx > 0 ? nx : 0;

    const innerBand = 1 - smooth01(innerStart, innerEnd, inward);
    const deepBand = 1 - smooth01(deepStart, deepEnd, inward);
    const ringArg = (inward - ringCenter) * ringInv;
    const ring = Math.exp(-ringArg * ringArg);

    let lin = 1 - innerBand * (up + left * 0.6 + right * 0.3 + down * 0.15) * inner * INNER_GAIN;
    lin *= 1 - deepBand * left * inner * DEEP_GAIN;
    lin *= 1 - ring * (right * 0.9 + up * 0.5 + left * 0.4 + down * 0.3) * inner * RING_GAIN;
    const darkAlpha = (1 - Math.pow(clamp01(lin), GAMMA)) * cov;

    const dot = nx * lx + ny * ly;
    const facing = dot > 0 ? dot : 0;
    const away = dot < 0 ? -dot : 0;
    const env = 0.035 + 0.95 * facing * facing + 0.35 * away * away;
    const line = 1 - smooth01(0, rimFeather, Math.abs(inward - rimInset));
    const glow = Math.exp(-inward / Math.max(0.35, rimFeather * 1.6)) * RIM_GLOW_GAIN;
    const rim = (line * RIM_LINE_GAIN + glow) * env;
    const caustic = smooth01(0.72, 0.98, 1 - t) * down * CAUSTIC_GAIN;
    const lightAlpha = clamp01((rim + caustic) * si) * cov;

    const o = (j * w + i) * 4;
    if (darkAlpha > 0.002) {
      dd[o + 3] = Math.round(clamp01(darkAlpha) * 255);
      hasDark = true;
    }
    if (lightAlpha > 0.002) {
      const sum = rim + caustic;
      const warm = sum > 1e-6 ? caustic / sum : 0;
      ld[o] = 255;
      ld[o + 1] = Math.round(255 * (1 - 0.08 * warm));
      ld[o + 2] = Math.round(255 * (1 - 0.14 * warm));
      ld[o + 3] = Math.round(lightAlpha * 255);
      hasLight = true;
    }
  };

  if (analytic) {
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * invScale;
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) * invScale;
        const sSample = evalAnalyticSdf(x, y, width, height, analytic);
        const cov = clamp01(0.5 - sSample.d * scale);
        writePixel(i, j, sSample.d, sSample.nx, sSample.ny, cov);
      }
    }
  } else {
    const pad = Math.max(4, Math.ceil(reach) + 2);
    const padPx = Math.round(pad * scale);
    const field = getCachedPathField(width, height, pad, pathD, scale);
    if (!field) return empty;
    for (let j = 0; j < h; j++) {
      const sj = j + padPx;
      if (sj >= field.h) break;
      const rowBase = sj * field.w;
      for (let i = 0; i < w; i++) {
        const siIdx = i + padPx;
        if (siIdx >= field.w) break;
        const k = rowBase + siIdx;
        const cov = field.cov[k];
        if (cov <= 0) continue;
        writePixel(i, j, field.d[k], field.nx[k], field.ny[k], cov);
      }
    }
  }

  let dark: HTMLCanvasElement | null = null;
  let light: HTMLCanvasElement | null = null;
  if (hasDark) {
    dCtx.putImageData(darkImg, 0, 0);
    dark = darkCanvas;
  }
  if (hasLight) {
    lCtx.putImageData(lightImg, 0, 0);
    light = lightCanvas;
  }

  const res: CachedGlassOptics = { light, dark, width, height };
  if (opticsCache.size >= MAX_OPTICS_CACHE) {
    const oldest = opticsCache.keys().next().value;
    if (oldest !== undefined) opticsCache.delete(oldest);
  }
  opticsCache.set(cacheKey, res);
  return res;
}

function sampleChannel(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  fx: number,
  fy: number,
  ch: number
): number {
  const cx = fx < 0 ? 0 : fx > w - 1 ? w - 1 : fx;
  const cy = fy < 0 ? 0 : fy > h - 1 ? h - 1 : fy;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = cx - x0;
  const ty = cy - y0;
  const i00 = (y0 * w + x0) * 4 + ch;
  const i10 = (y0 * w + x1) * 4 + ch;
  const i01 = (y1 * w + x0) * 4 + ch;
  const i11 = (y1 * w + x1) * 4 + ch;
  const top = data[i00] + (data[i10] - data[i00]) * tx;
  const bot = data[i01] + (data[i11] - data[i01]) * tx;
  return top + (bot - top) * ty;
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
  if (typeof document === "undefined") return;
  const params = liquidGlassParams(effect);
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const dv = glassDerived(params, w, h);

  const frostPx = Math.min(48, dv.frostPx * worldScale);
  const refractPeak = Math.max(dv.peakR, dv.peakB) * worldScale;
  const padPx = Math.ceil(Math.max(frostPx * 2, refractPeak) + 6);

  const tx0 = Math.max(0, Math.floor((node.minX - tileOriginX) * worldScale) - padPx);
  const ty0 = Math.max(0, Math.floor((node.minY - tileOriginY) * worldScale) - padPx);
  const tx1 = Math.min(targetCanvas.width, Math.ceil((node.maxX - tileOriginX) * worldScale) + padPx);
  const ty1 = Math.min(targetCanvas.height, Math.ceil((node.maxY - tileOriginY) * worldScale) + padPx);
  const sw = tx1 - tx0;
  const sh = ty1 - ty0;
  if (sw <= 1 || sh <= 1) return;

  const maxPixels = opts?.isGesturing ? 24000 : 65536;
  const area = sw * sh;
  const refractScale = area > maxPixels ? Math.sqrt(maxPixels / area) : 1;
  const rw = Math.max(2, Math.round(sw * refractScale));
  const rh = Math.max(2, Math.round(sh * refractScale));

  const drawBackdropInto = (target: CanvasRenderingContext2D) => {
    target.save();
    if (frostPx >= 0.4) {
      target.filter = `blur(${(frostPx * refractScale).toFixed(1)}px)`;
    }
    if (opts?.backdropCanvas && opts.backdropOriginX !== undefined && opts.backdropOriginY !== undefined) {
      const worldX0 = tileOriginX + tx0 / Math.max(1e-4, worldScale);
      const worldY0 = tileOriginY + ty0 / Math.max(1e-4, worldScale);
      const bx0 = (worldX0 - opts.backdropOriginX) * worldScale;
      const by0 = (worldY0 - opts.backdropOriginY) * worldScale;
      target.drawImage(opts.backdropCanvas as CanvasImageSource, bx0, by0, sw, sh, 0, 0, rw, rh);
    }
    target.drawImage(targetCanvas as CanvasImageSource, tx0, ty0, sw, sh, 0, 0, rw, rh);
    target.restore();
  };

  if (params.refraction <= 0.01 || !node.invMatrix) {
    const surf = acquirePooledSurface("glSrc", rw, rh);
    if (!surf) return;
    drawBackdropInto(surf.ctx);
    ctx.save();
    ctx.clip(path, node.fillRule);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(surf.canvas, 0, 0, rw, rh, tx0, ty0, sw, sh);
    ctx.restore();
    return;
  }

  const box = node.instanceBox;
  const borderRadius = box ? box.borderRadius : (node.el as { borderRadius?: CornerRadius }).borderRadius;
  const borderRadiusY = box ? box.borderRadiusY : node.el.borderRadiusY;
  const rawSmoothing = box ? box.cornerSmoothing : (node.el as { cornerSmoothing?: number }).cornerSmoothing;
  const smoothing = effectiveCornerSmoothing(rawSmoothing, borderRadius, w, h);
  const analytic = analyticShapeOf(node.el, w, h, smoothing, borderRadius, borderRadiusY);
  const inv = node.invMatrix;
  const wm = node.worldMatrix;
  const chromatic = params.dispersion > 0.001;

  if (analytic) {
    const glSurf = acquirePooledSurface("glSrc", rw, rh);
    if (glSurf) {
      drawBackdropInto(glSurf.ctx);
      const glCanvas = renderLiquidGlassGl({
        srcCanvas: glSurf.canvas,
        rw,
        rh,
        w,
        h,
        analytic,
        depth: dv.depth,
        peakR: dv.peakR,
        peakG: dv.peakG,
        peakB: dv.peakB,
        chromatic,
        inv,
        wm,
        tileOriginX,
        tileOriginY,
        tx0,
        ty0,
        worldScale,
        refractScale
      });
      if (glCanvas) {
        ctx.save();
        ctx.clip(path, node.fillRule);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(glCanvas, 0, 0, rw, rh, tx0, ty0, sw, sh);
        ctx.restore();
        return;
      }
    }
  }

  const srcSurf = acquirePooledSurface("cpuSrc", rw, rh);
  if (!srcSurf) return;
  drawBackdropInto(srcSurf.ctx);

  let srcData: Uint8ClampedArray;
  try {
    srcData = srcSurf.ctx.getImageData(0, 0, rw, rh).data;
  } catch {
    ctx.save();
    ctx.clip(path, node.fillRule);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(srcSurf.canvas, 0, 0, rw, rh, tx0, ty0, sw, sh);
    ctx.restore();
    return;
  }

  const outSurf = acquirePooledSurface("cpuOut", rw, rh);
  if (!outSurf) return;
  const outImg = outSurf.ctx.createImageData(rw, rh);
  const od = outImg.data;
  od.set(srcData);

  const effScale = worldScale * refractScale;
  const invWorldScale = 1 / Math.max(1e-4, worldScale);
  const invRefractScale = 1 / Math.max(1e-4, refractScale);
  const depth = Math.max(1e-3, dv.depth);
  const invDepth = 1 / depth;
  const canSkipFlatRect = analytic?.kind === "rect" && w > depth * 2 && h > depth * 2;
  const flatMinX = depth;
  const flatMaxX = w - depth;
  const flatMinY = depth;
  const flatMaxY = h - depth;

  const pathField = !analytic
    ? getCachedPathField(w, h, 4, node.shapePathD, Math.max(1, Math.min(2, worldScale)))
    : null;
  const fieldScale = pathField ? Math.max(1, Math.min(2, worldScale)) : 1;
  const fieldPadPx = Math.round(4 * fieldScale);

  for (let j = 0; j < rh; j++) {
    const worldY = tileOriginY + (ty0 + (j + 0.5) * invRefractScale) * invWorldScale;
    const rowOff = j * rw;
    for (let i = 0; i < rw; i++) {
      const worldX = tileOriginX + (tx0 + (i + 0.5) * invRefractScale) * invWorldScale;
      const lx = inv.a * worldX + inv.c * worldY + inv.e;
      const ly = inv.b * worldX + inv.d * worldY + inv.f;
      if (lx <= 0 || lx >= w || ly <= 0 || ly >= h) continue;
      if (canSkipFlatRect && lx >= flatMinX && lx <= flatMaxX && ly >= flatMinY && ly <= flatMaxY) continue;

      let d = 1;
      let nx = 0;
      let ny = 0;
      if (analytic) {
        const sSample = evalAnalyticSdf(lx, ly, w, h, analytic);
        d = sSample.d;
        nx = sSample.nx;
        ny = sSample.ny;
      } else if (pathField) {
        const fi = Math.round(lx * fieldScale) + fieldPadPx;
        const fj = Math.round(ly * fieldScale) + fieldPadPx;
        if (fi >= 0 && fi < pathField.w && fj >= 0 && fj < pathField.h) {
          const k = fj * pathField.w + fi;
          d = pathField.d[k];
          nx = pathField.nx[k];
          ny = pathField.ny[k];
        }
      }

      const u = -d * invDepth;
      const prof = u > 0 && u < 1 ? glassProfile(u) : 0;
      if (prof <= 0.001) continue;

      const o = (rowOff + i) * 4;
      const dispX = -nx * prof;
      const dispY = -ny * prof;
      const pxDx = (wm.a * dispX + wm.c * dispY) * effScale;
      const pxDy = (wm.b * dispX + wm.d * dispY) * effScale;

      if (chromatic) {
        od[o] = Math.round(sampleChannel(srcData, rw, rh, i + pxDx * dv.peakR, j + pxDy * dv.peakR, 0));
        od[o + 1] = Math.round(sampleChannel(srcData, rw, rh, i + pxDx * dv.peakG, j + pxDy * dv.peakG, 1));
        od[o + 2] = Math.round(sampleChannel(srcData, rw, rh, i + pxDx * dv.peakB, j + pxDy * dv.peakB, 2));
        od[o + 3] = Math.round(sampleChannel(srcData, rw, rh, i + pxDx * dv.peakG, j + pxDy * dv.peakG, 3));
      } else {
        const sx = i + pxDx * dv.peakG;
        const sy = j + pxDy * dv.peakG;
        od[o] = Math.round(sampleChannel(srcData, rw, rh, sx, sy, 0));
        od[o + 1] = Math.round(sampleChannel(srcData, rw, rh, sx, sy, 1));
        od[o + 2] = Math.round(sampleChannel(srcData, rw, rh, sx, sy, 2));
        od[o + 3] = Math.round(sampleChannel(srcData, rw, rh, sx, sy, 3));
      }
    }
  }

  outSurf.ctx.putImageData(outImg, 0, 0);
  ctx.save();
  ctx.clip(path, node.fillRule);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(outSurf.canvas, 0, 0, rw, rh, tx0, ty0, sw, sh);
  ctx.restore();
}

export function paintLiquidGlassOptics(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  effect: LiquidGlassEffect,
  worldScale: number
): void {
  const params = liquidGlassParams(effect);
  const w = Math.max(1, Math.round(node.width));
  const h = Math.max(1, Math.round(node.height));
  const dv = glassDerived(params, w, h);
  if (dv.intensity <= 0.001) return;

  const box = node.instanceBox;
  const borderRadius = box ? box.borderRadius : (node.el as { borderRadius?: CornerRadius }).borderRadius;
  const borderRadiusY = box ? box.borderRadiusY : node.el.borderRadiusY;
  const rawSmoothing = box ? box.cornerSmoothing : (node.el as { cornerSmoothing?: number }).cornerSmoothing;
  const smoothing = effectiveCornerSmoothing(rawSmoothing, borderRadius, w, h);
  const analytic = analyticShapeOf(node.el, w, h, smoothing, borderRadius, borderRadiusY);
  const optScale = Math.max(1, Math.min(2, worldScale, 640 / Math.max(1, Math.max(w, h))));
  const shapeKey = analytic
    ? analytic.kind === "ellipse"
      ? "ellipse"
      : `rect:${analytic.radii.join(",")}:${analytic.smoothing.toFixed(3)}`
    : `path:${node.shapePathD.length}`;
  const cacheKey = `${w}|${h}|${shapeKey}|${optScale.toFixed(2)}|${dv.depth}|${dv.lx.toFixed(3)}|${dv.ly.toFixed(3)}|${dv.intensity.toFixed(3)}|${dv.spread.toFixed(3)}`;
  const optics = buildOpticsCanvases(w, h, dv, optScale, analytic, node.shapePathD, cacheKey);
  if (!optics.dark && !optics.light) return;

  ctx.save();
  ctx.clip(path, node.fillRule);
  if (optics.dark) {
    ctx.drawImage(optics.dark, 0, 0, node.width, node.height);
  }
  if (optics.light) {
    ctx.drawImage(optics.light, 0, 0, node.width, node.height);
  }
  ctx.restore();
}
