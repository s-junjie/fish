import type { BackdropBlurEffect, ColorFilter, DropShadowEffect, Effect, InnerShadowEffect, LayerBlurEffect } from "../dsl/types";
import { isNeutralColorFilter } from "../dsl/color-filter";

export type Any2DContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

let scratchA: AnyCanvas | null = null;
let scratchB: AnyCanvas | null = null;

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
  ctx.clearRect(0, 0, w, h);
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
  const pad = Math.min(128, Math.ceil(screenBlur * 1.5) + 4);
  const px0 = Math.max(0, Math.floor((worldMinX - tileOriginX) * worldScale) - pad);
  const py0 = Math.max(0, Math.floor((worldMinY - tileOriginY) * worldScale) - pad);
  const px1 = Math.min(canvasW, Math.ceil((worldMaxX - tileOriginX) * worldScale) + pad);
  const py1 = Math.min(canvasH, Math.ceil((worldMaxY - tileOriginY) * worldScale) + pad);
  const sw = px1 - px0;
  const sh = py1 - py0;
  if (sw <= 1 || sh <= 1) return;

  const downFactor = screenBlur > 12 ? 0.25 : 0.5;
  const dw = Math.max(2, Math.round(sw * downFactor));
  const dh = Math.max(2, Math.round(sh * downFactor));

  const bufA = ensureScratch(0, dw, dh);
  const bufB = ensureScratch(1, dw, dh);
  if (!bufA || !bufB) return;

  bufA.ctx.imageSmoothingEnabled = true;
  bufA.ctx.imageSmoothingQuality = "low";
  bufA.ctx.drawImage(sourceCanvas as CanvasImageSource, px0, py0, sw, sh, 0, 0, dw, dh);

  const downBlur = Math.max(0.5, screenBlur * downFactor * 0.5);
  bufB.ctx.filter = `blur(${downBlur.toFixed(1)}px)`;
  bufB.ctx.drawImage(bufA.canvas as CanvasImageSource, 0, 0, dw, dh, 0, 0, dw, dh);
  bufB.ctx.filter = "none";

  ctx.save();
  ctx.clip(path, fillRule);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";
  ctx.drawImage(bufB.canvas as CanvasImageSource, 0, 0, dw, dh, px0, py0, sw, sh);
  ctx.restore();
}

export function paintDropShadows(
  ctx: Any2DContext,
  path: Path2D,
  fillRule: CanvasFillRule,
  shadows: readonly DropShadowEffect[],
  worldScale: number
): void {
  if (shadows.length === 0) return;
  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blur = (Number(sh.blur) || 0) * worldScale;
    const spread = Number(sh.spread) || 0;
    const ox = (Number(sh.offset?.x) || 0) * worldScale;
    const oy = (Number(sh.offset?.y) || 0) * worldScale;
    if (blur < 0.25 && Math.abs(ox) < 0.25 && Math.abs(oy) < 0.25 && Math.abs(spread) < 0.25) continue;
    ctx.save();
    const bm = mapShadowBlendMode(sh.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;
    ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
    ctx.shadowBlur = Math.min(96, blur);
    ctx.shadowOffsetX = ox;
    ctx.shadowOffsetY = oy;
    ctx.fillStyle = sh.color || "rgba(0,0,0,0.25)";
    ctx.fill(path, fillRule);
    if (spread > 0.25) {
      ctx.strokeStyle = sh.color || "rgba(0,0,0,0.25)";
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
  worldScale: number
): void {
  if (shadows.length === 0) return;
  const pad = 64;
  for (let i = 0; i < shadows.length; i++) {
    const sh = shadows[i];
    const blur = (Number(sh.blur) || 0) * worldScale;
    const spread = Number(sh.spread) || 0;
    const ox = (Number(sh.offset?.x) || 0) * worldScale;
    const oy = (Number(sh.offset?.y) || 0) * worldScale;
    ctx.save();
    ctx.clip(path, fillRule);
    const bm = mapShadowBlendMode(sh.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;
    ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
    ctx.shadowBlur = Math.min(64, blur);
    ctx.shadowOffsetX = ox;
    ctx.shadowOffsetY = oy;

    const ring = new Path2D();
    ring.rect(-pad, -pad, width + pad * 2, height + pad * 2);
    ring.addPath(path);
    ctx.fillStyle = sh.color || "rgba(0,0,0,0.25)";
    ctx.fill(ring, "evenodd");
    if (spread > 0.25) {
      ctx.strokeStyle = sh.color || "rgba(0,0,0,0.25)";
      ctx.lineWidth = spread * 2;
      ctx.lineJoin = "round";
      ctx.stroke(path);
    }
    ctx.restore();
  }
}
