import type { Paint, TextDecorationLine, TextElement } from "../dsl/types";
import { effectiveDecoration } from "../dsl/text-decoration";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "../compile";
import { isGradientPaint } from "../geometry/gradient-utils";
import { baselineOffsetOf } from "../geometry/text-measure";
import { resolveStack } from "../font-stack";
import { layoutTextRun, type HAlign, type TextLayout, type VAlign } from "../text-layout";
import type { Any2DContext } from "./canvas2d-effects";

const PUA_ONLY_RE = /^[\uE000-\uF8FF\u{F0000}-\u{10FFFF}\s]+$/u;
const textLayoutCache = new WeakMap<TextElement, TextLayout>();

type GradientBuilder = (ctx: Any2DContext, paint: Paint, width: number, height: number) => CanvasGradient | null;

function resolveTextFill(
  ctx: Any2DContext,
  el: TextElement,
  fills: readonly Paint[],
  buildGradient?: GradientBuilder
): { fillStyle: string | CanvasGradient; fallbackColor: string; opacity: number } {
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    if (!f || f.enabled === false) continue;
    const op = typeof f.opacity === "number" ? f.opacity : 1;
    if (f.type === "solid") {
      return { fillStyle: f.color, fallbackColor: f.color, opacity: op };
    }
    if (isGradientPaint(f)) {
      const grad = buildGradient?.(ctx, f, Math.max(1, el.width), Math.max(1, el.height));
      const fallback = ("from" in f && typeof f.from === "string" ? f.from : el.style?.color) || "#000000";
      return { fillStyle: grad ?? fallback, fallbackColor: fallback, opacity: op };
    }
  }
  const color = el.style?.color || "#000000";
  return { fillStyle: color, fallbackColor: color, opacity: 1 };
}

function getLayout(el: TextElement): TextLayout {
  const cached = textLayoutCache.get(el);
  if (cached) return cached;

  const st = el.style;
  const fontSize = st?.fontSize || 24;
  let maxFontSize = fontSize;
  if (el.spans?.length) {
    for (const s of el.spans) {
      if (s.style?.fontSize && s.style.fontSize > maxFontSize) maxFontSize = s.style.fontSize;
    }
  }
  const lineHeight = resolveDynamicLineHeight(maxFontSize, st?.lineHeight);
  const letterSpacing = resolveLetterSpacing(fontSize, st?.letterSpacing);
  const noSoftWrap = el.noSoftWrap === true || el.sizing?.width === "max-content";

  const layout = layoutTextRun({
    content: el.content || "",
    x: 0,
    y: 0,
    width: Math.max(1, el.width),
    height: Math.max(1, el.height),
    fontSize,
    fontFamily: resolveStack(st?.fontFamily),
    fontWeight: st?.fontWeight || 400,
    fontStyle: st?.fontStyle,
    lineHeight,
    letterSpacing,
    align: (st?.align || "left") as HAlign,
    verticalAlign: (st?.verticalAlign || "top") as VAlign,
    textTransform: st?.textTransform,
    maxLines: st?.maxLines,
    textOverflow: st?.textOverflow,
    spanMetrics: el.spans?.map((s) => ({
      text: s.text,
      style: s.style
        ? {
            fontFamily: s.style.fontFamily ? resolveStack(s.style.fontFamily) : undefined,
            fontSize: s.style.fontSize,
            fontWeight: typeof s.style.fontWeight === "string" ? parseInt(s.style.fontWeight, 10) || 400 : s.style.fontWeight,
            fontStyle: s.style.fontStyle === "italic" ? "italic" : undefined,
            letterSpacing:
              s.style.letterSpacing !== undefined
                ? resolveLetterSpacing(s.style.fontSize ?? fontSize, s.style.letterSpacing)
                : undefined
          }
        : undefined
    })),
    noSoftWrap
  });

  textLayoutCache.set(el, layout);
  return layout;
}

export function paintTextNode(
  ctx: Any2DContext,
  el: TextElement,
  fills: readonly Paint[],
  strokes: readonly any[],
  worldScale: number,
  resolvePath2D: (d: string) => Path2D | null,
  buildGradient?: GradientBuilder
): void {
  const fontSize = el.style?.fontSize || 24;
  const screenFontPx = fontSize * worldScale;

  if (screenFontPx < 1.2) return;

  const { fillStyle, fallbackColor, opacity } = resolveTextFill(ctx, el, fills, buildGradient);

  if (screenFontPx < 3.5) {
    const lineHeight = resolveDynamicLineHeight(fontSize, el.style?.lineHeight);
    const barH = Math.max(1, Math.min(el.height, lineHeight * 0.65));
    const vAlign = el.style?.verticalAlign;
    const barY =
      vAlign === "middle"
        ? (el.height - barH) * 0.5
        : vAlign === "bottom"
          ? el.height - barH
          : (lineHeight - barH) * 0.5;
    ctx.save();
    ctx.globalAlpha *= Math.min(1, opacity * 0.45);
    ctx.fillStyle = fillStyle;
    ctx.fillRect(0, barY, Math.max(1, el.width), barH);
    ctx.restore();
    return;
  }

  if (el.outline?.d && (!el.content || !el.content.trim() || PUA_ONLY_RE.test(el.content))) {
    const path = resolvePath2D(el.outline.d);
    if (path) {
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.fillStyle = fillStyle;
      ctx.fill(path, el.outline.fillRule === "evenodd" ? "evenodd" : "nonzero");
      ctx.restore();
      return;
    }
  }

  if (!el.content) return;

  const layout = getLayout(el);
  const st = el.style;
  const fontStyle = st?.fontStyle === "italic" ? "italic " : "";
  const fontWeight = st?.fontWeight || 400;
  const fontFamily = resolveStack(st?.fontFamily);
  const letterSpacing = resolveLetterSpacing(fontSize, st?.letterSpacing);
  const primaryStroke = strokes.length > 0 ? strokes[strokes.length - 1] : null;

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = fillStyle;
  ctx.font = `${fontStyle}${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign =
    layout.textAnchor === "middle" ? "center" : layout.textAnchor === "end" ? "right" : "left";

  if ("letterSpacing" in ctx && letterSpacing !== 0) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacing}px`;
  }

  const dropShadows = (el.effects ?? []).filter((ef) => ef && ef.enabled !== false && ef.type === "drop-shadow");
  if (dropShadows.length > 0) {
    const sh = dropShadows[0] as any;
    ctx.shadowColor = sh.color || "rgba(0,0,0,0.25)";
    ctx.shadowBlur = (Number(sh.blur) || 0) * worldScale;
    ctx.shadowOffsetX = (Number(sh.offset?.x) || 0) * worldScale;
    ctx.shadowOffsetY = (Number(sh.offset?.y) || 0) * worldScale;
  }

  const hasSpans = Boolean(el.spans && el.spans.length > 0);
  for (let i = 0; i < layout.lines.length; i++) {
    const lineText = layout.lines[i];
    if (!lineText) continue;
    const lineTopY = layout.startY + i * layout.lineHeight;
    if (!hasSpans) {
      const y = lineTopY + layout.baselineOffset;
      ctx.fillText(lineText, layout.startX, y);
      if (primaryStroke && primaryStroke.width > 0) {
        ctx.strokeStyle = primaryStroke.color || fallbackColor;
        ctx.lineWidth = primaryStroke.width;
        ctx.strokeText(lineText, layout.startX, y);
      }
      if (st?.textDecoration?.includes("underline")) {
        paintLineDecoration(ctx, lineText, layout.startX, y, fontSize, layout.textAnchor, "underline", fillStyle);
      }
      if (st?.textDecoration?.includes("line-through")) {
        paintLineDecoration(ctx, lineText, layout.startX, y, fontSize, layout.textAnchor, "line-through", fillStyle);
      }
    } else {
      paintRichLine(
        ctx,
        el,
        lineText,
        layout.lineRanges[i],
        layout.startX,
        lineTopY,
        layout.lineHeight,
        layout.baselineOffset,
        layout.textAnchor,
        fontSize,
        fontFamily,
        fontWeight,
        fontStyle,
        fillStyle,
        fallbackColor,
        letterSpacing,
        st?.textDecoration,
        primaryStroke
      );
    }
  }
  ctx.restore();
}

function paintRichLine(
  ctx: Any2DContext,
  el: TextElement,
  lineText: string,
  range: { start: number; end: number },
  startX: number,
  lineTopY: number,
  lineHeight: number,
  baseBaselineOffset: number,
  anchor: "start" | "middle" | "end",
  baseSize: number,
  baseFamily: string,
  baseWeight: string | number,
  baseStyle: string,
  baseFill: string | CanvasGradient,
  baseFallbackColor: string,
  baseLetterSpacing: number,
  baseDecoration: TextDecorationLine[] | undefined,
  primaryStroke: any
): void {
  const spans = el.spans ?? [];
  const segs: Array<{
    text: string;
    font: string;
    size: number;
    fill: string | CanvasGradient;
    letterSpacing: number;
    decoration: TextDecorationLine[] | undefined;
    width: number;
  }> = [];
  let cursor = 0;
  let totalW = 0;
  let lineBaselineOffset = baseBaselineOffset;

  for (const sp of spans) {
    const spStart = cursor;
    const spEnd = cursor + sp.text.length;
    cursor = spEnd;
    const ovStart = Math.max(range.start, spStart);
    const ovEnd = Math.min(range.end, spEnd);
    if (ovEnd <= ovStart) continue;
    const slice = lineText.slice(ovStart - range.start, ovEnd - range.start);
    if (!slice) continue;
    const ss = sp.style;
    const sz = ss?.fontSize ?? baseSize;
    const fw = ss?.fontWeight ?? baseWeight;
    const ff = ss?.fontFamily ? resolveStack(ss.fontFamily) : baseFamily;
    const fs = ss?.fontStyle ? (ss.fontStyle === "italic" ? "italic " : "") : baseStyle;
    const ls = ss?.letterSpacing !== undefined ? resolveLetterSpacing(sz, ss.letterSpacing) : baseLetterSpacing;
    if (sz !== baseSize || ff !== baseFamily || fw !== baseWeight || fs !== baseStyle) {
      const segBaseline = baselineOffsetOf({
        fontFamily: ff,
        fontSize: sz,
        fontWeight: typeof fw === "string" ? parseInt(fw, 10) || 400 : fw,
        fontStyle: fs.trim() || undefined,
        lineHeight
      });
      if (segBaseline > lineBaselineOffset) lineBaselineOffset = segBaseline;
    }
    const font = `${fs}${fw} ${sz}px ${ff}`;
    ctx.font = font;
    if ("letterSpacing" in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${ls}px`;
    }
    const w = ctx.measureText(slice).width;
    totalW += w;
    segs.push({
      text: slice,
      font,
      size: sz,
      fill: ss?.color ?? baseFill,
      letterSpacing: ls,
      decoration: effectiveDecoration(ss?.textDecoration, baseDecoration),
      width: w
    });
  }

  const y = lineTopY + lineBaselineOffset;
  let x = anchor === "middle" ? startX - totalW * 0.5 : anchor === "end" ? startX - totalW : startX;
  ctx.textAlign = "left";
  for (const seg of segs) {
    ctx.font = seg.font;
    if ("letterSpacing" in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${seg.letterSpacing}px`;
    }
    ctx.fillStyle = seg.fill;
    ctx.fillText(seg.text, x, y);
    if (primaryStroke && primaryStroke.width > 0) {
      ctx.strokeStyle = primaryStroke.color || baseFallbackColor;
      ctx.lineWidth = primaryStroke.width;
      ctx.strokeText(seg.text, x, y);
    }
    if (seg.decoration?.includes("underline")) {
      paintSpanDecoration(ctx, x, y, seg.width, seg.size, "underline", seg.fill);
    }
    if (seg.decoration?.includes("line-through")) {
      paintSpanDecoration(ctx, x, y, seg.width, seg.size, "line-through", seg.fill);
    }
    x += seg.width;
  }
}

function paintSpanDecoration(
  ctx: Any2DContext,
  x0: number,
  baselineY: number,
  width: number,
  fontSize: number,
  decoration: "underline" | "line-through",
  fill: string | CanvasGradient
): void {
  const y = decoration === "underline" ? baselineY + Math.max(1, fontSize * 0.1) : baselineY - fontSize * 0.3;
  ctx.fillStyle = fill;
  ctx.fillRect(x0, y, width, Math.max(1, fontSize * 0.06));
}

function paintLineDecoration(
  ctx: Any2DContext,
  text: string,
  startX: number,
  baselineY: number,
  fontSize: number,
  anchor: "start" | "middle" | "end",
  decoration: "underline" | "line-through",
  fill: string | CanvasGradient
): void {
  const w = ctx.measureText(text).width;
  const x0 = anchor === "middle" ? startX - w * 0.5 : anchor === "end" ? startX - w : startX;
  paintSpanDecoration(ctx, x0, baselineY, w, fontSize, decoration, fill);
}
