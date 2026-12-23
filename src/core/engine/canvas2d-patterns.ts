import type { Paint, PatternPaint } from "../dsl/types";
import { diamondQuadrants } from "../geometry/gradient-decomposition";
import { getGradientStops, linearLeverEndpoints } from "../geometry/gradient-utils";
import { patternSvgPaint } from "../geometry/pattern-tile";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";

const MAX_PATTERN_CACHE = 128;
const patternTileCache = new Map<string, AnyCanvas>();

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

export function clearPatternTileCache(): void {
  patternTileCache.clear();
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
    const r = Math.max(1, ((rad.rx ?? rad.radius ?? 0.75) * w + (rad.ry ?? rad.radius ?? 0.75) * h) * 0.5);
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

export function isEllipticalRadialGradient(paint: Paint, width: number, height: number): boolean {
  if (paint.type !== "radial-gradient") return false;
  const rx = paint.rx ?? paint.radius ?? 0.75;
  const ry = paint.ry ?? paint.radius ?? 0.75;
  return Math.abs(rx * Math.max(1, width) - ry * Math.max(1, height)) > 0.5 || Boolean(paint.angle);
}

export function paintEllipticalRadialGradient(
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
  const rx = Math.max(1, (paint.rx ?? paint.radius ?? 0.75) * w);
  const ry = Math.max(1, (paint.ry ?? paint.radius ?? 0.75) * h);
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

export function paintDiamondGradient(
  ctx: Any2DContext,
  paint: Extract<Paint, { type: "diamond-gradient" }>,
  path: Path2D,
  fillRule: CanvasFillRule,
  width: number,
  height: number
): void {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const { cx, cy, rotation, quadrants } = diamondQuadrants(paint, w, h, 0);
  if (quadrants.length === 0) return;

  ctx.save();
  ctx.clip(path, fillRule);
  if (rotation) {
    ctx.translate(cx, cy);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  for (let i = 0; i < quadrants.length; i++) {
    const q = quadrants[i];
    const lg = ctx.createLinearGradient(q.x1, q.y1, q.x2, q.y2);
    for (let j = 0; j < q.stops.length; j++) {
      const st = q.stops[j];
      lg.addColorStop(Math.max(0, Math.min(1, st.offset)), st.color);
    }
    ctx.fillStyle = lg;
    ctx.fillRect(q.rect.x, q.rect.y, q.rect.width, q.rect.height);
  }
  ctx.restore();
}

export function createPatternStyle(
  ctx: Any2DContext,
  paint: PatternPaint,
  width: number,
  height: number,
  worldScale = 1
): CanvasPattern | string | null {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const def = patternSvgPaint(paint, { width: w, height: h });

  if (def.kind === "stripes") {
    const { x1, y1, x2, y2, stops } = def.gradient;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const period = Math.hypot(dx, dy);
    if (period <= 0.1) return paint.background || paint.foreground || "#cccccc";
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    const tileScale = Math.max(1, Math.min(4, worldScale));
    const pw = Math.max(1, Math.ceil(period * tileScale));
    const key = `stripes|${pw}|${stops.map((s) => `${s.offset.toFixed(3)}:${s.color}`).join(",")}`;
    let tile = patternTileCache.get(key);
    if (!tile) {
      const off = makeOffscreen(pw, 1);
      if (!off) return paint.foreground || "#cccccc";
      const lg = off.ctx.createLinearGradient(0, 0, pw, 0);
      for (const s of stops) lg.addColorStop(Math.max(0, Math.min(1, s.offset)), s.color);
      off.ctx.fillStyle = lg;
      off.ctx.fillRect(0, 0, pw, 1);
      if (patternTileCache.size >= MAX_PATTERN_CACHE) {
        const oldest = patternTileCache.keys().next().value;
        if (oldest !== undefined) patternTileCache.delete(oldest);
      }
      patternTileCache.set(key, off.canvas);
      tile = off.canvas;
    }
    const pat = ctx.createPattern(tile as CanvasImageSource, "repeat");
    if (!pat) return null;
    if (typeof DOMMatrix !== "undefined" && "setTransform" in pat) {
      pat.setTransform(
        new DOMMatrix().translate(x1, y1).rotate(angleDeg).scale(1 / tileScale, 1)
      );
    }
    return pat;
  }

  const tileScale = Math.max(1, Math.min(4, worldScale));
  const tw = Math.max(1, Math.round(def.width * tileScale));
  const th = Math.max(1, Math.round(def.height * tileScale));
  const shapeKey = def.shapes
    .map((s) =>
      s.kind === "circle"
        ? `c:${s.cx.toFixed(1)},${s.cy.toFixed(1)},${s.r.toFixed(1)},${s.fill}`
        : `r:${s.x.toFixed(1)},${s.y.toFixed(1)},${s.width.toFixed(1)},${s.height.toFixed(1)},${s.rotate ?? 0},${s.fill}`
    )
    .join(";");
  const key = `tile|${tw}|${th}|${def.background ?? ""}|${shapeKey}`;
  let tile = patternTileCache.get(key);
  if (!tile) {
    const off = makeOffscreen(tw, th);
    if (!off) return paint.background || paint.foreground || "#cccccc";
    const tctx = off.ctx;
    tctx.scale(tileScale, tileScale);
    if (def.background) {
      tctx.fillStyle = def.background;
      tctx.fillRect(0, 0, def.width, def.height);
    }
    for (const s of def.shapes) {
      tctx.fillStyle = s.fill;
      if (s.kind === "circle") {
        tctx.beginPath();
        tctx.arc(s.cx, s.cy, Math.max(0.1, s.r), 0, Math.PI * 2);
        tctx.fill();
      } else if (s.rotate !== undefined && s.rotate !== 0) {
        tctx.save();
        tctx.rotate((s.rotate * Math.PI) / 180);
        tctx.fillRect(s.x, s.y, s.width, s.height);
        tctx.restore();
      } else {
        tctx.fillRect(s.x, s.y, s.width, s.height);
      }
    }
    if (patternTileCache.size >= MAX_PATTERN_CACHE) {
      const oldest = patternTileCache.keys().next().value;
      if (oldest !== undefined) patternTileCache.delete(oldest);
    }
    patternTileCache.set(key, off.canvas);
    tile = off.canvas;
  }

  const pat = ctx.createPattern(tile as CanvasImageSource, "repeat");
  if (!pat) return null;
  if (typeof DOMMatrix !== "undefined" && "setTransform" in pat) {
    pat.setTransform(new DOMMatrix().translate(def.x, def.y).scale(1 / tileScale));
  }
  return pat;
}

export function paintPatternFill(
  ctx: Any2DContext,
  paint: PatternPaint,
  path: Path2D,
  fillRule: CanvasFillRule,
  width: number,
  height: number,
  worldScale = 1
): void {
  const style = createPatternStyle(ctx, paint, width, height, worldScale);
  if (!style) return;
  ctx.fillStyle = style;
  ctx.fill(path, fillRule);
}
