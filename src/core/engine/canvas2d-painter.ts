import type { ImagePaint, Paint, PathElement, PatternPaint, TextElement } from "../dsl/types";
import { getGradientStops, isGradientPaint, linearLeverEndpoints } from "../geometry/gradient-utils";
import { croppedPlacement } from "../geometry/image-crop";
import { focalAnchor } from "../geometry/image-fit";
import { resolveStrokeWeights, strokeDashAttrs } from "../geometry/stroke-utils";
import { cornerRadiiXYOf } from "../geometry/shape-path";
import { compileVectorNetwork } from "../geometry/vector-network";
import type { BitmapCache } from "./bitmap-cache";
import {
  colorFilterToCss,
  extractNodeEffects,
  paintBackdropBlur,
  paintDropShadows,
  paintInnerShadows,
  type Any2DContext,
  type AnyCanvas
} from "./canvas2d-effects";
import { paintTextNode } from "./canvas2d-text";
import type { RenderNode, RenderScene } from "./scene-graph";

const MAX_PATH_CACHE = 4096;
const path2dCache = new Map<string, Path2D>();
const diamondCache = new Map<string, AnyCanvas>();
const patternTileCache = new Map<string, AnyCanvas>();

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
  targetCanvas: AnyCanvas;
  tileOriginX: number;
  tileOriginY: number;
  worldScale: number;
  excludeIds?: ReadonlySet<string>;
}

export function paintRenderNode(ctx: Any2DContext, node: RenderNode, pctx: PaintContext): void {
  if (node.isMask || node.effectiveOpacity <= 0.001) return;
  if (pctx.excludeIds && pctx.excludeIds.has(node.id)) return;

  ctx.save();

  applyClipChain(ctx, node, pctx);

  const m = node.worldMatrix;
  const s = pctx.worldScale;
  ctx.setTransform(
    m.a * s,
    m.b * s,
    m.c * s,
    m.d * s,
    (m.e - pctx.tileOriginX) * s,
    (m.f - pctx.tileOriginY) * s
  );

  if (node.effectiveOpacity < 1) {
    ctx.globalAlpha = node.effectiveOpacity;
  }
  const compositeOp = mapBlendMode(node.blendMode);
  if (compositeOp) {
    ctx.globalCompositeOperation = compositeOp;
  }

  const effects = extractNodeEffects(node.effects);
  const filterParts: string[] = [];
  if (effects.layerBlur && effects.layerBlur.blur > 0) {
    const blurPx = Math.min(64, effects.layerBlur.blur * s);
    if (blurPx >= 0.4) filterParts.push(`blur(${blurPx.toFixed(1)}px)`);
  }
  const adjustCss = colorFilterToCss(node.el.adjust);
  if (adjustCss) filterParts.push(adjustCss);
  if (filterParts.length > 0) {
    ctx.filter = filterParts.join(" ");
  }

  if (node.type === "text") {
    paintTextNode(ctx, node.el as TextElement, node.fills, node.strokes, s, resolvePath2D, createCanvasGradient);
    ctx.restore();
    return;
  }

  if (node.type === "line" || node.type === "arrow") {
    paintLineOrArrow(ctx, node, s);
    ctx.restore();
    return;
  }

  if (node.type === "path" && (node.el as PathElement).network) {
    paintVectorNetwork(ctx, node, pctx);
    ctx.restore();
    return;
  }

  const path = resolvePath2D(node.shapePathD);
  if (!path) {
    ctx.restore();
    return;
  }

  if (node.type === "html" || node.type === "video") {
    paintMediaFallback(ctx, node, path, pctx);
    ctx.restore();
    return;
  }

  if (effects.backdropBlur) {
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

  if (effects.dropShadows.length > 0 && (node.fills.length > 0 || node.strokes.length > 0)) {
    paintDropShadows(ctx, path, node.fillRule, effects.dropShadows, s);
  }

  if (node.fills.length > 0) {
    paintFills(ctx, node, path, node.fillRule, pctx);
  }

  if (effects.innerShadows.length > 0) {
    paintInnerShadows(ctx, path, node.fillRule, effects.innerShadows, node.width, node.height, s);
  }

  if (node.strokes.length > 0) {
    paintStrokes(ctx, node, path, pctx);
  }

  ctx.restore();
}

function applyClipChain(ctx: Any2DContext, node: RenderNode, pctx: PaintContext): void {
  const s = pctx.worldScale;
  for (let i = 0; i < node.clips.length; i++) {
    const clip = node.clips[i];
    const cp = resolvePath2D(clip.pathD);
    if (!cp) continue;
    const cm = clip.worldMatrix;
    ctx.setTransform(
      cm.a * s,
      cm.b * s,
      cm.c * s,
      cm.d * s,
      (cm.e - pctx.tileOriginX) * s,
      (cm.f - pctx.tileOriginY) * s
    );
    ctx.clip(cp);
  }
  if (node.mask && node.mask.maskPathD) {
    const mp = resolvePath2D(node.mask.maskPathD);
    if (mp) {
      const mm = node.mask.worldMatrix;
      ctx.setTransform(
        mm.a * s,
        mm.b * s,
        mm.c * s,
        mm.d * s,
        (mm.e - pctx.tileOriginX) * s,
        (mm.f - pctx.tileOriginY) * s
      );
      if (node.mask.invert) {
        const inv = new Path2D();
        inv.rect(-1e5, -1e5, 2e5, 2e5);
        inv.addPath(mp);
        ctx.clip(inv, "evenodd");
      } else {
        ctx.clip(mp);
      }
    }
  }
}

function paintFills(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  fillRule: CanvasFillRule,
  pctx: PaintContext
): void {
  const baseAlpha = ctx.globalAlpha;
  for (let i = 0; i < node.fills.length; i++) {
    const fill = node.fills[i];
    if (!fill || fill.enabled === false) continue;
    const op = typeof fill.opacity === "number" ? fill.opacity : 1;
    if (op <= 0.001) continue;

    ctx.save();
    ctx.globalAlpha = baseAlpha * op;
    const bm = mapBlendMode(fill.blendMode);
    if (bm) ctx.globalCompositeOperation = bm;

    if (fill.type === "solid") {
      ctx.fillStyle = fill.color;
      ctx.fill(path, fillRule);
    } else if (fill.type === "diamond-gradient") {
      paintDiamondGradient(ctx, fill, path, fillRule, node.width, node.height);
    } else if (
      fill.type === "radial-gradient" &&
      ((fill.rx !== undefined && fill.ry !== undefined && Math.abs(fill.rx * node.width - fill.ry * node.height) > 0.5) ||
        Boolean(fill.angle))
    ) {
      paintEllipticalRadialGradient(ctx, fill, path, fillRule, node.width, node.height);
    } else if (isGradientPaint(fill)) {
      const grad = createCanvasGradient(ctx, fill, node.width, node.height);
      if (grad) {
        ctx.fillStyle = grad;
        ctx.fill(path, fillRule);
      }
    } else if (fill.type === "image") {
      paintImageFill(ctx, node, path, fillRule, fill, pctx);
    } else if (fill.type === "pattern") {
      paintPatternFill(ctx, fill, path, fillRule);
    }
    ctx.restore();
  }
}

function paintEllipticalRadialGradient(
  ctx: Any2DContext,
  paint: Extract<Paint, { type: "radial-gradient" }>,
  path: Path2D,
  fillRule: CanvasFillRule,
  width: number,
  height: number
): void {
  const stops = getGradientStops(paint);
  if (stops.length === 0) return;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const cx = (paint.center?.x ?? 0.5) * w;
  const cy = (paint.center?.y ?? 0.5) * h;
  const rx = Math.max(1, (paint.rx ?? paint.radius ?? 0.5) * w);
  const ry = Math.max(1, (paint.ry ?? paint.radius ?? 0.5) * h);
  const angleRad = ((paint.angle ?? 0) * Math.PI) / 180;

  ctx.save();
  ctx.clip(path, fillRule);
  ctx.translate(cx, cy);
  if (angleRad) ctx.rotate(angleRad);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const st of stops) {
    grad.addColorStop(Math.max(0, Math.min(1, st.offset)), st.color);
  }
  const extent = Math.max(w / rx, h / ry) * 2 + 2;
  ctx.fillStyle = grad;
  ctx.fillRect(-extent, -extent, extent * 2, extent * 2);
  ctx.restore();
}

function makeOffscreen(w: number, h: number): { canvas: AnyCanvas; ctx: Any2DContext } | null {
  const cw = Math.max(1, Math.round(w));
  const ch = Math.max(1, Math.round(h));
  let canvas: AnyCanvas;
  if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(cw, ch);
  } else if (typeof document !== "undefined") {
    const el = document.createElement("canvas");
    el.width = cw;
    el.height = ch;
    canvas = el;
  } else {
    return null;
  }
  const ctx = canvas.getContext("2d") as Any2DContext | null;
  return ctx ? { canvas, ctx } : null;
}

function resolveDiamondCanvas(stops: Array<{ offset: number; color: string }>): AnyCanvas | null {
  const key = stops.map((s) => `${s.offset.toFixed(3)}:${s.color}`).join("|");
  const hit = diamondCache.get(key);
  if (hit) return hit;

  const ramp = makeOffscreen(256, 1);
  const out = makeOffscreen(64, 64);
  if (!ramp || !out) return null;

  const lg = ramp.ctx.createLinearGradient(0, 0, 255, 0);
  for (const st of stops) lg.addColorStop(Math.max(0, Math.min(1, st.offset)), st.color);
  ramp.ctx.fillStyle = lg;
  ramp.ctx.fillRect(0, 0, 256, 1);
  const lut = ramp.ctx.getImageData(0, 0, 256, 1).data;

  const img = out.ctx.createImageData(64, 64);
  const data = img.data;
  for (let y = 0; y < 64; y++) {
    const dy = Math.abs((y + 0.5) / 32 - 1);
    for (let x = 0; x < 64; x++) {
      const dx = Math.abs((x + 0.5) / 32 - 1);
      const t = Math.min(1, dx + dy);
      const idx = Math.round(t * 255) * 4;
      const p = (y * 64 + x) * 4;
      data[p] = lut[idx];
      data[p + 1] = lut[idx + 1];
      data[p + 2] = lut[idx + 2];
      data[p + 3] = lut[idx + 3];
    }
  }
  out.ctx.putImageData(img, 0, 0);

  if (diamondCache.size >= 128) {
    const oldest = diamondCache.keys().next().value;
    if (oldest !== undefined) diamondCache.delete(oldest);
  }
  diamondCache.set(key, out.canvas);
  return out.canvas;
}

function paintDiamondGradient(
  ctx: Any2DContext,
  paint: Extract<Paint, { type: "diamond-gradient" }>,
  path: Path2D,
  fillRule: CanvasFillRule,
  width: number,
  height: number
): void {
  const stops = getGradientStops(paint);
  if (stops.length === 0) return;
  const img = resolveDiamondCanvas(stops);
  if (!img) {
    ctx.fillStyle = stops[0].color;
    ctx.fill(path, fillRule);
    return;
  }
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const cx = (paint.center?.x ?? 0.5) * w;
  const cy = (paint.center?.y ?? 0.5) * h;
  const rx = Math.max(1, (paint.rx ?? paint.radius ?? 0.5) * w);
  const ry = Math.max(1, (paint.ry ?? paint.radius ?? 0.5) * h);
  const angleRad = ((paint.angle ?? 0) * Math.PI) / 180;

  ctx.save();
  ctx.clip(path, fillRule);
  ctx.fillStyle = stops[stops.length - 1].color;
  ctx.fillRect(-w, -h, w * 3, h * 3);
  ctx.translate(cx, cy);
  if (angleRad) ctx.rotate(angleRad);
  ctx.drawImage(img as CanvasImageSource, -rx, -ry, rx * 2, ry * 2);
  ctx.restore();
}

function resolvePatternTile(paint: PatternPaint): AnyCanvas | null {
  const scale = Math.max(0.1, paint.scale ?? 1);
  const tw = Math.max(2, Math.round((paint.tile?.width || 16) * scale + (paint.spacing?.x ?? 0)));
  const th = Math.max(2, Math.round((paint.tile?.height || 16) * scale + (paint.spacing?.y ?? 0)));
  const weight = Math.max(0.5, (paint.weight ?? 1.5) * scale);
  const fg = paint.foreground || "#000000";
  const bg = paint.background || "";
  const key = `${paint.motif}|${tw}|${th}|${weight.toFixed(2)}|${fg}|${bg}`;
  const hit = patternTileCache.get(key);
  if (hit) return hit;

  const tile = makeOffscreen(paint.motif === "checker" ? tw * 2 : tw, paint.motif === "checker" ? th * 2 : th);
  if (!tile) return null;
  const tctx = tile.ctx;
  const cw = tile.canvas.width;
  const ch = tile.canvas.height;

  if (bg) {
    tctx.fillStyle = bg;
    tctx.fillRect(0, 0, cw, ch);
  }
  tctx.fillStyle = fg;
  tctx.strokeStyle = fg;
  tctx.lineWidth = weight;

  if (paint.motif === "dots") {
    tctx.beginPath();
    tctx.arc(cw * 0.5, ch * 0.5, Math.max(0.75, Math.min(cw, ch) * 0.18 * (weight / Math.max(0.5, 1.5 * scale))), 0, Math.PI * 2);
    tctx.fill();
  } else if (paint.motif === "grid") {
    tctx.beginPath();
    tctx.moveTo(0, weight * 0.5);
    tctx.lineTo(cw, weight * 0.5);
    tctx.moveTo(weight * 0.5, 0);
    tctx.lineTo(weight * 0.5, ch);
    tctx.stroke();
  } else if (paint.motif === "diagonal-stripes") {
    tctx.beginPath();
    tctx.moveTo(-cw * 0.5, ch);
    tctx.lineTo(cw, -ch * 0.5);
    tctx.moveTo(0, ch);
    tctx.lineTo(cw, 0);
    tctx.moveTo(0, ch * 1.5);
    tctx.lineTo(cw * 1.5, 0);
    tctx.stroke();
  } else if (paint.motif === "crosshatch") {
    tctx.beginPath();
    tctx.moveTo(0, ch);
    tctx.lineTo(cw, 0);
    tctx.moveTo(0, 0);
    tctx.lineTo(cw, ch);
    tctx.stroke();
  } else if (paint.motif === "checker") {
    tctx.fillRect(0, 0, tw, th);
    tctx.fillRect(tw, th, tw, th);
  }

  if (patternTileCache.size >= 128) {
    const oldest = patternTileCache.keys().next().value;
    if (oldest !== undefined) patternTileCache.delete(oldest);
  }
  patternTileCache.set(key, tile.canvas);
  return tile.canvas;
}

function paintPatternFill(
  ctx: Any2DContext,
  paint: PatternPaint,
  path: Path2D,
  fillRule: CanvasFillRule
): void {
  const tile = resolvePatternTile(paint);
  if (!tile) {
    ctx.fillStyle = paint.background || paint.foreground || "#cccccc";
    ctx.fill(path, fillRule);
    return;
  }
  const pat = ctx.createPattern(tile as CanvasImageSource, "repeat");
  if (!pat) return;
  if (paint.angle && typeof DOMMatrix !== "undefined" && "setTransform" in pat) {
    pat.setTransform(new DOMMatrix().rotate(paint.angle));
  }
  ctx.fillStyle = pat;
  ctx.fill(path, fillRule);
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
  const edgePx = Math.max(node.width, node.height) * pctx.worldScale;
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

function applyStrokeStyleAttrs(ctx: Any2DContext, s: any): void {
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
  if (dash.strokeLinecap) ctx.lineCap = dash.strokeLinecap;
  if (dash.strokeLinejoin) ctx.lineJoin = dash.strokeLinejoin;
  if (dash.strokeMiterlimit !== undefined) ctx.miterLimit = dash.strokeMiterlimit;
}

function paintStrokes(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  _pctx: PaintContext
): void {
  const baseAlpha = ctx.globalAlpha;
  for (let i = 0; i < node.strokes.length; i++) {
    const s = node.strokes[i];
    if (!s || s.enabled === false) continue;
    const op = typeof s.opacity === "number" ? s.opacity : 1;
    if (op <= 0.001) continue;

    const style = resolveStrokeStyle(ctx, s, node.width, node.height);
    if (!style) continue;

    ctx.save();
    ctx.globalAlpha = baseAlpha * op;
    ctx.strokeStyle = style;
    applyStrokeStyleAttrs(ctx, s);

    const weights =
      node.type === "rect" || node.type === "frame" || node.type === "component"
        ? resolveStrokeWeights(s)
        : null;

    if (weights && !weights.isUniform) {
      paintNonUniformRectStroke(
        ctx,
        path,
        node.fillRule,
        node.width,
        node.height,
        (node.el as any).borderRadius,
        (node.el as any).borderRadiusY,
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
  style: string | CanvasGradient,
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

function paintLineOrArrow(ctx: Any2DContext, node: RenderNode, _worldScale: number): void {
  const dx = (node.el as any).dx ?? node.width;
  const dy = (node.el as any).dy ?? node.height;
  for (let i = 0; i < node.strokes.length; i++) {
    const s = node.strokes[i];
    if (!s || s.enabled === false) continue;
    const op = typeof s.opacity === "number" ? s.opacity : 1;
    if (op <= 0.001) continue;
    const style = resolveStrokeStyle(ctx, s, Math.max(1, Math.abs(dx)), Math.max(1, Math.abs(dy)));
    if (!style) continue;
    ctx.save();
    ctx.globalAlpha *= op;
    ctx.strokeStyle = style;
    ctx.lineWidth = Number(s.width) || 1;
    ctx.lineCap = s.cap || "round";
    applyStrokeStyleAttrs(ctx, s);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(dx, dy);
    ctx.stroke();

    if (node.type === "arrow") {
      ctx.setLineDash([]);
      const angle = Math.atan2(dy, dx);
      const headLen = Math.max(8, ctx.lineWidth * 4);
      ctx.beginPath();
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx - headLen * Math.cos(angle - Math.PI / 6), dy - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(dx, dy);
      ctx.lineTo(dx - headLen * Math.cos(angle + Math.PI / 6), dy - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    }
    ctx.restore();
  }
}

function paintVectorNetwork(ctx: Any2DContext, node: RenderNode, pctx: PaintContext): void {
  const compiled = compileVectorNetwork((node.el as PathElement).network!);
  for (const region of compiled.fillRegions) {
    const rp = resolvePath2D(region.d);
    if (!rp) continue;
    const fills = region.fills?.length ? region.fills : node.fills;
    if (fills.length > 0) {
      paintFills(ctx, { ...node, fills }, rp, "nonzero", pctx);
    }
  }
  if (compiled.outlineD && node.strokes.length > 0) {
    const sp = resolvePath2D(compiled.outlineD);
    if (sp) paintStrokes(ctx, node, sp, pctx);
  }
}

function resolveStrokeStyle(
  ctx: Any2DContext,
  stroke: any,
  width: number,
  height: number
): string | CanvasGradient | null {
  if (stroke.paint && isGradientPaint(stroke.paint)) {
    return createCanvasGradient(ctx, stroke.paint, width, height);
  }
  if (stroke.paint?.type === "solid") return stroke.paint.color;
  return stroke.color || "#000000";
}

export function createCanvasGradient(
  ctx: Any2DContext,
  paint: Paint,
  width: number,
  height: number
): CanvasGradient | null {
  const stops = getGradientStops(paint);
  if (stops.length === 0) return null;
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  let grad: CanvasGradient | null = null;
  if (paint.type === "linear-gradient") {
    const lin = paint as Extract<Paint, { type: "linear-gradient" }>;
    if (lin.start && lin.end) {
      grad = ctx.createLinearGradient(lin.start.x * w, lin.start.y * h, lin.end.x * w, lin.end.y * h);
    } else {
      const ep = linearLeverEndpoints(typeof lin.angle === "number" ? lin.angle : 0, w, h);
      grad = ctx.createLinearGradient(ep.start.x, ep.start.y, ep.end.x, ep.end.y);
    }
  } else if (paint.type === "radial-gradient") {
    const rad = paint as Extract<Paint, { type: "radial-gradient" }>;
    const cx = (rad.center?.x ?? 0.5) * w;
    const cy = (rad.center?.y ?? 0.5) * h;
    const r = Math.max(1, ((rad.rx ?? rad.radius ?? 0.5) * w + (rad.ry ?? rad.radius ?? 0.5) * h) * 0.5);
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  } else if (paint.type === "angular-gradient" && "createConicGradient" in ctx) {
    const ang = paint as Extract<Paint, { type: "angular-gradient" }>;
    const cx = (ang.center?.x ?? 0.5) * w;
    const cy = (ang.center?.y ?? 0.5) * h;
    const startRad = (((ang.angle ?? 0) - 90) * Math.PI) / 180;
    grad = (ctx as CanvasRenderingContext2D).createConicGradient(startRad, cx, cy);
  } else {
    grad = ctx.createLinearGradient(0, 0, w, h);
  }

  for (const st of stops) {
    grad.addColorStop(Math.max(0, Math.min(1, st.offset)), st.color);
  }
  return grad;
}

function paintMediaFallback(
  ctx: Any2DContext,
  node: RenderNode,
  path: Path2D,
  pctx: PaintContext
): void {
  const posterAssetId = (node.el as { posterAssetId?: string }).posterAssetId;
  if (posterAssetId) {
    const uri = pctx.scene.assetUriById.get(posterAssetId);
    if (uri) {
      const edgePx = Math.max(node.width, node.height) * pctx.worldScale;
      const bm = pctx.bitmaps.get(uri, edgePx);
      if (bm) {
        ctx.save();
        ctx.clip(path, node.fillRule);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = pctx.worldScale < 1 ? "medium" : "high";
        ctx.drawImage(bm.source, 0, 0, Math.max(1, node.width), Math.max(1, node.height));
        ctx.restore();
        return;
      }
    }
  }
  ctx.fillStyle = "#f4f4f5";
  ctx.fill(path, node.fillRule);
  ctx.strokeStyle = "#d4d4d8";
  ctx.lineWidth = 1;
  ctx.stroke(path);
}

function mapBlendMode(mode: string | undefined): GlobalCompositeOperation | null {
  if (!mode || mode === "normal" || mode === "pass-through") return null;
  if (mode === "plus-lighter") return "lighter";
  return mode as GlobalCompositeOperation;
}
