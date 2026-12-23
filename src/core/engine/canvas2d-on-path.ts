import type { DesignElement, DropShadowEffect, Paint, TextElement } from "../dsl/types";
import { resolveLetterSpacing } from "../compile";
import { resolveStack } from "../font-stack";
import { onPathGuide, onPathRunSpans, onPathRunText, type OnPathGuide } from "../geometry/on-path";
import { findElementById } from "../geometry/tree-ops";
import type { Any2DContext } from "./canvas2d-effects";

export interface SceneOnPathGuide extends OnPathGuide {
  targetX: number;
  targetY: number;
}

export interface OnPathSvgGuide {
  pathEl: SVGPathElement;
  totalLength: number;
  targetX: number;
  targetY: number;
}

interface TextShadowSpec {
  x: number;
  y: number;
  blur: number;
  color: string;
}

const MAX_SVG_PATH_CACHE = 256;
const svgPathCache = new Map<string, { el: SVGPathElement; totalLength: number }>();

function getSvgPath(d: string): { el: SVGPathElement; totalLength: number } | null {
  if (!d || typeof document === "undefined") return null;
  const hit = svgPathCache.get(d);
  if (hit) return hit;
  try {
    const el = document.createElementNS("http://www.w3.org/2000/svg", "path");
    el.setAttribute("d", d);
    const totalLength = el.getTotalLength();
    if (!Number.isFinite(totalLength) || totalLength <= 0) return null;
    if (svgPathCache.size >= MAX_SVG_PATH_CACHE) {
      const oldest = svgPathCache.keys().next().value;
      if (oldest !== undefined) svgPathCache.delete(oldest);
    }
    const entry = { el, totalLength };
    svgPathCache.set(d, entry);
    return entry;
  } catch {
    return null;
  }
}

export function resolveOnPathSvgGuide(
  elements: DesignElement[],
  el: TextElement
): OnPathSvgGuide | null {
  if (!el.onPath?.pathId) return null;
  const guide = onPathGuide(elements, el);
  if (!guide) return null;
  const target = findElementById(elements, el.onPath.pathId);
  if (!target) return null;
  const pathObj = getSvgPath(guide.d);
  if (!pathObj) return null;
  return {
    pathEl: pathObj.el,
    totalLength: pathObj.totalLength,
    targetX: target.x || 0,
    targetY: target.y || 0
  };
}

function applyTransformCase(text: string, transform: string | undefined): string {
  if (transform === "uppercase") return text.toUpperCase();
  if (transform === "lowercase") return text.toLowerCase();
  if (transform === "capitalize") {
    return text.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return text;
}

export function paintOnPathText(
  ctx: Any2DContext,
  el: TextElement,
  guide: SceneOnPathGuide,
  fillStyle: string | CanvasGradient | CanvasPattern,
  fillOpacity: number,
  strokeInfo: { style: string | CanvasGradient | CanvasPattern; width: number; opacity: number } | null,
  shadows: readonly TextShadowSpec[],
  worldScale: number
): void {
  const pathObj = getSvgPath(guide.d);
  if (!pathObj) return;
  const { el: pathEl, totalLength } = pathObj;

  const st = el.style;
  const baseFontSize = st?.fontSize || 24;
  const baseFontWeight = st?.fontWeight || 400;
  const baseFontStyle = st?.fontStyle === "italic" ? "italic " : "";
  const baseFontFamily = resolveStack(st?.fontFamily);
  const baseLetterSpacing = resolveLetterSpacing(baseFontSize, st?.letterSpacing);
  const transformCase = st?.textTransform;

  const runs = onPathRunSpans(el, guide);
  const glyphs: Array<{
    ch: string;
    font: string;
    fill: string | CanvasGradient | CanvasPattern;
    advance: number;
  }> = [];

  ctx.save();
  ctx.globalAlpha *= fillOpacity;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  if (runs && runs.length > 0) {
    for (const span of runs) {
      const s = span.style ?? {};
      const sz = s.fontSize ?? baseFontSize;
      const fw = s.fontWeight ?? baseFontWeight;
      const fs = s.fontStyle ? (s.fontStyle === "italic" ? "italic " : "") : baseFontStyle;
      const ff = s.fontFamily ? resolveStack(s.fontFamily) : baseFontFamily;
      const ls = s.letterSpacing !== undefined ? resolveLetterSpacing(sz, s.letterSpacing) : baseLetterSpacing;
      const font = `${fs}${fw} ${sz}px ${ff}`;
      const fill = s.color ?? fillStyle;
      ctx.font = font;
      const chars = Array.from(applyTransformCase(span.text, transformCase));
      for (const ch of chars) {
        const w = ctx.measureText(ch).width;
        glyphs.push({ ch, font, fill, advance: w + ls });
      }
    }
  } else {
    const font = `${baseFontStyle}${baseFontWeight} ${baseFontSize}px ${baseFontFamily}`;
    ctx.font = font;
    const rawText = applyTransformCase(onPathRunText(el, guide), transformCase);
    const chars = Array.from(rawText);
    for (const ch of chars) {
      const w = ctx.measureText(ch).width;
      glyphs.push({ ch, font, fill: fillStyle, advance: w + baseLetterSpacing });
    }
  }

  if (glyphs.length === 0) {
    ctx.restore();
    return;
  }

  let totalTextAdvance = 0;
  for (let i = 0; i < glyphs.length; i++) totalTextAdvance += glyphs[i].advance;

  const startOffsetPct = el.onPath?.startOffset ?? 0;
  let dist = (startOffsetPct / 100) * totalLength;
  if (startOffsetPct === 100) {
    dist = Math.max(0, totalLength - totalTextAdvance);
  }

  const dx = guide.targetX - (el.x || 0);
  const dy = guide.targetY - (el.y || 0);
  const eps = 0.5;

  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    const mid = dist + g.advance * 0.5;
    dist += g.advance;
    if (mid < 0 || mid > totalLength) continue;

    const pt = pathEl.getPointAtLength(mid);
    const p0 = pathEl.getPointAtLength(Math.max(0, mid - eps));
    const p1 = pathEl.getPointAtLength(Math.min(totalLength, mid + eps));
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);

    ctx.save();
    ctx.translate(dx + pt.x, dy + pt.y);
    ctx.rotate(angle);
    ctx.font = g.font;

    if (shadows.length > 0) {
      for (const sh of shadows) {
        ctx.save();
        ctx.shadowColor = sh.color;
        ctx.shadowBlur = Math.min(96, sh.blur * worldScale);
        ctx.shadowOffsetX = sh.x * worldScale;
        ctx.shadowOffsetY = sh.y * worldScale;
        ctx.fillStyle = g.fill;
        ctx.fillText(g.ch, -g.advance * 0.5, 0);
        ctx.restore();
      }
    }

    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = g.fill;
    ctx.fillText(g.ch, -g.advance * 0.5, 0);

    if (strokeInfo) {
      ctx.save();
      ctx.globalAlpha *= strokeInfo.opacity;
      ctx.strokeStyle = strokeInfo.style;
      ctx.lineWidth = strokeInfo.width;
      ctx.strokeText(g.ch, -g.advance * 0.5, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.restore();
}

export function measureOnPathTextBounds(
  el: TextElement,
  guide: SceneOnPathGuide
): { x: number; y: number; width: number; height: number } | null {
  const pathObj = getSvgPath(guide.d);
  if (!pathObj || typeof document === "undefined") return null;
  const { el: pathEl, totalLength } = pathObj;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const st = el.style;
  const baseFontSize = st?.fontSize || 24;
  const baseFontWeight = st?.fontWeight || 400;
  const baseFontStyle = st?.fontStyle === "italic" ? "italic " : "";
  const baseFontFamily = resolveStack(st?.fontFamily);
  const baseLetterSpacing = resolveLetterSpacing(baseFontSize, st?.letterSpacing);
  const transformCase = st?.textTransform;

  const runs = onPathRunSpans(el, guide);
  const glyphs: Array<{ advance: number; size: number }> = [];

  if (runs && runs.length > 0) {
    for (const span of runs) {
      const s = span.style ?? {};
      const sz = s.fontSize ?? baseFontSize;
      const fw = s.fontWeight ?? baseFontWeight;
      const fs = s.fontStyle ? (s.fontStyle === "italic" ? "italic " : "") : baseFontStyle;
      const ff = s.fontFamily ? resolveStack(s.fontFamily) : baseFontFamily;
      const ls = s.letterSpacing !== undefined ? resolveLetterSpacing(sz, s.letterSpacing) : baseLetterSpacing;
      ctx.font = `${fs}${fw} ${sz}px ${ff}`;
      for (const ch of Array.from(applyTransformCase(span.text, transformCase))) {
        glyphs.push({ advance: ctx.measureText(ch).width + ls, size: sz });
      }
    }
  } else {
    ctx.font = `${baseFontStyle}${baseFontWeight} ${baseFontSize}px ${baseFontFamily}`;
    for (const ch of Array.from(applyTransformCase(onPathRunText(el, guide), transformCase))) {
      glyphs.push({ advance: ctx.measureText(ch).width + baseLetterSpacing, size: baseFontSize });
    }
  }

  if (glyphs.length === 0) return null;
  let totalAdvance = 0;
  for (let i = 0; i < glyphs.length; i++) totalAdvance += glyphs[i].advance;

  const startOffsetPct = el.onPath?.startOffset ?? 0;
  let dist = (startOffsetPct / 100) * totalLength;
  if (startOffsetPct === 100) dist = Math.max(0, totalLength - totalAdvance);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const eps = 0.5;

  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    const mid = dist + g.advance * 0.5;
    dist += g.advance;
    if (mid < 0 || mid > totalLength) continue;
    const pt = pathEl.getPointAtLength(mid);
    const p0 = pathEl.getPointAtLength(Math.max(0, mid - eps));
    const p1 = pathEl.getPointAtLength(Math.min(totalLength, mid + eps));
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const hw = Math.max(1, g.advance * 0.5);
    const asc = g.size * 0.85;
    const desc = g.size * 0.22;
    const wx = guide.targetX + pt.x;
    const wy = guide.targetY + pt.y;
    const corners: [number, number][] = [
      [-hw, -asc],
      [hw, -asc],
      [hw, desc],
      [-hw, desc]
    ];
    for (const [cx, cy] of corners) {
      const px = wx + cx * cos - cy * sin;
      const py = wy + cx * sin + cy * cos;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    x: Math.round(minX * 10) / 10,
    y: Math.round(minY * 10) / 10,
    width: Math.max(1, Math.round((maxX - minX) * 10) / 10),
    height: Math.max(1, Math.round((maxY - minY) * 10) / 10)
  };
}

export function extractDropShadowSpecs(effects: readonly DropShadowEffect[]): TextShadowSpec[] {
  return effects.map((sh) => ({
    x: Number(sh.offset?.x) || 0,
    y: Number(sh.offset?.y) || 0,
    blur: Number(sh.blur) || 0,
    color: sh.color || "rgba(0,0,0,0.25)"
  }));
}

export type OnPathPaintRef = Paint;
