import type { Paint, ShaderDef, ShaderPaint } from "../dsl/types";
import { getShaderDef } from "../shader/presets";
import { shaderCacheKey } from "../shader/params";
import { shaderFallbackColor } from "../shader/fallback";
import { releaseShaderGl, renderShaderGl } from "./canvas2d-shader-gl";

const MAX_SHADER_CACHE_BYTES = 32 * 1024 * 1024;
const MAX_STATIC_DIM = 2048;
const MAX_LIVE_DIM = 1024;
const MAX_THUMB_ENTRIES = 64;

interface ShaderTileEntry {
  canvas: HTMLCanvasElement;
  bytes: number;
}

const tileCache = new Map<string, ShaderTileEntry>();
let totalTileBytes = 0;

const thumbCache = new Map<string, string>();

let previewPlaying = false;
const previewListeners = new Set<() => void>();

export function isShaderPreviewPlaying(): boolean {
  return previewPlaying;
}

export function setShaderPreviewPlaying(next: boolean): void {
  if (previewPlaying === next) return;
  previewPlaying = next;
  for (const fn of previewListeners) fn();
}

export function toggleShaderPreviewPlaying(): boolean {
  setShaderPreviewPlaying(!previewPlaying);
  return previewPlaying;
}

export function subscribeShaderPreview(listener: () => void): () => void {
  previewListeners.add(listener);
  return () => {
    previewListeners.delete(listener);
  };
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function isShaderAnimationActive(presentMode: boolean): boolean {
  if (prefersReducedMotion()) return false;
  return presentMode || previewPlaying;
}

export function isAnimatedShaderPaint(paint: Paint | undefined): boolean {
  return paint?.type === "shader" && typeof paint.speed === "number" && paint.speed > 0;
}

export function hasAnimatedShaderPaints(
  fills?: readonly Paint[],
  strokes?: readonly { enabled?: boolean; paint?: Paint }[]
): boolean {
  if (fills) {
    for (let i = 0; i < fills.length; i++) {
      const f = fills[i];
      if (f && f.enabled !== false && isAnimatedShaderPaint(f)) return true;
    }
  }
  if (strokes) {
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      if (s && s.enabled !== false && isAnimatedShaderPaint(s.paint)) return true;
    }
  }
  return false;
}

function clampZoomFactor(worldScale: number): number {
  if (!Number.isFinite(worldScale) || worldScale <= 0) return 1;
  return Math.min(2, Math.max(0.25, worldScale));
}

function quantizeDim(px: number, maxDim: number): number {
  const clamped = Math.max(32, Math.min(maxDim, Math.ceil(px)));
  return Math.min(maxDim, Math.ceil(clamped / 64) * 64);
}

function evictTileCache(): void {
  while (totalTileBytes > MAX_SHADER_CACHE_BYTES && tileCache.size > 0) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey === undefined) break;
    const entry = tileCache.get(oldestKey);
    tileCache.delete(oldestKey);
    if (entry) {
      totalTileBytes -= entry.bytes;
      entry.canvas.width = 1;
      entry.canvas.height = 1;
    }
  }
}

function getOrBakeStaticShader(
  paint: ShaderPaint,
  def: ShaderDef,
  texW: number,
  texH: number,
  evalTime: number
): HTMLCanvasElement | null {
  const key = shaderCacheKey(paint, def, texW, texH, evalTime);
  const hit = tileCache.get(key);
  if (hit) {
    tileCache.delete(key);
    tileCache.set(key, hit);
    return hit.canvas;
  }

  const glOut = renderShaderGl(def, paint, texW, texH, evalTime, 1);
  if (!glOut || typeof document === "undefined") return null;

  const tile = document.createElement("canvas");
  tile.width = texW;
  tile.height = texH;
  const tctx = tile.getContext("2d");
  if (!tctx) return null;
  tctx.drawImage(glOut as CanvasImageSource, 0, 0, texW, texH);

  const bytes = texW * texH * 4;
  tileCache.set(key, { canvas: tile, bytes });
  totalTileBytes += bytes;
  evictTileCache();
  return tile;
}

function evalShaderTime(paint: ShaderPaint, liveClockSec?: number | null): { time: number; live: boolean } {
  const baseTime = paint.time ?? 0;
  const speed = paint.speed ?? 0;
  if (liveClockSec != null && speed > 0) {
    return { time: baseTime + liveClockSec * speed, live: true };
  }
  return { time: baseTime, live: false };
}

export function paintShaderFill(
  ctx: CanvasRenderingContext2D,
  paint: ShaderPaint,
  width: number,
  height: number,
  docShaders?: readonly ShaderDef[],
  liveClockSec?: number | null,
  resolutionScale = 1,
  worldScale = 1
): void {
  if (!(width > 0) || !(height > 0)) return;
  const def = getShaderDef(paint.shader, docShaders);
  if (!def) {
    ctx.fillStyle = shaderFallbackColor(paint, docShaders);
    ctx.fillRect(0, 0, width, height);
    return;
  }

  const { time, live } = evalShaderTime(paint, liveClockSec);
  const maxDim = live ? MAX_LIVE_DIM : MAX_STATIC_DIM;
  const zoomFactor = clampZoomFactor(worldScale);
  const scale = live ? Math.min(1, Math.max(0.25, resolutionScale)) : 1;

  if (live) {
    const texW = Math.max(32, Math.min(maxDim, Math.round(width * zoomFactor * scale)));
    const texH = Math.max(32, Math.min(maxDim, Math.round(height * zoomFactor * scale)));
    const glOut = renderShaderGl(def, paint, texW, texH, time, scale);
    if (glOut) {
      ctx.drawImage(glOut as CanvasImageSource, 0, 0, width, height);
      return;
    }
  } else {
    const texW = quantizeDim(width * zoomFactor, maxDim);
    const texH = quantizeDim(height * zoomFactor, maxDim);
    const cached = getOrBakeStaticShader(paint, def, texW, texH, time);
    if (cached) {
      ctx.drawImage(cached, 0, 0, width, height);
      return;
    }
  }

  ctx.fillStyle = shaderFallbackColor(paint, docShaders);
  ctx.fillRect(0, 0, width, height);
}

export function createShaderPatternStyle(
  ctx: CanvasRenderingContext2D,
  paint: ShaderPaint,
  width: number,
  height: number,
  docShaders?: readonly ShaderDef[],
  liveClockSec?: number | null,
  worldScale = 1,
  resolutionScale = 1
): CanvasPattern | string {
  const def = getShaderDef(paint.shader, docShaders);
  if (!def || !(width > 0) || !(height > 0)) {
    return shaderFallbackColor(paint, docShaders);
  }
  const { time, live } = evalShaderTime(paint, liveClockSec);
  const maxDim = live ? MAX_LIVE_DIM : MAX_STATIC_DIM;
  const zoomFactor = clampZoomFactor(worldScale);
  const scale = live ? Math.min(1, Math.max(0.25, resolutionScale)) : 1;
  const texW = live
    ? Math.max(32, Math.min(maxDim, Math.round(width * zoomFactor * scale)))
    : quantizeDim(width * zoomFactor, maxDim);
  const texH = live
    ? Math.max(32, Math.min(maxDim, Math.round(height * zoomFactor * scale)))
    : quantizeDim(height * zoomFactor, maxDim);
  const source: CanvasImageSource | null = live
    ? (renderShaderGl(def, paint, texW, texH, time, scale) as CanvasImageSource | null)
    : getOrBakeStaticShader(paint, def, texW, texH, time);
  if (!source) return shaderFallbackColor(paint, docShaders);

  const pat = ctx.createPattern(source, "no-repeat");
  if (!pat) return shaderFallbackColor(paint, docShaders);
  if (typeof DOMMatrix !== "undefined" && pat.setTransform) {
    pat.setTransform(new DOMMatrix().scale(width / texW, height / texH));
  }
  return pat;
}

export function renderShaderToDataUrl(
  paint: ShaderPaint,
  width: number,
  height: number,
  docShaders?: readonly ShaderDef[],
  timeOverride?: number
): string | null {
  if (typeof document === "undefined") return null;
  const def = getShaderDef(paint.shader, docShaders);
  if (!def) return null;
  const texW = Math.max(16, Math.min(MAX_STATIC_DIM, Math.round(width)));
  const texH = Math.max(16, Math.min(MAX_STATIC_DIM, Math.round(height)));
  const glOut = renderShaderGl(def, paint, texW, texH, timeOverride ?? paint.time ?? 0, 1);
  if (!glOut) return null;

  const out = document.createElement("canvas");
  out.width = texW;
  out.height = texH;
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(glOut as CanvasImageSource, 0, 0, texW, texH);
  try {
    return out.toDataURL("image/png");
  } catch {
    return null;
  }
}

export function renderShaderThumbnail(
  paint: ShaderPaint,
  docShaders?: readonly ShaderDef[],
  size = 48
): string | null {
  const def = getShaderDef(paint.shader, docShaders);
  if (!def) return null;
  const key = shaderCacheKey(paint, def, size, size, paint.time ?? 0);
  const hit = thumbCache.get(key);
  if (hit) {
    thumbCache.delete(key);
    thumbCache.set(key, hit);
    return hit;
  }
  const url = renderShaderToDataUrl(paint, size, size, docShaders, paint.time ?? 0);
  if (!url) return null;
  thumbCache.set(key, url);
  if (thumbCache.size > MAX_THUMB_ENTRIES) {
    const oldest = thumbCache.keys().next().value;
    if (oldest !== undefined) thumbCache.delete(oldest);
  }
  return url;
}

export function clearShaderTileCache(): void {
  for (const entry of tileCache.values()) {
    entry.canvas.width = 1;
    entry.canvas.height = 1;
  }
  tileCache.clear();
  totalTileBytes = 0;
  thumbCache.clear();
  releaseShaderGl();
}
