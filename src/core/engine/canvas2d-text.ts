import type { DropShadowEffect, InnerShadowEffect, Paint, ShaderDef, TextDecorationLine, TextElement } from "../dsl/types";
import { shaderFallbackColor } from "../shader/fallback";
import { createShaderPatternStyle } from "./canvas2d-shader";
import { effectiveDecoration } from "../dsl/text-decoration";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "../compile";
import { isGradientPaint } from "../geometry/gradient-utils";
import { resolveSolidPaintBlend } from "../geometry/paint-blend";
import { baselineOffsetOf } from "../geometry/text-measure";
import { resolveStack } from "../font-stack";
import { layoutTextRun, type HAlign, type TextLayout, type VAlign } from "../text-layout";
import type { Any2DContext } from "./canvas2d-effects";
import { paintOnPathText, type SceneOnPathGuide } from "./canvas2d-on-path";
import { createPatternStyle } from "./canvas2d-patterns";

const PUA_ONLY_RE = /^[\uE000-\uF8FF\u{F0000}-\u{10FFFF}\s]+$/u;
let fontEpoch = 0;
const textLayoutCache = new WeakMap<TextElement, { epoch: number; layout: TextLayout }>();

export function invalidateTextLayoutCache(): void {
  fontEpoch += 1;
}

type GradientBuilder = (ctx: Any2DContext, paint: Paint, width: number, height: number) => CanvasGradient | null;

interface TextShadowSpec {
  x: number;
  y: number;
  blur: number;
  color: string;
}

interface TextEffectHints {
  dropShadows?: readonly DropShadowEffect[];
  innerShadows?: readonly InnerShadowEffect[];
}

function parseCssTextShadow(raw: string | undefined): TextShadowSpec[] {
  if (!raw || raw === "none") return [];
  const out: TextShadowSpec[] = [];
  const parts = raw.split(/,(?![^(]*\))/);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const nums = trimmed.match(/-?\d+(?:\.\d+)?(?=px)/g);
    const colorMatch = trimmed.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}|[a-zA-Z]+$/);
    if (nums && nums.length >= 2) {
      out.push({
        x: parseFloat(nums[0]) || 0,
        y: parseFloat(nums[1]) || 0,
        blur: nums[2] ? parseFloat(nums[2]) || 0 : 0,
        color: colorMatch ? colorMatch[0] : "rgba(0,0,0,0.25)"
      });
    }
  }
  return out;
}

function collectTextShadows(el: TextElement, hints?: TextEffectHints): TextShadowSpec[] {
  const dropEffects =
    hints?.dropShadows ??
    (el.effects ?? []).filter((ef): ef is DropShadowEffect => ef && ef.enabled !== false && ef.type === "drop-shadow");
  if (dropEffects.length > 0) {
    return dropEffects.map((sh) => ({
      x: Number(sh.offset?.x) || 0,
      y: Number(sh.offset?.y) || 0,
      blur: Number(sh.blur) || 0,
      color: sh.color || "rgba(0,0,0,0.25)"
    }));
  }
  return parseCssTextShadow(el.style?.textShadow);
}

function resolveTextFill(
  ctx: Any2DContext,
  el: TextElement,
  fills: readonly Paint[],
  worldScale: number,
  buildGradient?: GradientBuilder,
  docShaders?: readonly ShaderDef[],
  liveShaderTime?: number | null,
  shaderResolutionScale?: number
): { fillStyle: string | CanvasGradient | CanvasPattern; fallbackColor: string; opacity: number } {
  for (let i = fills.length - 1; i >= 0; i--) {
    const f = fills[i];
    if (!f || f.enabled === false) continue;
    const resolved = resolveSolidPaintBlend(f, fills, false, false);
    if (f.type === "solid") {
      const c = resolved.fillVal ?? f.color;
      return { fillStyle: c, fallbackColor: c, opacity: resolved.opacity };
    }
    if (isGradientPaint(f)) {
      const grad = buildGradient?.(ctx, f, Math.max(1, el.width), Math.max(1, el.height));
      const fallback = ("from" in f && typeof f.from === "string" ? f.from : el.style?.color) || "#000000";
      return { fillStyle: grad ?? fallback, fallbackColor: fallback, opacity: resolved.opacity };
    }
    if (f.type === "pattern") {
      const pat = createPatternStyle(ctx, f, Math.max(1, el.width), Math.max(1, el.height), worldScale);
      const fallback = f.foreground || el.style?.color || "#000000";
      return { fillStyle: pat ?? fallback, fallbackColor: fallback, opacity: resolved.opacity };
    }
    if (f.type === "shader") {
      const pat = createShaderPatternStyle(
        ctx as CanvasRenderingContext2D,
        f,
        Math.max(1, el.width),
        Math.max(1, el.height),
        docShaders,
        liveShaderTime,
        worldScale,
        shaderResolutionScale
      );
      const fallback = shaderFallbackColor(f, docShaders);
      return { fillStyle: pat, fallbackColor: fallback, opacity: resolved.opacity };
    }
  }
  const color = el.style?.color || "#000000";
  return { fillStyle: color, fallbackColor: color, opacity: 1 };
}

function resolveTextStrokeStyle(
  ctx: Any2DContext,
  el: TextElement,
  stroke: any,
  fallbackColor: string,
  worldScale: number,
  buildGradient?: GradientBuilder,
  docShaders?: readonly ShaderDef[],
  liveShaderTime?: number | null,
  shaderResolutionScale?: number
): { style: string | CanvasGradient | CanvasPattern; width: number; opacity: number } | null {
  if (!stroke || stroke.enabled === false || !(stroke.width > 0)) return null;
  const op = typeof stroke.opacity === "number" ? stroke.opacity : 1;
  if (stroke.paint && isGradientPaint(stroke.paint)) {
    const grad = buildGradient?.(ctx, stroke.paint, Math.max(1, el.width), Math.max(1, el.height));
    return { style: grad ?? stroke.color ?? fallbackColor, width: stroke.width, opacity: op };
  }
  if (stroke.paint?.type === "pattern") {
    const pat = createPatternStyle(ctx, stroke.paint, Math.max(1, el.width), Math.max(1, el.height), worldScale);
    return { style: pat ?? stroke.color ?? fallbackColor, width: stroke.width, opacity: op };
  }
  if (stroke.paint?.type === "shader") {
    const pat = createShaderPatternStyle(
      ctx as CanvasRenderingContext2D,
      stroke.paint,
      Math.max(1, el.width),
      Math.max(1, el.height),
      docShaders,
      liveShaderTime,
      worldScale,
      shaderResolutionScale
    );
    return { style: pat, width: stroke.width, opacity: op };
  }
  const color = (stroke.paint?.type === "solid" ? stroke.paint.color : stroke.color) || fallbackColor;
  return { style: color, width: stroke.width, opacity: op };
}

function getLayout(el: TextElement): TextLayout {
  const cached = textLayoutCache.get(el);
  if (cached && cached.epoch === fontEpoch) return cached.layout;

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

  textLayoutCache.set(el, { epoch: fontEpoch, layout });
  return layout;
}

function fillTextJustified(
  ctx: Any2DContext,
  text: string,
  x: number,
  y: number,
  targetWidth: number,
  strokeInfo: { style: string | CanvasGradient | CanvasPattern; width: number; opacity: number } | null
): void {
  const words = text.split(" ");
  if (words.length <= 1) {
    ctx.fillText(text, x, y);
    if (strokeInfo) {
      ctx.save();
      ctx.shadowColor = "transparent";
      ctx.globalAlpha *= strokeInfo.opacity;
      ctx.strokeStyle = strokeInfo.style;
      ctx.lineWidth = strokeInfo.width;
      ctx.strokeText(text, x, y);
      ctx.restore();
    }
    return;
  }
  const wordWidths = words.map((w) => ctx.measureText(w).width);
  const wordsTotal = wordWidths.reduce((a, b) => a + b, 0);
  const gap = Math.max(ctx.measureText(" ").width * 0.5, (targetWidth - wordsTotal) / (words.length - 1));
  let cursor = x;
  const savedAlign = ctx.textAlign;
  ctx.textAlign = "left";
  for (let i = 0; i < words.length; i++) {
    ctx.fillText(words[i], cursor, y);
    if (strokeInfo) {
      ctx.save();
      ctx.shadowColor = "transparent";
      ctx.globalAlpha *= strokeInfo.opacity;
      ctx.strokeStyle = strokeInfo.style;
      ctx.lineWidth = strokeInfo.width;
      ctx.strokeText(words[i], cursor, y);
      ctx.restore();
    }
    cursor += wordWidths[i] + gap;
  }
  ctx.textAlign = savedAlign;
}

function clearShadow(ctx: Any2DContext): void {
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

export function paintTextNode(
  ctx: Any2DContext,
  el: TextElement,
  fills: readonly Paint[],
  strokes: readonly any[],
  worldScale: number,
  resolvePath2D: (d: string) => Path2D | null,
  buildGradient?: GradientBuilder,
  effectHints?: TextEffectHints,
  onPathGuide?: SceneOnPathGuide,
  docShaders?: readonly ShaderDef[],
  liveShaderTime?: number | null,
  shaderResolutionScale?: number
): void {
  const fontSize = el.style?.fontSize || 24;
  const screenFontPx = fontSize * worldScale;
  if (screenFontPx < 1.2) return;

  const { fillStyle, fallbackColor, opacity } = resolveTextFill(
    ctx,
    el,
    fills,
    worldScale,
    buildGradient,
    docShaders,
    liveShaderTime,
    shaderResolutionScale
  );
  const strokeInfo = strokes.length > 0
    ? resolveTextStrokeStyle(
        ctx,
        el,
        strokes[strokes.length - 1],
        fallbackColor,
        worldScale,
        buildGradient,
        docShaders,
        liveShaderTime,
        shaderResolutionScale
      )
    : null;
  const shadows = collectTextShadows(el, effectHints);

  if (onPathGuide && el.onPath?.pathId) {
    paintOnPathText(ctx, el, onPathGuide, fillStyle, opacity, strokeInfo, shadows, worldScale);
    return;
  }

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
      const rule = el.outline.fillRule === "evenodd" ? "evenodd" : "nonzero";
      ctx.save();
      if (shadows.length > 0) {
        for (const sh of shadows) {
          ctx.save();
          ctx.shadowColor = sh.color;
          ctx.shadowBlur = Math.min(96, sh.blur * worldScale);
          ctx.shadowOffsetX = sh.x * worldScale;
          ctx.shadowOffsetY = sh.y * worldScale;
          ctx.fillStyle = fillStyle;
          ctx.fill(path, rule);
          ctx.restore();
        }
      }
      ctx.globalAlpha *= opacity;
      ctx.fillStyle = fillStyle;
      ctx.fill(path, rule);
      if (strokeInfo) {
        clearShadow(ctx);
        ctx.globalAlpha *= strokeInfo.opacity;
        ctx.strokeStyle = strokeInfo.style;
        ctx.lineWidth = strokeInfo.width;
        ctx.stroke(path);
      }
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

  ctx.save();
  if (st?.maxLines === 1 && st?.textOverflow !== "ellipsis" && el.width > 0) {
    ctx.beginPath();
    ctx.rect(0, 0, el.width, Math.max(1, el.height + fontSize));
    ctx.clip();
  }
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = fillStyle;
  ctx.font = `${fontStyle}${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign =
    layout.textAnchor === "middle" ? "center" : layout.textAnchor === "end" ? "right" : "left";

  if ("letterSpacing" in ctx && letterSpacing !== 0) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacing}px`;
  }

  const hasSpans = Boolean(el.spans && el.spans.length > 0);
  const isJustify = st?.align === "justify";

  for (let i = 0; i < layout.lines.length; i++) {
    const lineText = layout.lines[i];
    if (!lineText) continue;
    const lineTopY = layout.startY + i * layout.lineHeight;
    const shouldJustify = isJustify && layout.lines.length > 1 && i < layout.lines.length - 1 && el.width > 0;

    if (!hasSpans) {
      const y = lineTopY + layout.baselineOffset;
      if (shadows.length > 0) {
        for (const sh of shadows) {
          ctx.save();
          ctx.shadowColor = sh.color;
          ctx.shadowBlur = Math.min(96, sh.blur * worldScale);
          ctx.shadowOffsetX = sh.x * worldScale;
          ctx.shadowOffsetY = sh.y * worldScale;
          if (shouldJustify) {
            fillTextJustified(ctx, lineText, layout.startX, y, el.width, null);
          } else {
            ctx.fillText(lineText, layout.startX, y);
          }
          ctx.restore();
        }
      }
      clearShadow(ctx);
      if (shouldJustify) {
        fillTextJustified(ctx, lineText, layout.startX, y, el.width, strokeInfo);
      } else {
        ctx.fillText(lineText, layout.startX, y);
        if (strokeInfo) {
          ctx.save();
          ctx.globalAlpha *= strokeInfo.opacity;
          ctx.strokeStyle = strokeInfo.style;
          ctx.lineWidth = strokeInfo.width;
          ctx.strokeText(lineText, layout.startX, y);
          ctx.restore();
        }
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
        layout.lineSources?.[i],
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
        letterSpacing,
        st?.textDecoration,
        strokeInfo,
        shadows,
        worldScale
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
  sources: number[] | undefined,
  startX: number,
  lineTopY: number,
  lineHeight: number,
  baseBaselineOffset: number,
  anchor: "start" | "middle" | "end",
  baseSize: number,
  baseFamily: string,
  baseWeight: string | number,
  baseStyle: string,
  baseFill: string | CanvasGradient | CanvasPattern,
  baseLetterSpacing: number,
  baseDecoration: TextDecorationLine[] | undefined,
  strokeInfo: { style: string | CanvasGradient | CanvasPattern; width: number; opacity: number } | null,
  shadows: readonly TextShadowSpec[],
  worldScale: number
): void {
  const spans = el.spans ?? [];
  const segs: Array<{
    text: string;
    font: string;
    size: number;
    fill: string | CanvasGradient | CanvasPattern;
    letterSpacing: number;
    decoration: TextDecorationLine[] | undefined;
    width: number;
  }> = [];

  const pushSegment = (slice: string, ss: (typeof spans)[number]["style"]) => {
    if (!slice) return;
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
  };

  let totalW = 0;
  let lineBaselineOffset = baseBaselineOffset;

  if (sources && sources.length > 0) {
    const spanRanges: Array<{ start: number; end: number; style: (typeof spans)[number]["style"] }> = [];
    let cur = 0;
    for (const sp of spans) {
      spanRanges.push({ start: cur, end: cur + sp.text.length, style: sp.style });
      cur += sp.text.length;
    }
    const spanIndexAt = (srcPos: number): number => {
      for (let k = 0; k < spanRanges.length; k++) {
        if (srcPos >= spanRanges[k].start && srcPos < spanRanges[k].end) return k;
      }
      return spanRanges.length > 0 ? spanRanges.length - 1 : -1;
    };
    let i = 0;
    while (i < lineText.length) {
      const spIdx = spanIndexAt(sources[Math.min(i, sources.length - 1)]);
      let j = i + 1;
      while (j < lineText.length && spanIndexAt(sources[Math.min(j, sources.length - 1)]) === spIdx) j++;
      pushSegment(lineText.slice(i, j), spIdx >= 0 ? spanRanges[spIdx].style : undefined);
      i = j;
    }
  } else {
    let cursor = 0;
    for (const sp of spans) {
      const spStart = cursor;
      const spEnd = cursor + sp.text.length;
      cursor = spEnd;
      const ovStart = Math.max(range.start, spStart);
      const ovEnd = Math.min(range.end, spEnd);
      if (ovEnd <= ovStart) continue;
      pushSegment(lineText.slice(ovStart - range.start, ovEnd - range.start), sp.style);
    }
  }

  const y = lineTopY + lineBaselineOffset;
  let x = anchor === "middle" ? startX - totalW * 0.5 : anchor === "end" ? startX - totalW : startX;
  ctx.textAlign = "left";
  for (const seg of segs) {
    ctx.font = seg.font;
    if ("letterSpacing" in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${seg.letterSpacing}px`;
    }
    if (shadows.length > 0) {
      for (const sh of shadows) {
        ctx.save();
        ctx.shadowColor = sh.color;
        ctx.shadowBlur = Math.min(96, sh.blur * worldScale);
        ctx.shadowOffsetX = sh.x * worldScale;
        ctx.shadowOffsetY = sh.y * worldScale;
        ctx.fillStyle = seg.fill;
        ctx.fillText(seg.text, x, y);
        ctx.restore();
      }
    }
    clearShadow(ctx);
    ctx.fillStyle = seg.fill;
    ctx.fillText(seg.text, x, y);
    if (strokeInfo) {
      ctx.save();
      ctx.globalAlpha *= strokeInfo.opacity;
      ctx.strokeStyle = strokeInfo.style;
      ctx.lineWidth = strokeInfo.width;
      ctx.strokeText(seg.text, x, y);
      ctx.restore();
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
  fill: string | CanvasGradient | CanvasPattern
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
  fill: string | CanvasGradient | CanvasPattern
): void {
  const w = ctx.measureText(text).width;
  const x0 = anchor === "middle" ? startX - w * 0.5 : anchor === "end" ? startX - w : startX;
  paintSpanDecoration(ctx, x0, baselineY, w, fontSize, decoration, fill);
}
