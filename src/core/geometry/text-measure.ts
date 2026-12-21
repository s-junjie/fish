

import { resolveStack } from "../font-stack";
import { estimatedAdvances, estimatedTextWidth } from "./text-advance";

export interface TextMeasureSpan {
  text: string;
  style?: {
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: number | "normal" | "bold";
    fontStyle?: "normal" | "italic";
    lineHeight?: number;
    letterSpacing?: number;
  };
}

export interface TextMeasureSpec {
  fontFamily: string;
  fontSize: number;
  fontWeight: number | "normal" | "bold";

  fontStyle?: "normal" | "italic";

  textTransform?: string;

  lineHeight: number;
  letterSpacing: number;

  maxLines?: number;
  spans?: TextMeasureSpan[];
}

export interface TextMetrics {

  width: number;
  height: number;
  lines: number;
}

export type TextMeasurer = (
  content: string,
  spec: TextMeasureSpec,
  availableWidth: number
) => TextMetrics;

const CACHE_LIMIT = 4000;
const cache = new Map<string, TextMetrics>();
let injected: TextMeasurer | null = null;

export function applyTextTransform(text: string, transform: string | undefined): string {
  switch (transform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return capitalizeWords(text);
    default:
      return text;
  }
}

function capitalizeWords(text: string): string {
  let atWordStart = true;
  let out = "";
  for (const ch of text) {
    let painted = ch;
    if (atWordStart && ch.length === 1 && LETTER_RE.test(ch)) {
      const upper = ch.toUpperCase();
      if (upper.length === 1) painted = upper;
    }
    out += painted;
    atWordStart = !CONTINUES_WORD_RE.test(ch);
  }
  return out;
}

const LETTER_RE = /\p{L}/u;

const CONTINUES_WORD_RE = /[\p{L}\p{N}'\u2019]/u;

export function trailingTrackingShift(
  align: string | undefined,
  letterSpacing: number | undefined
): number {
  const tracking = Number(letterSpacing) || 0;
  if (!tracking) return 0;
  if (align === "center") return tracking / 2;
  if (align === "right" || align === "end") return tracking;

  return 0;
}

export function alignLineLeft(
  boxX: number,
  boxWidth: number,
  lineWidth: number,
  align: string | undefined,
  letterSpacing: number | undefined
): number {
  const start = boxX + trailingTrackingShift(align, letterSpacing);
  if (align === "center") return start + (boxWidth - lineWidth) / 2;
  if (align === "right" || align === "end") return start + boxWidth - lineWidth;
  return start;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

let measureRevision = 0;
const asyncFontListeners = new Set<() => void>();

export function textMeasureRevision(): number {
  return measureRevision;
}

export function subscribeAsyncFontLoaded(listener: () => void): () => void {
  asyncFontListeners.add(listener);
  return () => {
    asyncFontListeners.delete(listener);
  };
}

function invalidateMeasurements(): void {
  cache.clear();
  measureRevision++;
}

export function notifyAsyncFontLoaded(): void {
  invalidateMeasurements();
  for (const listener of [...asyncFontListeners]) {
    try {
      listener();
    } catch {

    }
  }
}

export function setTextMeasurer(next: TextMeasurer | null): void {
  injected = next;
  invalidateMeasurements();
}

export function textMeasurementMode(): "dom" | "estimate" {
  if (injected) return "dom";
  return typeof document !== "undefined" ? "dom" : "estimate";
}

export function clearTextMeasureCache(): void {
  invalidateMeasurements();
}

function withResolvedFamilies(spec: TextMeasureSpec): TextMeasureSpec {
  const fontFamily = resolveStack(spec.fontFamily);
  const spans = spec.spans;
  let nextSpans: TextMeasureSpan[] | undefined;
  if (spans && spans.length > 0) {
    for (let i = 0; i < spans.length; i++) {
      const family = spans[i].style?.fontFamily;
      if (!family) continue;
      const resolved = resolveStack(family);
      if (resolved === family) continue;
      nextSpans = nextSpans ?? spans.slice();
      nextSpans[i] = { ...spans[i], style: { ...spans[i].style, fontFamily: resolved } };
    }
  }
  if (fontFamily === spec.fontFamily && !nextSpans) return spec;
  return { ...spec, fontFamily, ...(nextSpans ? { spans: nextSpans } : {}) };
}

export function measureText(
  content: string,
  rawSpec: TextMeasureSpec,
  availableWidth: number = Infinity
): TextMetrics {

  const spec = withResolvedFamilies(rawSpec);

  const box = availableWidth;

  const text = applyTextTransform(content, spec.textTransform);
  const key = cacheKey(text, spec, box);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return clampLines(hit, spec);
  }
  const metrics = (injected ?? defaultMeasurer)(text, spec, box);
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }

  cache.set(key, metrics);
  return clampLines(metrics, spec);
}

function clampLines(metrics: TextMetrics, spec: TextMeasureSpec): TextMetrics {
  const maxLines = spec.maxLines;
  if (maxLines === undefined || maxLines <= 0) return metrics;
  const height = Math.min(metrics.height, round2(maxLines * spec.lineHeight));
  return height === metrics.height
    ? metrics
    : { width: metrics.width, height, lines: Math.min(metrics.lines, maxLines) };
}

function cacheKey(content: string, spec: TextMeasureSpec, availableWidth: number): string {
  const box = Number.isFinite(availableWidth) ? round2(availableWidth) : "inf";

  const spansKey = spec.spans && spec.spans.length > 0
    ? spec.spans
        .map((s) => `${s.text}:${s.style?.fontFamily || ""},${s.style?.fontSize || ""},${s.style?.fontWeight || ""},${s.style?.fontStyle || ""},${s.style?.letterSpacing ?? ""}`)
        .join(";")
    : "";
  return `${spec.fontFamily}|${spec.fontSize}|${spec.fontWeight}|${spec.fontStyle || ""}|${spec.lineHeight}|${spec.letterSpacing}|${box}|${content}|${spansKey}`;
}

function defaultMeasurer(content: string, spec: TextMeasureSpec, availableWidth: number): TextMetrics {
  if (typeof document === "undefined") return estimate(content, spec, availableWidth);
  try {
    return measureInDom(content, spec, availableWidth);
  } catch {
    return estimate(content, spec, availableWidth);
  }
}

let measureEl: HTMLDivElement | null = null;
let fontWatchAttached = false;

function ensureMeasureElement(): HTMLDivElement {
  if (measureEl && measureEl.isConnected) return measureEl;
  const el = document.createElement("div");
  const style = el.style;
  style.position = "absolute";
  style.left = "-10000px";
  style.top = "0";
  style.visibility = "hidden";
  style.pointerEvents = "none";
  style.margin = "0";
  style.padding = "0";
  style.border = "0";
  style.boxSizing = "content-box";

  style.whiteSpace = "pre-wrap";
  style.wordBreak = "normal";
  style.overflowWrap = "normal";
  document.body.appendChild(el);
  measureEl = el;

  if (!fontWatchAttached && document.fonts?.ready) {
    fontWatchAttached = true;

    document.fonts.ready.then(() => notifyAsyncFontLoaded()).catch(() => {});

    document.fonts.addEventListener?.("loadingdone", () => notifyAsyncFontLoaded());
  }
  return el;
}

function measureInDom(content: string, spec: TextMeasureSpec, availableWidth: number): TextMetrics {
  const el = ensureMeasureElement();
  const style = el.style;
  style.fontFamily = spec.fontFamily;
  style.fontSize = `${spec.fontSize}px`;
  style.fontWeight = String(spec.fontWeight);
  style.fontStyle = spec.fontStyle || "normal";
  style.lineHeight = `${spec.lineHeight}px`;
  style.letterSpacing = spec.letterSpacing ? `${spec.letterSpacing}px` : "normal";

  if (spec.spans && spec.spans.length > 0) {
    el.textContent = "";
    for (const span of spec.spans) {
      const s = document.createElement("span");

      s.textContent = applyTextTransform(span.text, spec.textTransform);
      if (span.style?.fontSize) s.style.fontSize = `${span.style.fontSize}px`;
      if (span.style?.fontWeight) s.style.fontWeight = String(span.style.fontWeight);
      if (span.style?.fontFamily) s.style.fontFamily = span.style.fontFamily;
      if (span.style?.fontStyle) s.style.fontStyle = span.style.fontStyle;

      if (span.style?.letterSpacing !== undefined) s.style.letterSpacing = `${span.style.letterSpacing}px`;
      el.appendChild(s);
    }
  } else {
    el.textContent = content;
  }

  style.width = "max-content";
  const intrinsic = el.getBoundingClientRect();
  const intrinsicWidth = intrinsic.width;
  const intrinsicHeight = intrinsic.height;

  if (!Number.isFinite(availableWidth) || availableWidth <= 0 || availableWidth >= intrinsicWidth) {
    return metricsOf(intrinsicWidth, intrinsicHeight, spec.lineHeight);
  }

  style.width = `${availableWidth}px`;
  const wrapped = el.getBoundingClientRect();
  return metricsOf(availableWidth, wrapped.height, spec.lineHeight);
}

function metricsOf(width: number, height: number, lineHeight: number): TextMetrics {
  return {
    width: round2(width),
    height: round2(height),

    lines: Math.max(1, Math.round(height / Math.max(1, lineHeight)))
  };
}

function estimate(content: string, spec: TextMeasureSpec, availableWidth: number): TextMetrics {
  let effectiveLineHeight = spec.lineHeight;
  let intrinsicWidth = 0;
  let lines = 0;

  if (spec.spans && spec.spans.length > 0) {
    let currentLineWidth = 0;
    let spanLines = 1;
    for (const span of spec.spans) {
      const spanSize = span.style?.fontSize || spec.fontSize;
      if (span.style?.fontSize) {
        effectiveLineHeight = Math.max(effectiveLineHeight, span.style.fontSize * 1.25);
      }
      const letterSpacing = span.style?.letterSpacing ?? spec.letterSpacing;
      const parts = span.text.split("\n");
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        if (pIdx > 0) {
          intrinsicWidth = Math.max(intrinsicWidth, currentLineWidth);
          currentLineWidth = 0;
          spanLines++;
        }
        currentLineWidth += estimatedTextWidth(parts[pIdx], spanSize, letterSpacing);
      }
    }
    intrinsicWidth = Math.max(intrinsicWidth, currentLineWidth);

    const tail = [...spec.spans].reverse().find((span) => span.text.length > 0)?.text ?? "";
    if (tail.endsWith("\n") && spanLines > 1) spanLines--;
    lines = spanLines;
  } else {

    const paragraphs = (content.endsWith("\n") ? content.slice(0, -1) : content).split("\n");
    for (const paragraph of paragraphs) {
      const width = estimatedTextWidth(paragraph, spec.fontSize, spec.letterSpacing);
      intrinsicWidth = Math.max(intrinsicWidth, width);
      lines += Number.isFinite(availableWidth) && availableWidth > 0
        ? Math.max(1, Math.ceil(width / availableWidth))
        : 1;
    }
  }

  const width = Number.isFinite(availableWidth) && availableWidth > 0
    ? Math.min(intrinsicWidth, availableWidth)
    : intrinsicWidth;
  return {
    width: round2(width),
    height: round2(lines * effectiveLineHeight),
    lines
  };
}

export interface GlyphPositionSpec {
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number | "normal" | "bold";
  fontStyle?: string;
  letterSpacing: number;

  lineHeight: number;
}

export interface GlyphPositions {

  xs: number[];

  width: number;

  baselineOffset: number;
}

export function measureGlyphPositions(rawSpec: GlyphPositionSpec): GlyphPositions {

  const fontFamily = resolveStack(rawSpec.fontFamily);
  const spec = fontFamily === rawSpec.fontFamily ? rawSpec : { ...rawSpec, fontFamily };
  if (typeof document === "undefined") return estimateGlyphPositions(spec);
  try {
    return measureGlyphPositionsInDom(spec);
  } catch {
    return estimateGlyphPositions(spec);
  }
}

let positionText: SVGTextElement | null = null;
let measureCanvas: HTMLCanvasElement | null = null;

function ensurePositionText(): SVGTextElement {
  if (positionText && positionText.isConnected) return positionText;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "2000");
  svg.setAttribute("height", "400");
  svg.style.position = "absolute";
  svg.style.left = "-10000px";
  svg.style.top = "0";
  svg.style.visibility = "hidden";
  svg.style.pointerEvents = "none";
  const text = document.createElementNS(ns, "text");
  text.setAttribute("x", "0");
  text.setAttribute("y", "0");
  text.setAttribute("text-anchor", "start");
  svg.appendChild(text);
  document.body.appendChild(svg);
  positionText = text;
  return text;
}

function ensureMeasureContext(): CanvasRenderingContext2D {
  if (!measureCanvas) measureCanvas = document.createElement("canvas");
  const context = measureCanvas.getContext("2d");
  if (!context) throw new Error("no 2d context");
  return context;
}

function cssFont(spec: FontSpec): string {

  return `${spec.fontStyle ?? "normal"} ${spec.fontWeight} ${spec.fontSize}px ${resolveStack(spec.fontFamily)}`;
}

function measureGlyphPositionsInDom(spec: GlyphPositionSpec): GlyphPositions {
  const text = ensurePositionText();
  text.setAttribute("font-family", spec.fontFamily);
  text.setAttribute("font-size", `${spec.fontSize}px`);
  text.setAttribute("font-weight", String(spec.fontWeight));
  if (spec.fontStyle) text.setAttribute("font-style", spec.fontStyle);
  else text.removeAttribute("font-style");
  text.setAttribute("letter-spacing", spec.letterSpacing ? `${spec.letterSpacing}px` : "normal");
  text.textContent = spec.text;

  const xs: number[] = [];
  if (typeof text.getStartPositionOfChar === "function") {
    for (let i = 0; i < spec.text.length; i++) xs.push(text.getStartPositionOfChar(i).x);
  } else {

    const context = ensureMeasureContext();
    context.font = cssFont(spec);
    for (let i = 0; i < spec.text.length; i++) xs.push(context.measureText(spec.text.slice(0, i)).width);
  }

  return { xs, width: text.getComputedTextLength(), baselineOffset: baselineOffsetOf(spec) };
}

export type FontSpec = Pick<GlyphPositionSpec, "fontFamily" | "fontSize" | "fontWeight" | "fontStyle">;

export type BaselineSpec = FontSpec & { lineHeight: number };

export function fontMetricsOf(spec: FontSpec): { ascent: number; descent: number } {
  let ascent = spec.fontSize * 0.8;
  let descent = spec.fontSize * 0.2;
  try {
    const context = ensureMeasureContext();
    context.font = cssFont(spec);
    const metrics = context.measureText("H");
    if (typeof metrics.fontBoundingBoxAscent === "number") ascent = metrics.fontBoundingBoxAscent;
    if (typeof metrics.fontBoundingBoxDescent === "number") descent = metrics.fontBoundingBoxDescent;
  } catch {

  }
  return { ascent, descent };
}

export function baselineOffsetOf(spec: BaselineSpec): number {
  const { ascent, descent } = fontMetricsOf(spec);
  return (spec.lineHeight - (ascent + descent)) / 2 + ascent;
}

function estimateGlyphPositions(spec: GlyphPositionSpec): GlyphPositions {
  const { width, xs } = estimatedAdvances(spec.text, spec.fontSize, spec.letterSpacing);
  const ascent = spec.fontSize * 0.8;
  const descent = spec.fontSize * 0.2;
  return {
    xs,
    width,
    baselineOffset: (spec.lineHeight - (ascent + descent)) / 2 + ascent
  };
}
