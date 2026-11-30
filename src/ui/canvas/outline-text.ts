import { FrameElement, TextElement } from "../../core/dsl/types";
import { OutlineFont } from "../../core/fonts";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "../../core/compile";
import { maxFontSizeOf } from "../../core/layout/text-sizing";
import { HAlign, layoutTextRun, VAlign } from "../../core/text-layout";
import { alignLineLeft, measureGlyphPositions } from "../../core/geometry/text-measure";
import { outlineTextElement, OutlineLine, OutlineRun } from "../../core/geometry/text-outline";
import { resolveOutlineFont } from "./outline-font-source";
import type { OutlineFontFailure } from "./outline-font-source";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";

export type OutlineTextResult =
  | { ok: true; node: FrameElement }
  | { ok: false; failure: OutlineFontFailure; detail: string };

interface RunFace {
  fontFamily: string;
  weight: number;
  italic: boolean;
  fontSize: number;
  letterSpacing: number;
  color?: string;
}

const weightOf = (raw: unknown): number | null =>
  typeof raw === "number" ? raw : raw === "bold" ? 700 : raw === "normal" ? 400 : null;

export async function outlineText(el: TextElement): Promise<OutlineTextResult> {
  const style = el.style;
  const fontSize = style?.fontSize || 24;
  const fontFamily = style?.fontFamily || DEFAULT_FONT_FAMILY;
  const weight =
    typeof style?.fontWeight === "number"
      ? style.fontWeight
      : style?.fontWeight === "bold"
        ? 700
        : 400;
  const italic = style?.fontStyle === "italic";
  const lineHeight = resolveDynamicLineHeight(maxFontSizeOf(style, el.spans), style?.lineHeight);
  const letterSpacing = resolveLetterSpacing(fontSize, style?.letterSpacing);
  const align = (style?.align as HAlign) || "left";

  const spans = el.spans && el.spans.length > 0 ? el.spans : null;
  const spanAt = new Int32Array((el.content || "").length).fill(-1);
  if (spans) {
    let offset = 0;
    for (let i = 0; i < spans.length; i++) {
      const end = Math.min(spanAt.length, offset + spans[i].text.length);
      for (let at = offset; at < end; at++) spanAt[at] = i;
      offset += spans[i].text.length;
    }
  }
  const faceAt = (index: number): RunFace => {
    const run = spans && index >= 0 && index < spanAt.length ? spans[spanAt[index]]?.style : undefined;
    return {
      fontFamily: run?.fontFamily ?? fontFamily,
      weight: (run && weightOf(run.fontWeight)) ?? weight,
      italic: run?.fontStyle ? run.fontStyle === "italic" : italic,
      fontSize: run?.fontSize ?? fontSize,
      letterSpacing:
        run?.letterSpacing !== undefined
          ? resolveLetterSpacing(run.fontSize ?? fontSize, run.letterSpacing)
          : letterSpacing,
      color: run?.color
    };
  };

  const fonts = new Map<string, OutlineFont>();
  const faceKey = (face: RunFace) => `${face.fontFamily}|${face.weight}|${face.italic}`;
  const fontFor = async (face: RunFace): Promise<OutlineFont | null> => {
    const key = faceKey(face);
    const known = fonts.get(key);
    if (known) return known;
    const outcome = await resolveOutlineFont(face.fontFamily, face.weight, face.italic);
    if (!outcome.ok) return null;
    fonts.set(key, outcome.font);
    return outcome.font;
  };
  const baseFont = await fontFor({ fontFamily, weight, italic, fontSize, letterSpacing });
  if (!baseFont) {
    const outcome = await resolveOutlineFont(fontFamily, weight, italic);
    return outcome.ok ? { ok: false, failure: "no-face", detail: fontFamily } : outcome;
  }

  const layout = layoutTextRun({
    content: el.content || "",
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
    fontSize,
    fontFamily,
    fontWeight: String(style?.fontWeight ?? 400),
    fontStyle: italic ? "italic" : undefined,
    lineHeight,
    letterSpacing,
    align,
    verticalAlign: (style?.verticalAlign as VAlign) || "top",
    textTransform:
      style?.textTransform && style.textTransform !== "none" ? style.textTransform : undefined,
    maxLines: style?.maxLines,
    textOverflow: style?.textOverflow,
    noSoftWrap: el.noSoftWrap === true || el.sizing?.width === "max-content",
    spanMetrics: spans?.map((span) => ({
      text: span.text,
      style: span.style
        ? {
            ...(span.style.fontFamily ? { fontFamily: span.style.fontFamily } : {}),
            ...(span.style.fontSize ? { fontSize: span.style.fontSize } : {}),
            ...(span.style.fontWeight !== undefined ? { fontWeight: span.style.fontWeight } : {}),
            ...(span.style.fontStyle ? { fontStyle: span.style.fontStyle } : {}),
            ...(span.style.letterSpacing !== undefined
              ? { letterSpacing: resolveLetterSpacing(span.style.fontSize ?? fontSize, span.style.letterSpacing) }
              : {})
          }
        : undefined
    }))
  });

  const lines: OutlineLine[] = [];
  for (let index = 0; index < layout.lines.length; index++) {
    const text = layout.lines[index];
    const sources = layout.lineSources?.[index];
    const lineStart = layout.lineRanges[index]?.start ?? 0;
    const sourceOf = (i: number) => sources?.[i] ?? lineStart + i;

    let penX = 0;
    let baselineOffset = 0;
    const xs: number[] = [];
    const runs: (OutlineRun | undefined)[] = [];
    let i = 0;
    while (i < text.length) {
      const face = faceAt(sourceOf(i));
      const key = faceKey(face);
      let j = i + 1;
      while (j < text.length && faceKey(faceAt(sourceOf(j))) === key) j++;
      const segment = text.slice(i, j);
      const font = await fontFor(face);
      if (!font) {
        return { ok: false, failure: "no-face", detail: face.fontFamily };
      }
      const positions = measureGlyphPositions({
        text: segment,
        fontFamily: face.fontFamily,
        fontSize: face.fontSize,
        fontWeight: face.weight,
        fontStyle: face.italic ? "italic" : undefined,
        letterSpacing: face.letterSpacing,
        lineHeight
      });
      baselineOffset = Math.max(baselineOffset, positions.baselineOffset);
      for (let k = 0; k < segment.length; k++) {
        xs.push(penX + (positions.xs[k] ?? 0));
        runs.push({ font, fontSize: face.fontSize, color: face.color });
      }
      penX += positions.width;
      i = j;
    }

    const left = alignLineLeft(el.x, el.width, penX, align, letterSpacing);
    lines.push({
      text,
      xs: xs.map((x) => left + x),
      baselineY: layout.startY + index * lineHeight + baselineOffset,
      runs
    });
  }

  const node = outlineTextElement(el, baseFont, lines);
  return node ? { ok: true, node } : { ok: false, failure: "unreadable", detail: "no glyphs" };
}
