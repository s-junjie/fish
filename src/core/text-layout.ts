import { applyTextTransform, baselineOffsetOf, measureText, TextMeasureSpec, TextMeasureSpan, trailingTrackingShift } from "./geometry/text-measure";

export { applyTextTransform };

export type HAlign = "left" | "center" | "right" | "justify";
export type VAlign = "top" | "middle" | "bottom";

export interface TextLayoutInput {
  content: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: string | number;

  fontStyle?: string;

  lineHeight: number;
  letterSpacing: number;
  align: HAlign;
  verticalAlign: VAlign;
  textTransform?: string;
  maxLines?: number;
  textOverflow?: string;

  spanMetrics?: TextMeasureSpan[];

  noSoftWrap?: boolean;
}

export interface LinePlacement {
  x: number;

  dy: string;
  textLength?: number;
  lengthAdjust?: string;
}

export interface TextLayout {
  lines: string[];

  lineRanges: LineRange[];

  lineSources?: (number[] | undefined)[];

  startX: number;

  startY: number;

  baselineOffset: number;
  textAnchor: "start" | "middle" | "end";
  lineHeight: number;
  placement(idx: number): LinePlacement;
}

function specOf(run: TextLayoutInput): TextMeasureSpec {
  return {
    fontFamily: run.fontFamily,
    fontSize: run.fontSize,
    fontWeight: typeof run.fontWeight === "string" ? parseInt(run.fontWeight, 10) || 400 : run.fontWeight,
    fontStyle: run.fontStyle === "italic" ? "italic" : undefined,
    lineHeight: run.lineHeight,
    letterSpacing: run.letterSpacing
  };
}

let graphemeSegmenter: { segment(s: string): Iterable<{ segment: string }> } | null | undefined;

function graphemes(text: string): string[] {
  if (graphemeSegmenter === undefined) {
    const Segmenter = (Intl as { Segmenter?: new (l?: string, o?: object) => any }).Segmenter;
    graphemeSegmenter = Segmenter ? new Segmenter(undefined, { granularity: "grapheme" }) : null;
  }
  if (graphemeSegmenter) return Array.from(graphemeSegmenter.segment(text), (g: any) => g.segment);
  return Array.from(text);
}

function clipToWidth(text: string, maxWidth: number, spec: TextMeasureSpec, suffix: string): string {
  if (measureText(text + suffix, spec, Infinity).width <= maxWidth) return text;
  const chars = graphemes(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measureText(chars.slice(0, mid).join("") + suffix, spec, Infinity).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("").replace(/\s+$/, "");
}

export interface LaidLine {
  text: string;

  start: number;

  end: number;

  sources?: number[];
}

export interface LineRange {
  start: number;
  end: number;
}

function applyLineClamp(lines: LaidLine[], content: string, run: TextLayoutInput, spec: TextMeasureSpec): LaidLine[] {
  const maxLines = run.maxLines;
  if (!maxLines || maxLines <= 0) return lines;

  const source = applyTextTransform(content, run.textTransform);
  let kept = maxLines === 1
    ? [collapseToLine(source)]
    : lines.slice(0, maxLines);
  if (run.textOverflow !== "ellipsis" || kept.length === 0) return kept;

  const last = kept.length - 1;

  const cut =
    Number.isFinite(run.width) &&
    run.width > 0 &&
    (maxLines === 1
      ? measureText(kept[last].text, spec, Infinity).width > run.width
      : lines.length > maxLines);
  if (cut) {
    kept = kept.slice();
    const clipped = clipToWidth(kept[last].text, Math.max(0, run.width), spec, "\u2026");
    kept[last] = {
      ...kept[last],
      text: clipped + "\u2026",

      ...(kept[last].sources
        ? { sources: [...kept[last].sources.slice(0, clipped.length), kept[last].end] }
        : {})
    };
  }
  return kept;
}

function collapseToLine(source: string): LaidLine {
  const chars: string[] = [];
  const sources: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (!isCollapsibleSpace(ch)) {
      chars.push(ch);
      sources.push(i);
      continue;
    }

    if (chars.length === 0 || chars[chars.length - 1] === " ") continue;
    chars.push(" ");
    sources.push(i);
  }
  return { text: chars.join(""), start: 0, end: source.length, sources };
}

const CJK =
  /[\u1100-\u11ff\u2e80-\u303f\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97c\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6\u2018-\u201d\u2026\u2014\u2030\u2032\u2033\u2103\u{20000}-\u{323af}]/u;

const NO_LINE_START = /[。，、．：；！？…—～）〕］｝〉》」』】〗｠｣・ーゝゞ々ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ%‰°′″℃”’]/;

const NO_LINE_END = /[（〔［｛〈《「『【〖｟｢‘“]/;

const isCollapsibleSpace = (ch: string): boolean => ch !== "\u00a0" && /\s/.test(ch);

const trimCollapsibleStart = (text: string): string => text.replace(/^[^\S\u00a0]+/, "");

function breakTokens(paragraph: string): string[] {
  const out: string[] = [];
  let word = "";
  let space = "";
  const flushWord = () => { if (word) { out.push(word); word = ""; } };
  const flushSpace = () => { if (space) { out.push(space); space = ""; } };
  for (const ch of paragraph) {
    if (isCollapsibleSpace(ch)) {
      flushWord();
      space += ch;
    } else if (CJK.test(ch)) {
      flushWord();
      flushSpace();
      out.push(ch);
    } else {
      flushSpace();
      word += ch;
    }
  }
  flushWord();
  flushSpace();
  return out;
}

function specWithRun(base: TextMeasureSpec, run: TextMeasureSpan): TextMeasureSpec {
  const style = run.style;
  if (!style) return base;
  return {
    ...base,
    ...(style.fontFamily ? { fontFamily: style.fontFamily } : {}),
    ...(style.fontSize ? { fontSize: style.fontSize } : {}),
    ...(style.fontWeight !== undefined ? { fontWeight: style.fontWeight } : {}),
    ...(style.fontStyle ? { fontStyle: style.fontStyle } : {}),
    ...(style.letterSpacing !== undefined ? { letterSpacing: style.letterSpacing } : {})
  };
}

function runIndexByChar(spans: TextMeasureSpan[] | undefined, contentLength: number): Int32Array | null {
  if (!spans || spans.length === 0) return null;
  const out = new Int32Array(contentLength).fill(-1);
  let offset = 0;
  for (let i = 0; i < spans.length; i++) {
    const end = Math.min(contentLength, offset + spans[i].text.length);
    for (let at = offset; at < end; at++) out[at] = i;
    offset += spans[i].text.length;
  }
  return out;
}

function measurePainted(
  text: string,
  sources: readonly number[],
  base: TextMeasureSpec,
  runIndex: Int32Array | null,
  specs: TextMeasureSpec[]
): number {
  if (!runIndex || text.length === 0) return measureText(text, base, Infinity).width;
  let total = 0;
  let i = 0;
  while (i < text.length) {
    const index = runIndex[sources[i]] ?? -1;
    let j = i + 1;
    while (j < text.length && (runIndex[sources[j]] ?? -1) === index) j++;
    const spec = index === -1 ? base : specs[index];
    total += measureText(text.slice(i, j), spec, Infinity).width;
    i = j;
  }
  return total;
}

function wrapLines(run: TextLayoutInput, spec: TextMeasureSpec): LaidLine[] {
  const source = applyTextTransform(run.content, run.textTransform);
  const runIndex = runIndexByChar(run.spanMetrics, source.length);
  const runSpecs = (run.spanMetrics ?? []).map((span) => specWithRun(spec, span));
  const widthOf = (text: string, sources: readonly number[]): number =>
    measurePainted(text, sources, spec, runIndex, runSpecs);
  const lines: LaidLine[] = [];
  let paragraphStart = 0;
  for (const raw of source.split("\n")) {
    const start = paragraphStart;

    paragraphStart += raw.length + 1;
    const paragraph = raw;
    if (!paragraph) {
      lines.push({ text: "", start, end: start });
      continue;
    }
    const paragraphSources = Array.from({ length: paragraph.length }, (_, i) => start + i);
    const maxWidth = run.noSoftWrap ? Infinity : run.width;
    if (
      widthOf(paragraph, paragraphSources) <= maxWidth ||
      !Number.isFinite(maxWidth) ||
      maxWidth <= 0
    ) {
      lines.push({ text: paragraph, start, end: start + raw.length });
      continue;
    }
    let currentLine = "";

    let lineSources: number[] = [];
    let lineStart = start;
    let cursor = start;
    for (const token of breakTokens(paragraph)) {
      const testLine = currentLine + token;
      const trimmed = trimCollapsibleStart(token);
      const skipped = token.length - trimmed.length;
      const tokenStart = cursor;
      cursor += token.length;
      const testSources = [
        ...lineSources,
        ...Array.from({ length: token.length - skipped }, (_, i) => tokenStart + skipped + i)
      ];
      if (widthOf(testLine, testSources) > maxWidth && currentLine.length > 0) {

        const single = [...token].length === 1 && CJK.test(token);
        const lineChars = [...currentLine];
        const opener = lineChars[lineChars.length - 1] ?? "";
        const keptLine = lineChars.slice(0, -1).join("");
        if (single && keptLine && NO_LINE_END.test(opener)) {

          const openerSource = lineSources[keptLine.length] ?? lineStart;
          lines.push({ text: keptLine, start: lineStart, end: lineStart + keptLine.length });
          lineStart = openerSource;
          currentLine = opener + trimmed;
          lineSources = [
            openerSource,
            ...Array.from({ length: trimmed.length }, (_, k) => tokenStart + skipped + k)
          ];
          continue;
        }
        if (single && (NO_LINE_START.test(token) || NO_LINE_END.test(opener))) {
          currentLine = testLine;
          lineSources = testSources;
          continue;
        }
        lines.push({ text: currentLine, start: lineStart, end: lineStart + currentLine.length });
        lineStart = tokenStart + skipped;
        currentLine = trimmed;
        lineSources = Array.from({ length: trimmed.length }, (_, k) => tokenStart + skipped + k);
      } else {
        currentLine = testLine;
        lineSources = testSources;
      }
    }
    if (currentLine) {
      lines.push({ text: currentLine, start: lineStart, end: start + raw.length });
    }
  }

  if (lines.length > 0 && source.endsWith("\n") && lines[lines.length - 1].text === "") {
    lines.pop();
  }
  return applyLineClamp(lines, run.content, run, spec);
}

export function layoutTextRun(run: TextLayoutInput): TextLayout {
  const spec = specOf(run);
  const laid = wrapLines(run, spec);
  const lines = laid.map((line) => line.text);
  const lineRanges = laid.map(({ start, end }) => ({ start, end }));
  const lineSources = laid.map((line) => line.sources);

  const totalHeight = lines.length * run.lineHeight;
  let startY = run.y;
  if (run.verticalAlign === "middle") {
    startY = run.y + (run.height - totalHeight) / 2;
  } else if (run.verticalAlign === "bottom") {
    startY = run.y + run.height - totalHeight;
  }

  let textAnchor: TextLayout["textAnchor"] = "start";
  let startX = run.x;
  if (run.align === "center") {
    textAnchor = "middle";
    startX = run.x + run.width / 2;
  } else if (run.align === "right") {
    textAnchor = "end";
    startX = run.x + run.width;
  }

  startX += trailingTrackingShift(run.align, run.letterSpacing);

  const justified = (idx: number): boolean =>
    run.align === "justify" && lines.length > 1 && idx < lines.length - 1 && Boolean(lines[idx]);

  const placement = (idx: number): LinePlacement => {
    const out: LinePlacement = {
      x: run.align === "justify" ? run.x : startX,
      dy: idx === 0 ? "0" : `${run.lineHeight}px`
    };
    if (justified(idx) && run.width > 0) {
      out.textLength = run.width;
      out.lengthAdjust = "spacing";
    }
    return out;
  };

  return {
    lines,
    lineRanges,
    lineSources,
    startX,
    startY,
    baselineOffset: baselineOffsetOf(spec),
    textAnchor,
    lineHeight: run.lineHeight,
    placement
  };
}
