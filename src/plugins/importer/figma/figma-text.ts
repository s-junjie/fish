
import type { LineHeight, TextDecorationLine, TextElement, TextStyle } from "../../../core/dsl/types";
import { figmaColor } from "./figma-paint";
import { figmaGeometry } from "./figma-geometry";
import type { FigmaGap, FigmaNode, FigmaPaint, FigmaTypeStyle } from "./figma-types";
import type { Draft, NodeWalkState } from "./figma-node";
import { DEFAULT_FONT_FAMILY } from "../../_host";

const TEXT_ALIGN: Record<string, TextStyle["align"]> = {
  LEFT: "left",
  CENTER: "center",
  RIGHT: "right",
  JUSTIFIED: "justify"
};

const TEXT_VALIGN: Record<string, TextStyle["verticalAlign"]> = { TOP: "top", CENTER: "middle", BOTTOM: "bottom" };

const TEXT_CASE: Record<string, NonNullable<TextStyle["textTransform"]>> = {
  UPPER: "uppercase",
  LOWER: "lowercase",
  TITLE: "capitalize"
};

const DECORATION: Record<string, TextDecorationLine> = {
  UNDERLINE: "underline",
  STRIKETHROUGH: "line-through"
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

function figmaLineHeight(style: FigmaTypeStyle): LineHeight | undefined {
  if (typeof style.lineHeightPx === "number" && style.lineHeightPx > 0) {
    return `${round2(style.lineHeightPx)}px` as LineHeight;
  }
  const percent = style.lineHeightPercent;
  if (typeof percent === "number" && percent > 0) return round2(percent / 100);
  return undefined;
}

export function textStyleOf(style: FigmaTypeStyle, fillColor: string | undefined): TextStyle {
  const out: TextStyle = {
    fontFamily: style.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: style.fontSize ?? 16,
    color: fillColor ?? "#000000"
  };
  if (style.fontWeight) out.fontWeight = style.fontWeight;
  if (style.italic) out.fontStyle = "italic";
  if (style.letterSpacing) out.letterSpacing = style.letterSpacing;
  const lineHeight = figmaLineHeight(style);
  if (lineHeight !== undefined) out.lineHeight = lineHeight;
  const align = TEXT_ALIGN[style.textAlignHorizontal ?? ""];
  if (align) out.align = align;
  const valign = TEXT_VALIGN[style.textAlignVertical ?? ""];
  if (valign) out.verticalAlign = valign;
  const transform = TEXT_CASE[style.textCase ?? ""];
  if (transform) out.textTransform = transform;
  const decoration = DECORATION[style.textDecoration ?? ""];
  if (decoration) out.textDecoration = [decoration];
  return out;
}

function spansOf(node: FigmaNode): TextElement["spans"] {
  const overrides = node.characterStyleOverrides;
  const table = node.styleOverrideTable;
  if (!Array.isArray(overrides) || overrides.length === 0 || !table) return undefined;

  const chars = node.characters ?? "";
  const spans: NonNullable<TextElement["spans"]> = [];
  let runStart = 0;
  const push = (from: number, to: number, key: string | number) => {
    const text = chars.slice(from, to);
    if (!text) return;
    const override = table[String(key)];
    spans.push(
      key === 0 || !override
        ? { text }
        : { text, style: textStyleOf(override, firstSolidColor(node.fills)) }
    );
  };
  for (let i = 0; i < overrides.length; i++) {
    push(runStart, i, overrides[i]);
    runStart = i;
  }
  push(runStart, chars.length, overrides[overrides.length - 1] ?? 0);

  return spans.length <= 1 ? undefined : spans;
}

function firstSolidColor(fills: FigmaPaint[] | undefined): string | undefined {
  const paint = (fills ?? []).find((f) => f.visible !== false);
  if (!paint || paint.type !== "SOLID" || !paint.color) return undefined;
  return figmaColor(paint.color, paint.opacity ?? 1);
}

const OUTLINE_MAX_CHARS = 64;
const OUTLINE_MAX_PATH_CHARS = 12000;

function outlineOf(node: FigmaNode, state?: NodeWalkState): TextElement["outline"] | undefined {
  const geometry = figmaGeometry(node.fillGeometry);
  const characters = (node.characters ?? "").trim();
  if (!geometry) return undefined;

  const report = (property: string, value: string): void => {
    state?.gaps.push({ id: node.id, name: node.name || node.type, property, value });
  };

  if (characters.length > OUTLINE_MAX_CHARS) {
    report(
      "text:outline:tooLong",
      `${characters.length} characters: the glyph outline is not carried, so a mask holding this text clips to the layer's box instead of the glyphs`
    );
    return undefined;
  }
  if (geometry.d.length > OUTLINE_MAX_PATH_CHARS) {
    report(
      "text:outline:tooLarge",
      `a ${geometry.d.length}-character path for ${characters.length} characters is not carried, so a mask holding this text clips to the layer's box`
    );
    return undefined;
  }

  return {
    d: geometry.d,
    ...(geometry.fillRule ? { fillRule: geometry.fillRule } : {})
  };
}

export function fillTextElement(out: Draft, node: FigmaNode, state?: NodeWalkState): Draft {
  out.type = "text";
  out.content = node.characters ?? "";
  out.style = textStyleOf(node.style ?? {}, firstSolidColor(node.fills));
  const spans = spansOf(node);
  if (spans) out.spans = spans;
  const outline = outlineOf(node, state);
  if (outline) out.outline = outline;
  if (node.textAutoResize === "WIDTH_AND_HEIGHT") out.sizing = { width: "fit-content", height: "fit-content" };

  const style = node.style ?? {};
  const truncation = node.textTruncation ?? style.textTruncation;
  const lineCount = node.maxLines ?? style.maxLines;
  const truncating = node.textAutoResize === "TRUNCATE" || truncation === "ENDING";
  if (truncating) {
    const maxLines = typeof lineCount === "number" && lineCount > 0 ? lineCount : 1;
    out.style = { ...(out.style as TextStyle), maxLines, textOverflow: truncation === "ENDING" ? "ellipsis" : "clip" };
  }
  return out;
}

