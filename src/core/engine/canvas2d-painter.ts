import type { ImagePaint, Paint, PathElement, TextElement } from "../dsl/types";
import { parseColorAlpha } from "../geometry/color-utils";
import type { Matrix2D } from "../geometry/matrix";
import { isGradientPaint } from "../geometry/gradient-utils";
import { croppedPlacement } from "../geometry/image-crop";
import { focalAnchor } from "../geometry/image-fit";
import { resolveSolidPaintBlend, shouldKnockOutDropShadow } from "../geometry/paint-blend";
import { resolveStrokeWeights, strokeDashAttrs } from "../geometry/stroke-utils";
import { cornerRadiiXYOf } from "../geometry/shape-path";
import { compileVectorNetwork } from "../geometry/vector-network";
import type { BitmapCache } from "./bitmap-cache";
import {
  colorFilterToCss,
  createCanvasSurface,
  extractNodeEffects,
  paintBackdropBlur,
  paintDropShadows,
  paintInnerShadows,
  type Any2DContext,
  type AnyCanvas
} from "./canvas2d-effects";
import {
  createCanvasGradient,
  createPatternStyle,
  isEllipticalRadialGradient,
  paintDiamondGradient,
  paintEllipticalRadialGradient,
  paintPatternFill
} from "./canvas2d-patterns";
import { findLiquidGlassEffect, paintLiquidGlassBackdrop, paintLiquidGlassOptics } from "./canvas2d-liquid-glass";
import { createShaderPatternStyle, paintShaderFill } from "./canvas2d-shader";
import { paintTextNode } from "./canvas2d-text";
import { LOW_LOD_EFFECT_SCALE } from "./display-list";
import type { EngineMemoryBudget } from "./memory-budget";
import { getVideoPoster } from "./video-poster-cache";
import type { RenderNode, RenderScene } from "./scene-graph";

export { createCanvasGradient };

const MAX_PATH_CACHE = 4096;
const path2dCache = new Map<string, Path2D>();
const MAX_LARGE_BLUR_CACHE = 32;
const MAX_LARGE_BLUR_BYTES = 32 * 1024 * 1024;
export const CACHED_BLUR_THRESHOLD_PX = 4;
const LARGE_BLUR_THRESHOLD_PX = 24;
const MAX_BLUR_BUFFER_DIM = 512;

interface CachedBlurSurface {
  canvas: AnyCanvas;
  sig: string;
  pad: number;
  totalW: number;
  totalH: number;
  bufW: number;
  bufH: number;
  bytes: number;
}

export class LargeBlurCache {
  private readonly entries = new Map<string, CachedBlurSurface>();
  private readonly budget: EngineMemoryBudget | null;
  private totalBytes = 0;

  constructor(budget?: EngineMemoryBudget) {
    this.budget = budget ?? null;
  }

  get(nodeId: string, sig: string): CachedBlurSurface | null {
    const cached = this.entries.get(nodeId);
    if (!cached || cached.sig !== sig) return null;
    this.entries.delete(nodeId);
    this.entries.set(nodeId, cached);
    return cached;
  }

  getReusable(nodeId: string, contentPrefix: string, minScale: number): CachedBlurSurface | null {
    const cached = this.entries.get(nodeId);
    if (!cached || !cached.sig.startsWith(`${contentPrefix}|`)) return null;
    const cachedScale = cached.bufW / Math.max(1, cached.totalW);
    if (cachedScale + 1e-3 < minScale) return null;
    return cached;
  }

  set(nodeId: string, entry: CachedBlurSurface): void {
    const prev = this.entries.get(nodeId);
    if (prev) {
      this.totalBytes = Math.max(0, this.totalBytes - prev.bytes);
      this.entries.delete(nodeId);
    }
    this.entries.set(nodeId, entry);
    this.totalBytes += entry.bytes;
    this.trimToBudget(nodeId);
  }

  trimToBudget(keepNodeId = ""): void {
    const maxBytes = this.budget ? this.budget.maxBlurBytes() : MAX_LARGE_BLUR_BYTES;
    while (
      this.entries.size > 0 &&
      (this.entries.size > MAX_LARGE_BLUR_CACHE || this.totalBytes > maxBytes)
    ) {
      let evictedKey: string | null = null;
      for (const key of this.entries.keys()) {
        if (key === keepNodeId && this.entries.size > 1) continue;
        evictedKey = key;
        break;
      }
      if (!evictedKey) break;
      const removed = this.entries.get(evictedKey);
      this.entries.delete(evictedKey);
      if (removed) this.totalBytes = Math.max(0, this.totalBytes - removed.bytes);
      if (evictedKey === keepNodeId) break;
    }
    this.budget?.setBlurBytes(this.totalBytes);
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
    this.budget?.setBlurBytes(0);
  }

  size(): number {
    return this.entries.size;
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }
}

export function resolvePath2D(d: string): Path2D | null {
  if (!d || typeof Path2D === "undefined") return null;
  const hit = path2dCache.get(d);
  if (hit) return hit;
  try {
    const p = new Path2D(d);
    if (path2dCache.size >= MAX_PATH_CACHE) {
      const oldest = path2dCache.keys().next().value;
      if (oldest !== undefined) path2dCache.delete(oldest);
    }
    path2dCache.set(d, p);
    return p;
  } catch {
    return null;
  }
}

export interface PaintContext {
  scene: RenderScene;
  bitmaps: BitmapCache;
  blurCache?: LargeBlurCache;
  blurCacheReadOnly?: boolean;
  targetCanvas: AnyCanvas;
  targetWidth?: number;
  targetHeight?: number;
  tileOriginX: number;
  tileOriginY: number;
  worldScale: number;
  excludeIds?: ReadonlySet<string>;
  skipOuterClipDepth?: number;
  skipOuterMaskCount?: number;
  isGesturing?: boolean;
  activeTileRect?: { minX: number; minY: number; maxX: number; maxY: number };
  backdropCanvas?: AnyCanvas;
  backdropOriginX?: number;
  backdropOriginY?: number;
  skipSubpixelCull?: boolean;
  disableLowLodDegrade?: boolean;
  liveShaderTime?: number | null;
  shaderResolutionScale?: number;
  animatedShaderIds?: ReadonlySet<string> | null;
}

function liveShaderTimeForNode(node: RenderNode, pctx?: PaintContext): number | null | undefined {
  if (!pctx || pctx.liveShaderTime == null) return pctx?.liveShaderTime;
  if (!pctx.animatedShaderIds) return pctx.liveShaderTime;
  return pctx.animatedShaderIds.has(node.id) ? pctx.liveShaderTime : null;
}

export function nodeIntersectsActiveTile(node: RenderNode, pctx: PaintContext): boolean {
  const r = pctx.activeTileRect;
  if (!r) return true;
  return node.maxX >= r.minX && node.minX <= r.maxX && node.maxY >= r.minY && node.minY <= r.maxY;
}

export interface PaintNodeOptions {
  groupContentOnly?: boolean;
  asMaskSource?: boolean;
  skipOuterTransform?: boolean;
  skipLayerBlur?: boolean;
  skipAdjust?: boolean;
  skipOuterComposite?: boolean;
  unclippedRectFill?: boolean;
}

function baseFillAlphaOf(fills: readonly Paint[]): number {
  let transparency = 1;
  let seen = false;
  for (let i = 0; i < fills.length; i++) {
    const f = fills[i];
    if (!f || f.enabled === false) continue;
    seen = true;
    if (f.type !== "solid") return 1;
    const alpha = (parseColorAlpha(f.color).alphaPct / 100) * (f.opacity ?? 1);
    transparency *= Math.max(0, 1 - Math.max(0, Math.min(1, alpha)));
    if (transparency <= 0.001) return 1;
  }
  return seen ? Math.max(0, 1 - transparency) : 1;
}

function hasOpaqueBaseFill(fills: readonly Paint[]): boolean {
  for (let i = 0; i < fills.length; i++) {
    const f = fills[i];
    if (!f || f.enabled === false) continue;
    if (f.type === "solid" && (f.opacity ?? 1) >= 0.999 && (!f.blendMode || f.blendMode === "normal")) {
      const c = f.color.trim().toLowerCase();
      if (c.startsWith("#") && c.length === 7) return true;
      if (c.startsWith("#") && c.length === 4) return true;
      if (c.startsWith("rgb(")) return true;
    }
  }
  return false;
}

export function paintRenderNode(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  opts?: PaintNodeOptions
): void {
  const asMaskSource = Boolean(opts?.asMaskSource);
  const groupContentOnly = Boolean(opts?.groupContentOnly);
  if (!asMaskSource && node.isMask) return;
  if (!groupContentOnly && !asMaskSource && node.effectiveOpacity <= 0.001) return;
  if (!asMaskSource && pctx.excludeIds && pctx.excludeIds.has(node.id)) return;

  ctx.save();

  if (!opts?.skipOuterTransform) {
    applyClipChain(ctx, node, pctx);
    applyDeviceTransform(
      ctx,
      node.worldMatrix,
      node.width,
      node.height,
      pctx.worldScale,
      pctx.tileOriginX,
      pctx.tileOriginY,
      CRISP_BOX_TYPES.has(node.type)
    );
  }

  const s = pctx.worldScale;
  if (asMaskSource) {
    if (node.localOpacity < 1) ctx.globalAlpha = node.localOpacity;
  } else if (!groupContentOnly && !opts?.skipOuterComposite) {
    if (node.effectiveOpacity < 1) {
      ctx.globalAlpha = node.effectiveOpacity;
    }
    const compositeOp = mapBlendMode(node.blendMode);
    if (compositeOp) {
      ctx.globalCompositeOperation = compositeOp;
    }
  }

  const lowLod = !asMaskSource && !pctx.disableLowLodDegrade && s < LOW_LOD_EFFECT_SCALE;
  const rawEffects = extractNodeEffects(node.effects);
  const effects = lowLod
    ? { dropShadows: [], innerShadows: [], layerBlur: rawEffects.layerBlur, backdropBlur: null }
    : rawEffects;
  const adjustCss = !groupContentOnly && !asMaskSource && !opts?.skipAdjust ? colorFilterToCss(node.el.adjust) : null;

  const hasBackdropOrGlass = Boolean(effects.backdropBlur) || Boolean(!lowLod && findLiquidGlassEffect(node));
  const blurThreshold = pctx.blurCache ? CACHED_BLUR_THRESHOLD_PX : LARGE_BLUR_THRESHOLD_PX;
  if (
    !opts?.skipLayerBlur &&
    !asMaskSource &&
    !groupContentOnly &&
    !hasBackdropOrGlass &&
    effects.layerBlur &&
    effects.layerBlur.blur * s > blurThreshold &&
    node.type !== "line" &&
    node.type !== "arrow"
  ) {
    if (paintLargeLayerBlur(ctx, node, pctx, effects.layerBlur.blur, adjustCss, lowLod)) {
      ctx.restore();
      return;
    }
  }

  const filterParts: string[] = [];
  if (!opts?.skipLayerBlur && effects.layerBlur && effects.layerBlur.blur > 0 && (asMaskSource || !groupContentOnly)) {
    const blurPx = Math.min(256, effects.layerBlur.blur * s);
    if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
  }
  if (adjustCss) {
    filterParts.push(adjustCss);
  }
  if (filterParts.length > 0) {
    ctx.filter = filterParts.join(" ");
  }

  if (node.isMissingMaster && !asMaskSource) {
    ctx.fillStyle = "rgba(255, 83, 83, 0.08)";
    ctx.fillRect(0, 0, Math.max(1, node.width), Math.max(1, node.height));
    ctx.strokeStyle = "#FF5353";
    ctx.lineWidth = 1 / Math.max(0.05, s);
    ctx.setLineDash([4 / Math.max(0.05, s), 3 / Math.max(0.05, s)]);
    ctx.strokeRect(0, 0, Math.max(1, node.width), Math.max(1, node.height));
    ctx.restore();
    return;
  }

  if (node.type === "text") {
    paintTextNode(
      ctx,
      node.el as TextElement,
      node.fills,
      node.strokes,
      s,
      resolvePath2D,
      createCanvasGradient,
      effects,
      pctx.scene.onPathGuides.get(node.id),
      pctx.scene.shaders,
      liveShaderTimeForNode(node, pctx),
      pctx.shaderResolutionScale
    );
    ctx.restore();
    return;
  }

  if (node.type === "line" || node.type === "arrow") {
    paintLineOrArrow(ctx, node, pctx, effects);
    ctx.restore();
    return;
  }

  if (node.type === "path" && (node.el as PathElement).network) {
    paintVectorNetwork(ctx, node, pctx, effects, asMaskSource, groupContentOnly);
    ctx.restore();
    return;
  }

  const rawPathD =
    opts?.unclippedRectFill && node.width > 0 && node.height > 0
      ? `M 0 0 H ${node.width} V ${node.height} H 0 Z`
      : node.shapePathD;
  const path = resolvePath2D(rawPathD);
  if (!path) {
    ctx.restore();
    return;
  }

  if (node.type === "video" || node.type === "code") {
    paintMediaFallback(ctx, node, path, pctx);
    ctx.restore();
    return;
  }

  if (asMaskSource) {
    if (node.fills.length > 0) {
      paintFills(ctx, node, path, node.fillRule, pctx, true);
    } else {
      ctx.fillStyle = "#FFFFFF";
      ctx.fill(path, node.fillRule);
    }
    ctx.restore();
    return;
  }

  const glassEffect = !groupContentOnly && !lowLod ? findLiquidGlassEffect(node) : null;
  const paintBackdropInTile = nodeIntersectsActiveTile(node, pctx) || Boolean(effects.layerBlur);
  if (glassEffect && paintBackdropInTile) {
    paintLiquidGlassBackdrop(ctx, pctx.targetCanvas, node, path, glassEffect, s, pctx.tileOriginX, pctx.tileOriginY, {
      isGesturing: pctx.isGesturing,
      backdropCanvas: pctx.backdropCanvas,
      backdropOriginX: pctx.backdropOriginX,
      backdropOriginY: pctx.backdropOriginY
    });
  } else if (!groupContentOnly && effects.backdropBlur && paintBackdropInTile) {
    paintBackdropBlur(
      ctx,
      pctx.targetCanvas,
      path,
      node.fillRule,
      effects.backdropBlur.blur,
      s,
      pctx.tileOriginX,
      pctx.tileOriginY,
      node.minX,
      node.minY,
      node.maxX,
      node.maxY
    );
  }

  if (!groupContentOnly && effects.dropShadows.length > 0 && (node.fills.length > 0 || node.strokes.length > 0)) {
    paintDropShadows(ctx, path, node.fillRule, effects.dropShadows, s, {
      knockOutInterior: shouldKnockOutDropShadow(node.fills, node.effects),
      opaqueBaseFill: hasOpaqueBaseFill(node.fills),
      baseFillAlpha: baseFillAlphaOf(node.fills),
      width: node.width,
      height: node.height,
      cacheKey: node.shapePathD
    });
  }

  if (node.fills.length > 0) {
    paintFills(ctx, node, path, node.fillRule, pctx, false);
  }

  if (glassEffect) {
    paintLiquidGlassOptics(ctx, node, path, glassEffect, s);
  }

  if (!groupContentOnly && effects.innerShadows.length > 0) {
    paintInnerShadows(ctx, path, node.fillRule, effects.innerShadows, node.width, node.height, s, node.shapePathD);
  }

  if (node.strokes.length > 0) {
    paintStrokes(ctx, node, path, pctx);
  }

  ctx.restore();
}

function paintLargeLayerBlur(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  blurWorld: number,
  adjustCss: string | null,
  outerLowLod: boolean
): boolean {
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const pad = blurWorld * 2.5 + 4;
  const totalW = w + pad * 2;
  const totalH = h + pad * 2;
  const isSmallOrMediumBlur = blurWorld * pctx.worldScale <= LARGE_BLUR_THRESHOLD_PX;
  const maxDim = isSmallOrMediumBlur
    ? 2048
    : pctx.worldScale > 1.5
      ? MAX_BLUR_BUFFER_DIM * 2
      : MAX_BLUR_BUFFER_DIM;
  if (isSmallOrMediumBlur) {
    if (Math.ceil(totalW * pctx.worldScale) > maxDim || Math.ceil(totalH * pctx.worldScale) > maxDim) {
      return false;
    }
  }
  const desiredBlurScale = Math.min(LARGE_BLUR_THRESHOLD_PX / Math.max(1, blurWorld), pctx.worldScale);
  const effScale = Math.max(
    1 / Math.max(totalW, totalH),
    Math.min(desiredBlurScale, maxDim / Math.max(totalW, totalH))
  );
  const bufW = Math.max(1, Math.ceil(totalW * effScale));
  const bufH = Math.max(1, Math.ceil(totalH * effScale));
  const effBlur = blurWorld * effScale;
  const contentKey = `${node.contentSig}|${adjustCss ?? ""}|${outerLowLod ? 1 : 0}`;
  const sig = `${contentKey}|${bufW}x${bufH}|${effBlur.toFixed(2)}`;

  const blurCache = pctx.blurCache;
  let cached = blurCache
    ? pctx.blurCacheReadOnly
      ? blurCache.getReusable(node.id, contentKey, effScale)
      : blurCache.get(node.id, sig)
    : null;
  if (!cached) {
    const surf = createCanvasSurface(bufW, bufH);
    if (!surf) return false;
    const octx = surf.ctx;
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, bufW, bufH);
    octx.setTransform(effScale, 0, 0, effScale, pad * effScale, pad * effScale);
    const parts = [`blur(${effBlur.toFixed(2)}px)`];
    if (adjustCss) parts.push(adjustCss);
    octx.filter = parts.join(" ");
    paintRenderNode(octx, node, { ...pctx, worldScale: effScale, disableLowLodDegrade: !outerLowLod }, {
      skipOuterTransform: true,
      skipLayerBlur: true,
      skipAdjust: true,
      skipOuterComposite: true
    });
    cached = { canvas: surf.canvas, sig, pad, totalW, totalH, bufW, bufH, bytes: bufW * bufH * 4 };
    if (!pctx.blurCacheReadOnly) blurCache?.set(node.id, cached);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(cached.canvas as CanvasImageSource, 0, 0, cached.bufW, cached.bufH, -cached.pad, -cached.pad, cached.totalW, cached.totalH);
  return true;
}

const CRISP_BOX_TYPES = new Set<string>(["rect", "frame", "component", "componentSet", "instance"]);

export function applyDeviceTransform(
  ctx: Any2DContext,
  m: Matrix2D,
  width: number,
  height: number,
  scale: number,
  originX: number,
  originY: number,
  snapToPixels = false
): void {
  const a = m.a * scale;
  const b = m.b * scale;
  const c = m.c * scale;
  const d = m.d * scale;
  const e = (m.e - originX) * scale;
  const f = (m.f - originY) * scale;
  if (snapToPixels && b === 0 && c === 0 && a > 0 && d > 0 && width > 0 && height > 0) {
    const x0 = Math.round(e);
    const y0 = Math.round(f);
    const x1 = Math.round(e + a * width);
    const y1 = Math.round(f + d * height);
    if (x1 > x0 && y1 > y0) {
      ctx.setTransform((x1 - x0) / width, 0, 0, (y1 - y0) / height, x0, y0);
      return;
    }
  }
  ctx.setTransform(a, b, c, d, e, f);
}

export function applyClipChain(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext
): void {
  const s = pctx.worldScale;
  const clipStart = pctx.skipOuterClipDepth ?? 0;
  for (let i = clipStart; i < node.clips.length; i++) {
    const clip = node.clips[i];
    const cp = resolvePath2D(clip.pathD);
    if (!cp) continue;
    applyDeviceTransform(ctx, clip.worldMatrix, clip.width, clip.height, s, pctx.tileOriginX, pctx.tileOriginY, true);
    ctx.clip(cp);
  }
  const maskStart = pctx.skipOuterMaskCount ?? 0;
  for (let i = maskStart; i < node.masks.length; i++) {
    const mask = node.masks[i];
    if (!mask.maskPathD || !mask.isSimpleClip) continue;
    const mp = resolvePath2D(mask.maskPathD);
    if (!mp) continue;
    applyDeviceTransform(ctx, mask.worldMatrix, mask.width, mask.height, s, pctx.tileOriginX, pctx.tileOriginY, true);
    ctx.clip(mp, mask.fillRule);
  }
}

function paintFills(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  fillRule: CanvasFillRule,
  pctx: PaintContext,
  isMaskStencil: boolean
): void {
  const baseAlpha = ctx.globalAlpha;
  for (let i = 0; i < node.fills.length; i++) {
    const fill = node.fills[i];
    if (!fill || fill.enabled === false) continue;
    const resolved = resolveSolidPaintBlend(fill, node.fills, false, isMaskStencil);
    if (resolved.opacity <= 0.001) continue;

    ctx.save();
    ctx.globalAlpha = baseAlpha * resolved.opacity;
    const bm = mapBlendMode(resolved.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;

    if (fill.type === "solid") {
      ctx.fillStyle = resolved.fillVal ?? fill.color;
      ctx.fill(path, fillRule);
    } else if (fill.type === "diamond-gradient") {
      paintDiamondGradient(ctx, fill, path, fillRule, node.width, node.height);
    } else if (isEllipticalRadialGradient(fill, node.width, node.height)) {
      paintEllipticalRadialGradient(
        ctx,
        fill as Extract<Paint, { type: "radial-gradient" }>,
        path,
        fillRule,
        node.width,
        node.height
      );
    } else if (isGradientPaint(fill)) {
      const grad = createCanvasGradient(ctx, fill, node.width, node.height);
      if (grad) {
        ctx.fillStyle = grad;
        ctx.fill(path, fillRule);
      }
    } else if (fill.type === "image") {
      paintImageFill(ctx, node, path, fillRule, fill, pctx);
    } else if (fill.type === "pattern") {
      paintPatternFill(ctx, fill, path, fillRule, node.width, node.height, pctx.worldScale);
    } else if (fill.type === "shader") {
      ctx.save();
      ctx.clip(path, fillRule);
      paintShaderFill(
        ctx as CanvasRenderingContext2D,
        fill,
        node.width,
        node.height,
        pctx.scene.shaders,
        liveShaderTimeForNode(node, pctx),
        pctx.shaderResolutionScale,
        pctx.worldScale
      );
      ctx.restore();
    }
    ctx.restore();
  }
}

function paintImageFill(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  fillRule: CanvasFillRule,
  fill: ImagePaint,
  pctx: PaintContext
): void {
  const uri = pctx.scene.assetUriById.get(fill.assetId);
  if (!uri) return;
  const cropScale = fill.fit === "crop" && fill.crop?.scale ? Math.max(1, fill.crop.scale) : 1;
  const edgePx = Math.max(node.width, node.height) * pctx.worldScale * cropScale;
  const bm = pctx.bitmaps.get(uri, edgePx);
  if (!bm) {
    ctx.fillStyle = "rgba(128,128,128,0.12)";
    ctx.fill(path, fillRule);
    return;
  }

  ctx.save();
  ctx.clip(path, fillRule);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = pctx.worldScale < 1 ? "medium" : "high";

  const imgFilter = colorFilterToCss(fill.adjust);
  if (imgFilter) {
    ctx.filter = ctx.filter && ctx.filter !== "none" ? `${ctx.filter} ${imgFilter}` : imgFilter;
  }

  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const fit = fill.fit || "cover";

  if (fit === "crop") {
    const placement = croppedPlacement(fill, { width: w, height: h }, { width: bm.width, height: bm.height });
    if (placement) {
      ctx.translate(placement.x, placement.y);
      if (placement.rotation) {
        ctx.translate(placement.width * 0.5, placement.height * 0.5);
        ctx.rotate((placement.rotation * Math.PI) / 180);
        ctx.translate(-placement.width * 0.5, -placement.height * 0.5);
      }
      ctx.drawImage(bm.source, 0, 0, placement.width, placement.height);
      ctx.restore();
      return;
    }
  }

  if (fit === "fill") {
    ctx.drawImage(bm.source, 0, 0, w, h);
  } else {
    const imgRatio = bm.width / Math.max(1, bm.height);
    const boxRatio = w / h;
    let drawW = w;
    let drawH = h;
    if (fit === "contain") {
      if (imgRatio > boxRatio) drawH = w / imgRatio;
      else drawW = h * imgRatio;
    } else {
      if (imgRatio > boxRatio) drawW = h * imgRatio;
      else drawH = w / imgRatio;
    }
    const anchor = focalAnchor(fill.focalPoint);
    const dx = (w - drawW) * anchor.x;
    const dy = (h - drawH) * anchor.y;
    ctx.drawImage(bm.source, dx, dy, drawW, drawH);
  }
  ctx.restore();
}

function applyStrokeStyleAttrs(
  ctx: Any2DContext,
  s: any,
  override?: { cap?: CanvasLineCap; join?: CanvasLineJoin }
): void {
  const dash = strokeDashAttrs(s);
  if (dash.strokeDasharray) {
    const nums = dash.strokeDasharray
      .split(/\s+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n >= 0);
    if (nums.length > 0) ctx.setLineDash(nums);
  }
  if (dash.strokeDashoffset) {
    const off = Number(dash.strokeDashoffset);
    if (Number.isFinite(off)) ctx.lineDashOffset = off;
  }
  if (override?.cap) ctx.lineCap = override.cap;
  else if (dash.strokeLinecap) ctx.lineCap = dash.strokeLinecap;
  if (override?.join) ctx.lineJoin = override.join;
  else if (dash.strokeLinejoin) ctx.lineJoin = dash.strokeLinejoin;
  if (dash.strokeMiterlimit !== undefined) ctx.miterLimit = dash.strokeMiterlimit;
}

function paintStrokes(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  pctx: PaintContext,
  strokeOverride?: { cap?: CanvasLineCap; join?: CanvasLineJoin }
): void {
  const baseAlpha = ctx.globalAlpha;
  const isRectangular =
    node.type === "rect" ||
    node.type === "frame" ||
    node.type === "component" ||
    node.type === "instance";
  const borderRadius = node.type === "instance" ? node.instanceBox?.borderRadius ?? (node.el as any).borderRadius : (node.el as any).borderRadius;
  const borderRadiusY = node.type === "instance" ? node.instanceBox?.borderRadiusY : (node.el as any).borderRadiusY;

  for (let i = 0; i < node.strokes.length; i++) {
    const s = node.strokes[i];
    if (!s || s.enabled === false) continue;
    const baseOp = typeof s.opacity === "number" ? s.opacity : 1;
    const resolvedPaint = s.paint ? resolveSolidPaintBlend(s.paint, [s.paint], false, false) : null;
    const op = resolvedPaint ? baseOp * resolvedPaint.opacity : baseOp;
    if (op <= 0.001) continue;

    const style = resolveStrokeStyle(ctx, s, node.width, node.height, pctx.worldScale, resolvedPaint?.fillVal, pctx, node);
    if (!style) continue;

    ctx.save();
    ctx.globalAlpha = baseAlpha * op;
    const bm = mapBlendMode(resolvedPaint?.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;
    ctx.strokeStyle = style;
    applyStrokeStyleAttrs(ctx, s, strokeOverride);

    const weights = isRectangular ? resolveStrokeWeights(s) : null;
    if (weights && !weights.isUniform) {
      paintNonUniformRectStroke(
        ctx,
        path,
        node.fillRule,
        node.width,
        node.height,
        borderRadius,
        borderRadiusY,
        weights,
        style,
        s.align || "center"
      );
      ctx.restore();
      continue;
    }

    const width = Number(s.width) || 1;
    const align = s.align || "center";

    if (align === "inside") {
      ctx.clip(path, node.fillRule);
      ctx.lineWidth = width * 2;
      ctx.stroke(path);
    } else if (align === "outside") {
      const pad = width * 2 + 16;
      const outerClip = new Path2D();
      outerClip.rect(-pad, -pad, node.width + pad * 2, node.height + pad * 2);
      outerClip.addPath(path);
      ctx.clip(outerClip, "evenodd");
      ctx.lineWidth = width * 2;
      ctx.stroke(path);
    } else {
      ctx.lineWidth = width;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

function paintNonUniformRectStroke(
  ctx: Any2DContext,
  path: Path2D,
  fillRule: CanvasFillRule,
  w: number,
  h: number,
  radiusX: any,
  radiusY: any,
  weights: { top: number; right: number; bottom: number; left: number },
  style: string | CanvasGradient | CanvasPattern,
  align: "inside" | "center" | "outside"
): void {
  const { top, right, bottom, left } = weights;
  if (top === 0 && right === 0 && bottom === 0 && left === 0) return;

  const [[tlX, trX, brX, blX], [tlY, trY, brY, blY]] = cornerRadiiXYOf(radiusX, radiusY, w, h);
  const offset = (weight: number): number =>
    align === "inside" ? weight / 2 : align === "outside" ? -weight / 2 : 0;
  const offTop = offset(top);
  const offRight = offset(right);
  const offBottom = offset(bottom);
  const offLeft = offset(left);
  const hasArc = (rx: number, ry: number, a: number, b: number): boolean =>
    rx > 0 && ry > 0 && a > 0 && b > 0;
  const tlArc = hasArc(tlX, tlY, top, left);
  const trArc = hasArc(trX, trY, top, right);
  const brArc = hasArc(brX, brY, bottom, right);
  const blArc = hasArc(blX, blY, bottom, left);

  ctx.save();
  if (align === "inside") {
    ctx.clip(path, fillRule);
  } else if (align === "outside") {
    const pad = Math.max(top, right, bottom, left) * 2 + 16;
    const outerClip = new Path2D();
    outerClip.rect(-pad, -pad, w + pad * 2, h + pad * 2);
    outerClip.addPath(path);
    ctx.clip(outerClip, "evenodd");
  }
  ctx.strokeStyle = style;

  const line = (x1: number, y1: number, x2: number, y2: number, width: number) => {
    if (x1 === x2 && y1 === y2) return;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };

  const arc = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    start: number,
    end: number,
    anticlockwise: boolean,
    width: number
  ) => {
    if (rx <= 0 || ry <= 0) return;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, start, end, anticlockwise);
    ctx.stroke();
  };

  if (top > 0) line(tlArc ? tlX : 0, offTop, trArc ? w - trX : w, offTop, top);
  if (bottom > 0) line(blArc ? blX : 0, h - offBottom, brArc ? w - brX : w, h - offBottom, bottom);
  if (left > 0) line(offLeft, tlArc ? tlY : 0, offLeft, blArc ? h - blY : h, left);
  if (right > 0) line(w - offRight, trArc ? trY : 0, w - offRight, brArc ? h - brY : h, right);

  const offTL = offset(Math.max(top, left));
  const offTR = offset(Math.max(top, right));
  const offBR = offset(Math.max(bottom, right));
  const offBL = offset(Math.max(bottom, left));

  if (tlArc) arc(tlX, tlY, tlX - offTL, tlY - offTL, -Math.PI / 2, Math.PI, true, Math.max(top, left));
  if (trArc) arc(w - trX, trY, trX - offTR, trY - offTR, -Math.PI / 2, 0, false, Math.max(top, right));
  if (brArc) arc(w - brX, h - brY, brX - offBR, brY - offBR, 0, Math.PI / 2, false, Math.max(bottom, right));
  if (blArc) arc(blX, h - blY, blX - offBL, blY - offBL, Math.PI, Math.PI / 2, true, Math.max(bottom, left));

  ctx.restore();
}

function drawArrowMarker(
  ctx: Any2DContext,
  x: number,
  y: number,
  angle: number,
  strokeWidth: number,
  kind: "arrow-triangle" | "arrow-lines",
  style: string | CanvasGradient | CanvasPattern
): void {
  const s = Math.max(1, strokeWidth);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.setLineDash([]);
  if (kind === "arrow-triangle") {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-10 * s, -3.5 * s);
    ctx.lineTo(-10 * s, 3.5 * s);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.strokeStyle = style;
    ctx.lineWidth = 1.5 * s;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(-6 * s, -3.5 * s);
    ctx.lineTo(0, 0);
    ctx.lineTo(-6 * s, 3.5 * s);
    ctx.stroke();
  }
  ctx.restore();
}

function paintLineOrArrow(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  effects: ReturnType<typeof extractNodeEffects>
): void {
  const dx = (node.el as any).dx ?? node.width;
  const dy = (node.el as any).dy ?? node.height;
  const strokes =
    node.strokes.length > 0
      ? node.strokes
      : [{ color: (node.el as any).strokes?.[0]?.color || "#FFFFFF", width: 2 }];

  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (!s || s.enabled === false) continue;
    const baseOp = typeof s.opacity === "number" ? s.opacity : 1;
    const resolvedPaint = s.paint ? resolveSolidPaintBlend(s.paint, [s.paint], false, false) : null;
    const op = resolvedPaint ? baseOp * resolvedPaint.opacity : baseOp;
    if (op <= 0.001) continue;
    const style = resolveStrokeStyle(
      ctx,
      s,
      Math.max(1, Math.abs(dx)),
      Math.max(1, Math.abs(dy)),
      pctx.worldScale,
      resolvedPaint?.fillVal,
      pctx,
      node
    );
    if (!style) continue;

    ctx.save();
    ctx.globalAlpha *= op;
    const bm = mapBlendMode(resolvedPaint?.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;
    ctx.strokeStyle = style;
    ctx.lineWidth = Number(s.width) || 2;
    ctx.lineCap = s.cap || "round";
    applyStrokeStyleAttrs(ctx, s);

    if (effects.dropShadows.length > 0) {
      const sh = effects.dropShadows[0];
      ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
      ctx.shadowBlur = Math.min(96, (Number(sh.blur) || 0) * pctx.worldScale);
      ctx.shadowOffsetX = (Number(sh.offset?.x) || 0) * pctx.worldScale;
      ctx.shadowOffsetY = (Number(sh.offset?.y) || 0) * pctx.worldScale;
    }

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dx, dy);
    ctx.stroke();

    if (node.type === "arrow" && i === strokes.length - 1) {
      const angle = Math.atan2(dy, dx);
      drawArrowMarker(ctx, dx, dy, angle, ctx.lineWidth, "arrow-triangle", style);
    }
    ctx.restore();
  }
}

function paintVectorNetwork(
  ctx: Any2DContext,
  node: RenderNode,
  pctx: PaintContext,
  effects: ReturnType<typeof extractNodeEffects>,
  asMaskSource: boolean,
  groupContentOnly: boolean
): void {
  const pathEl = node.el as PathElement;
  const compiled = compileVectorNetwork(pathEl.network!);
  const outlinePath = compiled.outlineD ? resolvePath2D(compiled.outlineD) : null;

  if (!asMaskSource && !groupContentOnly && effects.backdropBlur && outlinePath) {
    paintBackdropBlur(
      ctx,
      pctx.targetCanvas,
      outlinePath,
      "nonzero",
      effects.backdropBlur.blur,
      pctx.worldScale,
      pctx.tileOriginX,
      pctx.tileOriginY,
      node.minX,
      node.minY,
      node.maxX,
      node.maxY
    );
  }

  if (!asMaskSource && !groupContentOnly && effects.dropShadows.length > 0 && outlinePath) {
    paintDropShadows(ctx, outlinePath, "nonzero", effects.dropShadows, pctx.worldScale, {
      knockOutInterior: shouldKnockOutDropShadow(node.fills, node.effects),
      opaqueBaseFill: hasOpaqueBaseFill(node.fills),
      baseFillAlpha: baseFillAlphaOf(node.fills),
      width: node.width,
      height: node.height,
      cacheKey: compiled.outlineD
    });
  }

  const fillEnabled = asMaskSource || pathEl.fillEnabled !== false;
  if (fillEnabled) {
    for (const region of compiled.fillRegions) {
      const rp = resolvePath2D(region.d);
      if (!rp) continue;
      if (asMaskSource) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fill(rp, region.fillRule);
        continue;
      }
      const fills =
        region.fills !== undefined
          ? region.fills.filter((f) => f && f.enabled !== false)
          : node.fills;
      if (fills.length > 0) {
        paintFills(ctx, { ...node, fills }, rp, region.fillRule, pctx, false);
      }
    }
  }

  if (!asMaskSource && !groupContentOnly && effects.innerShadows.length > 0 && outlinePath) {
    paintInnerShadows(ctx, outlinePath, "nonzero", effects.innerShadows, node.width, node.height, pctx.worldScale, compiled.outlineD);
  }

  if (asMaskSource || node.strokes.length === 0) return;

  if (!compiled.hasCustomVertexCaps) {
    if (compiled.strokeD) {
      const sp = resolvePath2D(compiled.strokeD);
      if (sp) paintStrokes(ctx, node, sp, pctx);
    }
    return;
  }

  for (const seg of compiled.strokePaths) {
    const sp = resolvePath2D(seg.d);
    if (!sp) continue;
    const cap =
      seg.cap === "butt" || seg.cap === "round" || seg.cap === "square" ? seg.cap : undefined;
    paintStrokes(ctx, node, sp, pctx, { cap, join: seg.join });
    const topStroke = node.strokes[node.strokes.length - 1];
    const style = topStroke
      ? resolveStrokeStyle(ctx, topStroke, node.width, node.height, pctx.worldScale, undefined, pctx, node)
      : null;
    if (!style) continue;
    const sw = Number(topStroke.width) || 1;
    const capStartArrow = seg.capStart === "arrow-triangle" || seg.capStart === "arrow-lines" ? seg.capStart : null;
    const capEndArrow = seg.cap === "arrow-triangle" || seg.cap === "arrow-lines" ? seg.cap : null;
    if (capStartArrow || capEndArrow) {
      const ends = pathEndpointsAndAngles(seg.d);
      if (ends) {
        if (capStartArrow) {
          drawArrowMarker(ctx, ends.start.x, ends.start.y, ends.startAngle, sw, capStartArrow, style);
        }
        if (capEndArrow) {
          drawArrowMarker(ctx, ends.end.x, ends.end.y, ends.endAngle, sw, capEndArrow, style);
        }
      }
    }
  }
}

function pathEndpointsAndAngles(d: string): {
  start: { x: number; y: number };
  end: { x: number; y: number };
  startAngle: number;
  endAngle: number;
} | null {
  const nums = d.match(/[MLCQZmlcqz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  if (!nums || nums.length < 3) return null;
  const pts: Array<{ x: number; y: number }> = [];
  let i = 0;
  let cmd = "";
  while (i < nums.length) {
    const tok = nums[i];
    if (/^[MLCQZmlcqz]$/.test(tok)) {
      cmd = tok;
      i += 1;
      continue;
    }
    if (cmd === "M" || cmd === "L") {
      pts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
      i += 2;
    } else if (cmd === "C") {
      pts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
      pts.push({ x: Number(nums[i + 2]), y: Number(nums[i + 3]) });
      pts.push({ x: Number(nums[i + 4]), y: Number(nums[i + 5]) });
      i += 6;
    } else if (cmd === "Q") {
      pts.push({ x: Number(nums[i]), y: Number(nums[i + 1]) });
      pts.push({ x: Number(nums[i + 2]), y: Number(nums[i + 3]) });
      i += 4;
    } else {
      i += 1;
    }
  }
  if (pts.length < 2) return null;
  const start = pts[0];
  const afterStart = pts.find((p) => Math.hypot(p.x - start.x, p.y - start.y) > 1e-4) ?? pts[1];
  const end = pts[pts.length - 1];
  let beforeEnd = pts[pts.length - 2];
  for (let k = pts.length - 2; k >= 0; k--) {
    if (Math.hypot(pts[k].x - end.x, pts[k].y - end.y) > 1e-4) {
      beforeEnd = pts[k];
      break;
    }
  }
  return {
    start,
    end,
    startAngle: Math.atan2(start.y - afterStart.y, start.x - afterStart.x),
    endAngle: Math.atan2(end.y - beforeEnd.y, end.x - beforeEnd.x)
  };
}

function resolveStrokeStyle(
  ctx: Any2DContext,
  stroke: any,
  width: number,
  height: number,
  worldScale = 1,
  resolvedSolid?: string,
  pctx?: PaintContext,
  node?: RenderNode
): string | CanvasGradient | CanvasPattern | null {
  if (stroke.paint && isGradientPaint(stroke.paint)) {
    return createCanvasGradient(ctx, stroke.paint, width, height);
  }
  if (stroke.paint?.type === "pattern") {
    return createPatternStyle(ctx, stroke.paint, width, height, worldScale);
  }
  if (stroke.paint?.type === "shader") {
    return createShaderPatternStyle(
      ctx as CanvasRenderingContext2D,
      stroke.paint,
      width,
      height,
      pctx?.scene.shaders,
      node ? liveShaderTimeForNode(node, pctx) : pctx?.liveShaderTime,
      worldScale,
      pctx?.shaderResolutionScale
    );
  }
  if (stroke.paint?.type === "solid") return resolvedSolid ?? stroke.paint.color;
  return stroke.color || "#000000";
}

function paintMediaFallback(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  pctx: PaintContext
): void {
  const w = Math.max(1, node.width);
  const h = Math.max(1, node.height);
  const posterAssetId = (node.el as { posterAssetId?: string }).posterAssetId;
  if (posterAssetId) {
    const uri = pctx.scene.assetUriById.get(posterAssetId);
    if (uri) {
      const edgePx = Math.max(w, h) * pctx.worldScale;
      const bm = pctx.bitmaps.get(uri, edgePx);
      if (bm) {
        ctx.save();
        ctx.clip(path, node.fillRule);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = pctx.worldScale < 1 ? "medium" : "high";
        ctx.drawImage(bm.source, 0, 0, w, h);
        ctx.restore();
        return;
      }
    }
  }
  if (node.type === "video") {
    const assetId = (node.el as { assetId?: string }).assetId;
    const uri = assetId ? pctx.scene.assetUriById.get(assetId) : undefined;
    const poster = uri ? getVideoPoster(uri) : null;
    ctx.save();
    ctx.clip(path, node.fillRule);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, w, h);
    if (poster && poster.width > 0 && poster.height > 0) {
      const videoRatio = poster.width / poster.height;
      const boxRatio = w / h;
      let dw = w;
      let dh = h;
      if (videoRatio > boxRatio) dh = w / videoRatio;
      else dw = h * videoRatio;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = pctx.worldScale < 1 ? "medium" : "high";
      ctx.drawImage(poster as CanvasImageSource, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
    }
    ctx.restore();
    return;
  }
  if (node.type === "code") return;
  ctx.fillStyle = "#f4f4f5";
  ctx.fill(path, node.fillRule);
  ctx.strokeStyle = "#d4d4d8";
  ctx.lineWidth = 1;
  ctx.stroke(path);
}

export function mapBlendMode(mode: string | undefined): GlobalCompositeOperation | null {
  if (!mode || mode === "normal" || mode === "pass-through") return null;
  if (mode === "plus-lighter") return "lighter";
  return mode as GlobalCompositeOperation;
}
