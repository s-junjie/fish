import type { BackdropBlurEffect, ColorFilter, DropShadowEffect, Effect, InnerShadowEffect, LayerBlurEffect } from "../dsl/types";
import { isNeutralColorFilter } from "../dsl/color-filter";
import { acquireBackdropSrcSurface } from "./canvas2d-liquid-glass";
import { renderBackdropBlurGl } from "./canvas2d-liquid-glass-gl";

export type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

let scratchA: AnyCanvas | null = null;
let scratchB: AnyCanvas | null = null;

interface CachedShadow {
  canvas: AnyCanvas;
  bw: number;
  bh: number;
  pad: number;
  fitScale: number;
  bytes: number;
}

const MAX_SHADOW_CACHE = 128;
const MAX_SHADOW_CACHE_BYTES = 12 * 1024 * 1024;
const shadowCache = new Map<string, CachedShadow>();
let shadowCacheBytes = 0;

function getCachedShadow(key: string): CachedShadow | null {
  const hit = shadowCache.get(key);
  if (!hit) return null;
  shadowCache.delete(key);
  shadowCache.set(key, hit);
  return hit;
}

function setCachedShadow(key: string, entry: CachedShadow): void {
  const prev = shadowCache.get(key);
  if (prev) {
    shadowCacheBytes = Math.max(0, shadowCacheBytes - prev.bytes);
    shadowCache.delete(key);
  }
  shadowCache.set(key, entry);
  shadowCacheBytes += entry.bytes;
  while (
    shadowCache.size > 0 &&
    (shadowCache.size > MAX_SHADOW_CACHE || shadowCacheBytes > MAX_SHADOW_CACHE_BYTES)
  ) {
    const oldest = shadowCache.keys().next().value;
    if (oldest === undefined) break;
    const removed = shadowCache.get(oldest);
    shadowCache.delete(oldest);
    if (removed) shadowCacheBytes = Math.max(0, shadowCacheBytes - removed.bytes);
  }
}

function makeShadowCanvas(w: number, h: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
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

export const MAX_SHADOW_BLUR_PX = 128;

export function getEffectScratchBytes(): number {
  let bytes = shadowCacheBytes;
  if (scratchA) bytes += scratchA.width * scratchA.height * 4;
  if (scratchB) bytes += scratchB.width * scratchB.height * 4;
  return bytes;
}

export function releaseEffectScratchSurfaces(): void {
  scratchA = null;
  scratchB = null;
  shadowCache.clear();
  shadowCacheBytes = 0;
}

function ensureScratch(which: 0 | 1, width: number, height: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
  const w = Math.max(1, Math.min(2048, Math.ceil(width)));
  const h = Math.max(1, Math.min(2048, Math.ceil(height)));
  let canvas = which === 0 ? scratchA : scratchB;
  if (!canvas) {
    if (typeof OffscreenCanvas !== "undefined") {
      canvas = new OffscreenCanvas(w, h);
    } else if (typeof document !== "undefined") {
      const el = document.createElement("canvas");
      el.width = w;
      el.height = h;
      canvas = el;
    } else {
      return null;
    }
    if (which === 0) scratchA = canvas;
    else scratchB = canvas;
  }
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  const ctx = canvas.getContext("2d") as Any2DContext | null;
  if (!ctx) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, Math.min(canvas.width, w + 2), Math.min(canvas.height, h + 2));
  return { canvas, ctx };
}

export function colorFilterToCss(filter: ColorFilter | undefined | null): string {
  if (!filter || isNeutralColorFilter(filter)) return "";
  const parts: string[] = [];
  const exposureGain = Math.pow(2, filter.exposure ?? 0);
  const brightness = Math.max(0, (filter.brightness ?? 1) * exposureGain);
  if (Math.abs(brightness - 1) > 1e-3) parts.push(`brightness(${brightness.toFixed(3)})`);

  const contrast = Math.max(0, filter.contrast ?? 1);
  if (Math.abs(contrast - 1) > 1e-3) parts.push(`contrast(${contrast.toFixed(3)})`);

  const saturation = Math.max(0, filter.saturation ?? 1);
  if (Math.abs(saturation - 1) > 1e-3) parts.push(`saturate(${saturation.toFixed(3)})`);

  const grayscale = Math.max(0, Math.min(1, filter.grayscale ?? 0));
  if (grayscale > 1e-3) parts.push(`grayscale(${grayscale.toFixed(3)})`);

  const invert = Math.max(0, Math.min(1, filter.invert ?? 0));
  if (invert > 1e-3) parts.push(`invert(${invert.toFixed(3)})`);

  const temp = Math.max(-1, Math.min(1, filter.temperature ?? 0));
  const tint = Math.max(-1, Math.min(1, filter.tint ?? 0));
  if (temp > 1e-3) {
    parts.push(`sepia(${(temp * 0.45).toFixed(3)})`);
  }
  const hueDeg = (filter.hueRotate ?? 0) + (temp < -1e-3 ? temp * 28 : 0) + tint * 24;
  if (Math.abs(hueDeg % 360) > 1e-2) {
    parts.push(`hue-rotate(${hueDeg.toFixed(1)}deg)`);
  }
  return parts.join(" ");
}

function mapShadowBlendMode(mode: string | undefined): GlobalCompositeOperation | null {
  if (!mode || mode === "normal" || mode === "pass-through") return null;
  if (mode === "plus-lighter") return "lighter";
  return mode as GlobalCompositeOperation;
}

export function extractNodeEffects(effects: readonly Effect[]): {
  dropShadows: DropShadowEffect[];
  innerShadows: InnerShadowEffect[];
  layerBlur: LayerBlurEffect | null;
  backdropBlur: BackdropBlurEffect | null;
} {
  const dropShadows: DropShadowEffect[] = [];
  const innerShadows: InnerShadowEffect[] = [];
  let layerBlur: LayerBlurEffect | null = null;
  let backdropBlur: BackdropBlurEffect | null = null;

  for (let i = 0; i < effects.length; i++) {
    const ef = effects[i];
    if (!ef || ef.enabled === false) continue;
    if (ef.type === "drop-shadow") dropShadows.push(ef as DropShadowEffect);
    else if (ef.type === "inner-shadow") innerShadows.push(ef as InnerShadowEffect);
    else if (ef.type === "layer-blur") layerBlur = ef as LayerBlurEffect;
    else if (ef.type === "backdrop-blur") backdropBlur = ef as BackdropBlurEffect;
  }
  return { dropShadows, innerShadows, layerBlur, backdropBlur };
}

export function paintBackdropBlur(
  ctx: Any2DContext,
  sourceCanvas: AnyCanvas,
  path: Path2D,
  fillRule: CanvasFillRule,
  blurRadiusWorld: number,
  worldScale: number,
  tileOriginX: number,
  tileOriginY: number,
  worldMinX: number,
  worldMinY: number,
  worldMaxX: number,
  worldMaxY: number
): void {
  const screenBlur = blurRadiusWorld * worldScale;
  if (screenBlur < 0.5) return;

  const canvasW = sourceCanvas.width;
  const canvasH = sourceCanvas.height;
  const pad = Math.min(Math.ceil(128 * Math.max(1, worldScale)), Math.ceil(screenBlur * 1.5) + Math.ceil(4 * Math.max(1, worldScale)));
  const px0 = Math.max(0, Math.floor((worldMinX - tileOriginX) * worldScale) - pad);
  const py0 = Math.max(0, Math.floor((worldMinY - tileOriginY) * worldScale) - pad);
  const px1 = Math.min(canvasW, Math.ceil((worldMaxX - tileOriginX) * worldScale) + pad);
  const py1 = Math.min(canvasH, Math.ceil((worldMaxY - tileOriginY) * worldScale) + pad);
  const sw = px1 - px0;
  const sh = py1 - py0;
  if (sw <= 1 || sh <= 1) return;

  const downFactor = Math.max(0.125, Math.min(1, 10 / screenBlur));
  const dw = Math.max(2, Math.round(sw * downFactor));
  const dh = Math.max(2, Math.round(sh * downFactor));

  const downBlur = Math.max(0.5, screenBlur * downFactor);
  const exactSrc = acquireBackdropSrcSurface(dw, dh);
  if (exactSrc) {
    exactSrc.ctx.imageSmoothingEnabled = true;
    exactSrc.ctx.imageSmoothingQuality = "medium";
    exactSrc.ctx.drawImage(sourceCanvas as CanvasImageSource, px0, py0, sw, sh, 0, 0, dw, dh);
    const glBlurred = renderBackdropBlurGl(exactSrc.canvas, dw, dh, downBlur);
    if (glBlurred) {
      ctx.save();
      ctx.clip(path, fillRule);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(glBlurred, 0, 0, dw, dh, px0, py0, sw, sh);
      ctx.restore();
      return;
    }
  }

  const bufA = ensureScratch(0, dw, dh);
  if (!bufA) return;
  bufA.ctx.imageSmoothingEnabled = true;
  bufA.ctx.imageSmoothingQuality = "medium";
  bufA.ctx.drawImage(sourceCanvas as CanvasImageSource, px0, py0, sw, sh, 0, 0, dw, dh);

  const bufB = ensureScratch(1, dw, dh);
  if (!bufB) return;
  bufB.ctx.filter = `blur(${Math.max(0.5, downBlur * 0.5).toFixed(1)}px)`;
  bufB.ctx.drawImage(bufA.canvas as CanvasImageSource, 0, 0, dw, dh, 0, 0, dw, dh);
  bufB.ctx.filter = "none";

  ctx.save();
  ctx.clip(path, fillRule);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bufB.canvas as CanvasImageSource, 0, 0, dw, dh, px0, py0, sw, sh);
  ctx.restore();
}

export function paintDropShadows(
  ctx: Any2DContext,
  path: Path2D,
  fillRule: CanvasFillRule,
  shadows: readonly DropShadowEffect[],
  worldScale: number,
  options?: { knockOutInterior?: boolean; opaqueBaseFill?: boolean; baseFillAlpha?: number; width?: number; height?: number; cacheKey?: string }
): void {
  if (shadows.length === 0) return;
  const knockOutBase = Boolean(options?.knockOutInterior);
  const w = Math.max(1, options?.width ?? 0);
  const h = Math.max(1, options?.height ?? 0);

  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blur = (Number(sh.blur) || 0) * worldScale;
    const spread = Number(sh.spread) || 0;
    const ox = (Number(sh.offset?.x) || 0) * worldScale;
    const oy = (Number(sh.offset?.y) || 0) * worldScale;
    if (blur < 0.25 && Math.abs(ox) < 0.25 && Math.abs(oy) < 0.25 && Math.abs(spread) < 0.25) continue;

    const tm = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
    const hasRotationOrFlip = Boolean(
      tm && (Math.abs(tm.b) > 1e-4 || Math.abs(tm.c) > 1e-4 || tm.a < 0 || tm.d < 0)
    );
    const bm = mapShadowBlendMode(sh.blendMode);
    const needsKnockout = knockOutBase || Boolean(bm);
    const color = sh.color || "rgba(0,0,0,0.25)";

    if (
      blur < 0.25 &&
      !needsKnockout &&
      options?.opaqueBaseFill !== false &&
      spread >= 0 &&
      (spread < 0.25 || (Math.abs(ox) < 0.25 && Math.abs(oy) < 0.25))
    ) {
      ctx.save();
      if (bm) ctx.globalCompositeOperation = bm;
      const dxW = Number(sh.offset?.x) || 0;
      const dyW = Number(sh.offset?.y) || 0;
      if (dxW !== 0 || dyW !== 0) ctx.translate(dxW, dyW);
      if (spread >= 0.25) {
        ctx.strokeStyle = color;
        ctx.lineWidth = spread * 2;
        ctx.lineJoin = "round";
        ctx.stroke(path);
      } else {
        ctx.fillStyle = color;
        ctx.fill(path, fillRule);
      }
      ctx.restore();
      continue;
    }

    const isLargeBlur = blur > 20;
    const needsOffscreen =
      isLargeBlur || needsKnockout || Math.abs(spread) > 0.25 || options?.opaqueBaseFill === false || hasRotationOrFlip;

    if (needsOffscreen && w > 0 && h > 0 && typeof ctx.getTransform === "function") {
      const cappedBlur = Math.min(MAX_SHADOW_BLUR_PX, blur);
      const padWorld = Math.ceil((cappedBlur * 2.5) / Math.max(0.1, worldScale) + Math.max(Math.abs(Number(sh.offset?.x) || 0), Math.abs(Number(sh.offset?.y) || 0)) + Math.abs(spread) + 12);
      const totalW = w + padWorld * 2;
      const totalH = h + padWorld * 2;
      const maxDim = isLargeBlur ? 512 : blur >= 4 ? 1024 : 2048;
      const desiredBlurScale = isLargeBlur ? (20 / Math.max(1, blur)) * worldScale : worldScale;
      const fitScale = Math.max(
        1 / Math.max(1, totalW, totalH),
        Math.min(worldScale, desiredBlurScale, maxDim / Math.max(1, totalW, totalH))
      );
      const bw = Math.max(1, Math.min(maxDim, Math.ceil(totalW * fitScale)));
      const bh = Math.max(1, Math.min(maxDim, Math.ceil(totalH * fitScale)));
      const baseAlpha = !needsKnockout && options?.baseFillAlpha !== undefined && options.baseFillAlpha < 0.999 ? Math.max(0, options.baseFillAlpha) : 1;
      const cacheKey = options?.cacheKey
        ? `d|${w}x${h}|${fitScale.toFixed(2)}|${fillRule}|${needsKnockout ? 1 : 0}|${baseAlpha.toFixed(2)}|${color}|${blur.toFixed(1)}|${spread.toFixed(1)}|${ox.toFixed(1)}|${oy.toFixed(1)}|${options.cacheKey}`
        : null;
      if (cacheKey) {
        const hit = getCachedShadow(cacheKey);
        if (hit) {
          ctx.save();
          if (bm) ctx.globalCompositeOperation = bm;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(hit.canvas as CanvasImageSource, 0, 0, hit.bw, hit.bh, -hit.pad, -hit.pad, hit.bw / hit.fitScale, hit.bh / hit.fitScale);
          ctx.restore();
          continue;
        }
      }
      const buf = ensureScratch(0, bw, bh);
      if (buf) {
        const sctx = buf.ctx;
        sctx.save();
        sctx.setTransform(fitScale, 0, 0, fitScale, padWorld * fitScale, padWorld * fitScale);
        if (baseAlpha < 0.999) {
          sctx.globalAlpha = baseAlpha;
        }
        sctx.fillStyle = "#000000";
        sctx.fill(path, fillRule);
        if (spread > 0.25) {
          sctx.strokeStyle = "#000000";
          sctx.lineWidth = spread * 2;
          sctx.lineJoin = "round";
          sctx.stroke(path);
        } else if (spread < -0.25) {
          sctx.globalCompositeOperation = "destination-out";
          sctx.strokeStyle = "#000000";
          sctx.lineWidth = Math.abs(spread) * 2;
          sctx.lineJoin = "round";
          sctx.stroke(path);
        }
        sctx.restore();

        const shadowBuf = ensureScratch(1, bw, bh);
        if (shadowBuf) {
          const dctx = shadowBuf.ctx;
          dctx.save();
          dctx.setTransform(1, 0, 0, 1, 0, 0);
          dctx.clearRect(0, 0, Math.min(shadowBuf.canvas.width, bw + 2), Math.min(shadowBuf.canvas.height, bh + 2));
          const offScale = fitScale / Math.max(1e-4, worldScale);
          const effBlur = Math.min(MAX_SHADOW_BLUR_PX, blur * offScale);
          const offShift = bw + Math.ceil(Math.abs(ox * offScale)) + Math.ceil(effBlur * 2) + 64;
          dctx.shadowColor = color;
          dctx.shadowBlur = effBlur;
          dctx.shadowOffsetX = ox * offScale + offShift;
          dctx.shadowOffsetY = oy * offScale;
          dctx.drawImage(buf.canvas as CanvasImageSource, 0, 0, bw, bh, -offShift, 0, bw, bh);
          dctx.shadowColor = "transparent";
          if (needsKnockout) {
            dctx.globalCompositeOperation = "destination-out";
            dctx.setTransform(fitScale, 0, 0, fitScale, padWorld * fitScale, padWorld * fitScale);
            dctx.fillStyle = "#000000";
            dctx.fill(path, fillRule);
          }
          dctx.restore();

          if (cacheKey && bw * bh * 4 <= 4 * 1024 * 1024) {
            const cachedSurf = makeShadowCanvas(bw, bh);
            if (cachedSurf) {
              cachedSurf.ctx.drawImage(shadowBuf.canvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, bw, bh);
              setCachedShadow(cacheKey, { canvas: cachedSurf.canvas, bw, bh, pad: padWorld, fitScale, bytes: bw * bh * 4 });
            }
          }

          ctx.save();
          if (bm) ctx.globalCompositeOperation = bm;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(
            shadowBuf.canvas as CanvasImageSource,
            0,
            0,
            bw,
            bh,
            -padWorld,
            -padWorld,
            bw / fitScale,
            bh / fitScale
          );
          ctx.restore();
          continue;
        }
      }
    }

    ctx.save();
    if (bm) ctx.globalCompositeOperation = bm;
    ctx.shadowColor = color;
    ctx.shadowBlur = Math.min(MAX_SHADOW_BLUR_PX, blur);
    ctx.shadowOffsetX = ox;
    ctx.shadowOffsetY = oy;
    ctx.fillStyle = "#000000";
    ctx.fill(path, fillRule);
    if (spread > 0.25) {
      ctx.strokeStyle = "#000000";
      ctx.lineWidth = spread * 2;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

export function paintInnerShadows(
  ctx: Any2DContext,
  path: Path2D,
  fillRule: CanvasFillRule,
  shadows: readonly InnerShadowEffect[],
  width: number,
  height: number,
  worldScale: number,
  cacheKeyBase?: string
): void {
  if (shadows.length === 0) return;
  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blur = (Number(sh.blur) || 0) * worldScale;
    const spread = Number(sh.spread) || 0;
    const ox = (Number(sh.offset?.x) || 0) * worldScale;
    const oy = (Number(sh.offset?.y) || 0) * worldScale;
    const pad = Math.max(
      64,
      Math.ceil(
        (blur * 2) / Math.max(0.1, worldScale) +
          Math.max(Math.abs(Number(sh.offset?.x) || 0), Math.abs(Number(sh.offset?.y) || 0)) +
          Math.abs(spread) +
          16
      )
    );
    ctx.save();
    ctx.clip(path, fillRule);
    const bm = mapShadowBlendMode(sh.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;
    const color = sh.color || "rgba(0,0,0,0.25)";
    if (width > 0 && height > 0 && typeof Path2D !== "undefined") {
      const pw = Math.ceil((width + pad * 2) * worldScale);
      const ph = Math.ceil((height + pad * 2) * worldScale);
      const bw = Math.min(2048, pw);
      const bh = Math.min(2048, ph);
      const fitScale = Math.min(worldScale, bw / (width + pad * 2), bh / (height + pad * 2));
      const cacheKey = cacheKeyBase
        ? `i|${width}x${height}|${fitScale.toFixed(2)}|${fillRule}|${color}|${blur.toFixed(1)}|${spread.toFixed(1)}|${ox.toFixed(1)}|${oy.toFixed(1)}|${cacheKeyBase}`
        : null;
      if (cacheKey) {
        const hit = getCachedShadow(cacheKey);
        if (hit) {
          ctx.drawImage(hit.canvas as CanvasImageSource, 0, 0, hit.bw, hit.bh, -hit.pad, -hit.pad, hit.bw / hit.fitScale, hit.bh / hit.fitScale);
          ctx.restore();
          continue;
        }
      }
      const buf = ensureScratch(0, pw, ph);
      if (buf) {
        const sctx = buf.ctx;
        sctx.save();
        sctx.setTransform(fitScale, 0, 0, fitScale, pad * fitScale, pad * fitScale);
        const ring = new Path2D();
        ring.rect(-pad, -pad, width + pad * 2, height + pad * 2);
        ring.addPath(path);
        sctx.fillStyle = "#000000";
        sctx.fill(ring, "evenodd");
        if (spread > 0.25) {
          sctx.strokeStyle = "#000000";
          sctx.lineWidth = spread * 2;
          sctx.lineJoin = "round";
          sctx.stroke(path);
        } else if (spread < -0.25) {
          sctx.globalCompositeOperation = "destination-out";
          sctx.strokeStyle = "#000000";
          sctx.lineWidth = Math.abs(spread) * 2;
          sctx.lineJoin = "round";
          sctx.stroke(path);
        }
        sctx.restore();

        const shadowBuf = ensureScratch(1, bw, bh);
        if (shadowBuf) {
          const dctx = shadowBuf.ctx;
          dctx.save();
          dctx.setTransform(1, 0, 0, 1, 0, 0);
          dctx.clearRect(0, 0, Math.min(shadowBuf.canvas.width, bw + 2), Math.min(shadowBuf.canvas.height, bh + 2));
          const offScale = fitScale / Math.max(1e-4, worldScale);
          const effBlur = Math.min(64, blur * offScale);
          const offShift = bw + Math.ceil(Math.abs(ox * offScale)) + Math.ceil(effBlur * 2) + 64;
          dctx.shadowColor = color;
          dctx.shadowBlur = effBlur;
          dctx.shadowOffsetX = ox * offScale + offShift;
          dctx.shadowOffsetY = oy * offScale;
          dctx.drawImage(buf.canvas as CanvasImageSource, 0, 0, bw, bh, -offShift, 0, bw, bh);
          dctx.restore();

          if (cacheKey && bw * bh * 4 <= 4 * 1024 * 1024) {
            const cachedSurf = makeShadowCanvas(bw, bh);
            if (cachedSurf) {
              cachedSurf.ctx.drawImage(shadowBuf.canvas as CanvasImageSource, 0, 0, bw, bh, 0, 0, bw, bh);
              setCachedShadow(cacheKey, { canvas: cachedSurf.canvas, bw, bh, pad, fitScale, bytes: bw * bh * 4 });
            }
          }

          ctx.drawImage(
            shadowBuf.canvas as CanvasImageSource,
            0,
            0,
            bw,
            bh,
            -pad,
            -pad,
            bw / fitScale,
            bh / fitScale
          );
          ctx.restore();
          continue;
        }
      }
    }
    ctx.shadowColor = color;
    ctx.shadowBlur = Math.min(64, blur);
    ctx.shadowOffsetX = ox;
    ctx.shadowOffsetY = oy;

    const ring = new Path2D();
    ring.rect(-pad, -pad, width + pad * 2, height + pad * 2);
    ring.addPath(path);
    ctx.fillStyle = "#000000";
    ctx.fill(ring, "evenodd");
    ctx.restore();
  }
}
