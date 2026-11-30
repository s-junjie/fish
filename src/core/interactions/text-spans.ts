import { TextElement, TextSpan } from "../dsl/types";
import type { TextDecorationLine } from "../dsl/types";
import {
  effectiveDecoration,
  hasDecoration,
  normalizeTextDecoration,
  toggledDecoration
} from "../dsl/text-decoration";
import { resolveTextSizing } from "../layout/text-sizing";

export interface SpanRange {
  start: number;
  end: number;
}

function cleanSpanStyle(style: NonNullable<TextSpan["style"]>): NonNullable<TextSpan["style"]> {
  const out: NonNullable<TextSpan["style"]> = {};
  if (style.fontFamily) out.fontFamily = style.fontFamily;
  if (style.fontSize) out.fontSize = style.fontSize;
  if (style.fontWeight) out.fontWeight = style.fontWeight;
  if (style.fontStyle) out.fontStyle = style.fontStyle;
  if (style.letterSpacing !== undefined) out.letterSpacing = style.letterSpacing;
  if (style.color) out.color = style.color;
  if (style.textDecoration) {
    out.textDecoration = normalizeTextDecoration(style.textDecoration, { keepEmpty: true });
  }
  return out;
}

function isSameSpanStyle(
  s1?: TextSpan["style"],
  s2?: TextSpan["style"]
): boolean {
  if (!s1 && !s2) return true;
  if (!s1 || !s2) return false;
  return (
    s1.fontFamily === s2.fontFamily &&
    s1.fontSize === s2.fontSize &&
    s1.fontWeight === s2.fontWeight &&
    s1.fontStyle === s2.fontStyle &&
    s1.letterSpacing === s2.letterSpacing &&
    s1.color === s2.color &&
    sameDecoration(s1.textDecoration, s2.textDecoration)
  );
}

function sameDecoration(a?: TextDecorationLine[], b?: TextDecorationLine[]): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

function clampRange(el: TextElement, range: SpanRange): SpanRange {
  const length = (el.content || "").length;
  return {
    start: Math.max(0, Math.min(length, range.start)),
    end: Math.max(0, Math.min(length, range.end))
  };
}

function rewriteSpanRange(
  el: TextElement,
  range: SpanRange,
  resolve: (
    existing: NonNullable<TextSpan["style"]>,
    covered: boolean
  ) => NonNullable<TextSpan["style"]>
): TextElement {
  const content = el.content || "";
  const { start, end } = clampRange(el, range);
  if (start >= end) return el;

  const baseSpans: TextSpan[] =
    el.spans && el.spans.length > 0 ? el.spans : [{ text: content, style: {} }];

  interface Interval {
    text: string;
    style?: TextSpan["style"];
    start: number;
    end: number;
  }

  let offset = 0;
  const intervals: Interval[] = [];
  for (const s of baseSpans) {
    const sLen = s.text.length;
    intervals.push({
      text: s.text,
      style: s.style ? { ...s.style } : undefined,
      start: offset,
      end: offset + sLen
    });
    offset += sLen;
  }

  const points = Array.from(
    new Set([
      0,
      content.length,
      start,
      end,
      ...intervals.map((i) => i.start),
      ...intervals.map((i) => i.end)
    ])
  )
    .filter((p) => p >= 0 && p <= content.length)
    .sort((a, b) => a - b);

  const newSpans: TextSpan[] = [];
  for (let idx = 0; idx < points.length - 1; idx++) {
    const p1 = points[idx];
    const p2 = points[idx + 1];
    if (p1 === p2) continue;

    const sliceText = content.slice(p1, p2);
    const matched = intervals.find((i) => i.start <= p1 && i.end >= p2);
    const existing: NonNullable<TextSpan["style"]> = matched?.style ? { ...matched.style } : {};
    const cleanStyle = cleanSpanStyle(resolve(existing, p1 >= start && p2 <= end));

    newSpans.push(
      Object.keys(cleanStyle).length > 0 ? { text: sliceText, style: cleanStyle } : { text: sliceText }
    );
  }

  const compacted: TextSpan[] = [];
  for (const span of newSpans) {
    const last = compacted[compacted.length - 1];
    if (last && isSameSpanStyle(last.style, span.style)) {
      last.text += span.text;
    } else {
      compacted.push({ ...span });
    }
  }

  return measureAfterSpanEdit(el, compacted);
}

function measureAfterSpanEdit(el: TextElement, spans: TextSpan[]): TextElement {
  return resolveTextSizing({ ...el, spans }, null);
}

export function applySpanStyleToRange(
  el: TextElement,
  range: SpanRange,
  partialStyle: NonNullable<TextSpan["style"]>
): TextElement {
  return rewriteSpanRange(el, range, (existing, covered) => {
    if (!covered) return existing;
    const next: Record<string, unknown> = { ...existing };
    for (const [key, value] of Object.entries(partialStyle)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    return next as NonNullable<TextSpan["style"]>;
  });
}

export function spanStyleAt(el: TextElement, index: number): TextSpan["style"] {
  if (!el.spans || el.spans.length === 0) return undefined;
  if (index < 0) return undefined;
  let offset = 0;
  for (const span of el.spans) {
    if (index < offset + span.text.length) return span.style;
    offset += span.text.length;
  }
  return undefined;
}

export function spanRangeMixed(
  el: TextElement,
  range: SpanRange,
  valueOf: (style: TextSpan["style"]) => unknown
): boolean {
  const { start, end } = clampRange(el, range);
  if (start >= end) return false;
  const spans: TextSpan[] = el.spans && el.spans.length > 0 ? el.spans : [{ text: el.content || "" }];
  let offset = 0;
  let first: unknown;
  let seen = false;
  for (const span of spans) {
    const from = Math.max(offset, start);
    const to = Math.min(offset + span.text.length, end);
    offset += span.text.length;
    if (from >= to) continue;
    const value = valueOf(span.style);
    if (!seen) {
      first = value;
      seen = true;
    } else if (value !== first) {
      return true;
    }
  }
  return false;
}

function rangeEvery(
  el: TextElement,
  range: SpanRange,
  holds: (style: TextSpan["style"]) => boolean
): boolean {
  const { start, end } = clampRange(el, range);
  if (start >= end) return false;

  const spans: TextSpan[] =
    el.spans && el.spans.length > 0 ? el.spans : [{ text: el.content || "" }];

  let offset = 0;
  let covered = 0;
  for (const span of spans) {
    const from = Math.max(offset, start);
    const to = Math.min(offset + span.text.length, end);
    offset += span.text.length;
    if (from >= to) continue;
    covered += to - from;
    if (!holds(span.style)) return false;
  }
  return covered === end - start;
}

export function spanRangeHasDecoration(
  el: TextElement,
  range: SpanRange,
  line: TextDecorationLine
): boolean {
  return rangeEvery(el, range, (style) =>
    hasDecoration(effectiveDecoration(style?.textDecoration, el.style?.textDecoration), line)
  );
}

export function spanRangeIsItalic(el: TextElement, range: SpanRange): boolean {
  return rangeEvery(el, range, (style) => (style?.fontStyle ?? el.style?.fontStyle) === "italic");
}

export function toggleSpanDecoration(
  el: TextElement,
  range: SpanRange,
  line: TextDecorationLine
): TextElement {
  const clamped = clampRange(el, range);
  if (clamped.start >= clamped.end) return el;
  const on = !spanRangeHasDecoration(el, clamped, line);
  return rewriteSpanRange(el, clamped, (existing, covered) =>
    covered
      ? { ...existing, textDecoration: toggledDecoration(existing.textDecoration, line, on) }
      : existing
  );
}

export interface TextEditRange {
  start: number;
  end: number;
}

interface Interval {
  text: string;
  style?: TextSpan["style"];
  start: number;
  end: number;
}

function intervalsOf(spans: TextSpan[]): Interval[] {
  const out: Interval[] = [];
  let offset = 0;
  for (const s of spans) {
    const len = s.text.length;
    out.push({
      text: s.text,
      style: s.style ? { ...s.style } : undefined,
      start: offset,
      end: offset + len
    });
    offset += len;
  }
  return out;
}

function runStyleAt(intervals: Interval[], index: number): TextSpan["style"] | null {
  const iv = intervals.find((i) => i.start <= index && i.end > index);
  return iv ? iv.style : null;
}

function deriveEdit(oldText: string, newContent: string): TextEditRange {
  let prefix = 0;
  while (
    prefix < oldText.length &&
    prefix < newContent.length &&
    oldText[prefix] === newContent[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < oldText.length - prefix &&
    suffix < newContent.length - prefix &&
    oldText[oldText.length - 1 - suffix] === newContent[newContent.length - 1 - suffix]
  ) {
    suffix++;
  }
  return { start: prefix, end: oldText.length - suffix };
}

function pushRun(
  out: TextSpan[],
  text: string,
  style: TextSpan["style"] | undefined
): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && isSameSpanStyle(last.style, style)) {
    last.text += text;
    return;
  }
  out.push({ text, style: style ? { ...style } : undefined });
}

function pushRunSlice(
  out: TextSpan[],
  newContent: string,
  from: number,
  to: number,
  intervals: Interval[],
  delta: number
): void {
  for (const iv of intervals) {
    const s = Math.max(from, iv.start);
    const e = Math.min(to, iv.end);
    if (s >= e) continue;
    pushRun(out, newContent.slice(s + delta, e + delta), iv.style);
  }
}

function insertedStyle(intervals: Interval[], start: number, end: number): TextSpan["style"] | undefined {
  if (end > start) {
    const replaced = runStyleAt(intervals, start);
    if (replaced !== null) return replaced;
    const tail = runStyleAt(intervals, end - 1);
    if (tail !== null) return tail;
  }
  if (start > 0) {
    const before = runStyleAt(intervals, start - 1);
    if (before !== null) return before;
  }
  const first = runStyleAt(intervals, 0);
  return first === null ? undefined : first;
}

export function reconcileSpansOnTextChange(
  spans: TextSpan[] | undefined,
  oldContent: string,
  newContent: string,
  edit?: TextEditRange
): TextSpan[] | undefined {
  if (!spans || spans.length === 0) return undefined;

  const oldText = spans.map((s) => s.text).join("") || oldContent;
  if (newContent === oldText) return spans;

  const intervals = intervalsOf(spans);

  const usable =
    edit &&
    Number.isInteger(edit.start) &&
    Number.isInteger(edit.end) &&
    edit.start >= 0 &&
    edit.end >= edit.start &&
    edit.end <= oldText.length &&
    newContent.length - (oldText.length - (edit.end - edit.start)) >= 0;
  const { start, end } = usable ? edit! : deriveEdit(oldText, newContent);

  const insertedLen = newContent.length - (oldText.length - (end - start));
  const inserted = newContent.slice(start, start + insertedLen);

  const out: TextSpan[] = [];
  pushRunSlice(out, newContent, 0, start, intervals, 0);
  pushRun(out, inserted, insertedStyle(intervals, start, end));
  pushRunSlice(out, newContent, end, oldText.length, intervals, start + insertedLen - end);

  const hasCustomStyle = out.some((s) => s.style && Object.keys(s.style).length > 0);
  return hasCustomStyle ? out : undefined;
}
