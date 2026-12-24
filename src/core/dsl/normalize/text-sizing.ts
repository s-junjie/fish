import type { TextStyle, TextSpan, AutoLayout, SizeMode, ElementSizing, ColorFilter, LineHeight, LetterSpacing } from "../types";
import { asNumber, clamp, canonicalKey, isPlainObject, lengthUnit, pxLength, ALIGN_ALIASES, VERTICAL_ALIGN_ALIASES, FONT_WEIGHT_WORDS, SIZE_MODE_ALIASES, ElementType, NormalizationRepair, RepairKind } from "./shared";
import { parseDynamicLength } from "../length-expr";
import { canonicalizeStyleKeys } from "./css-absorb";
import { WIDTH_SIZING_MODES } from "../schema-enums";
import { DEFAULT_FONT_FAMILY } from "../../font-stack";
import { normalizeTextDecoration } from "../text-decoration";

const readTextDecoration = (style: Record<string, unknown>) =>
  normalizeTextDecoration(style.textDecoration);

const readSpanTextDecoration = (style: Record<string, unknown>) =>
  normalizeTextDecoration(style.textDecoration, { keepEmpty: true });

export const MAX_FONT_SIZE = 1000;

export const DEFAULT_FONT_SIZE = 24;

export function normalizeFontWeight(raw: unknown): number | "normal" | "bold" | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) return clamp(Math.round(raw), 1, 1000);
  if (typeof raw === "string") {
    const key = canonicalKey(raw);
    if (key === "normal") return "normal";
    if (key === "bold") return "bold";
    if (key in FONT_WEIGHT_WORDS) return FONT_WEIGHT_WORDS[key];
    const numeric = asNumber(key);
    if (numeric !== undefined) return clamp(Math.round(numeric), 1, 1000);
  }
  return undefined;
}

const LINE_HEIGHT_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%|em)?$/;

export function normalizeLineHeight(raw: unknown): LineHeight | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const token = raw.trim().toLowerCase();
  if (!token || token === "normal" || token === "auto") return undefined;
  const match = LINE_HEIGHT_RE.exec(token);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  if (match[2] === "px") return `${Math.round(value * 100) / 100}px` as LineHeight;
  if (match[2] === "%") return Math.round((value / 100) * 100) / 100;
  return Math.round(value * 100) / 100;
}

const LETTER_SPACING_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))(px|%|em)?$/;

export function normalizeLetterSpacing(raw: unknown): LetterSpacing | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : undefined;
  if (typeof raw !== "string") return undefined;
  const token = raw.trim().toLowerCase();
  if (!token || token === "normal") return undefined;
  const match = LETTER_SPACING_RE.exec(token);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  if (match[2] === "em") return `${Math.round(value * 100) / 100}em` as LetterSpacing;
  if (match[2] === "%") return `${Math.round((value / 100) * 100) / 100}em` as LetterSpacing;
  return Math.round(value * 100) / 100;
}

const FILTER_BOUNDS: Record<string, [number, number]> = {
  brightness: [0, Infinity],
  contrast: [0, Infinity],
  saturation: [0, Infinity],
  grayscale: [0, 1],
  invert: [0, 1],
  exposure: [-5, 5],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1]
};

export function normalizeColorFilter(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[],
  kind: RepairKind = "paint"
): ColorFilter | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out: ColorFilter = {};
  for (const [key, [min, max]] of Object.entries(FILTER_BOUNDS)) {
    const v = asNumber((raw as Record<string, unknown>)[key]);
    if (v === undefined) continue;
    const bounded = clamp(v, min, max);
    if (bounded !== v && path && repairs) {
      const range = Number.isFinite(max) ? `${min}..${max}` : `${min} and up`;
      repairs.push({
        kind,
        path: `${path}/${key}`,
        severity: "info",
        message: `${key} ${v} is outside ${range}; stored as ${bounded}, which is what it would have painted as anyway`
      });
    }
    (out as Record<string, number>)[key] = bounded;
  }
  const hue = asNumber((raw as any).hueRotate ?? (raw as any).hue);
  if (hue !== undefined) out.hueRotate = hue;
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseTextStyleFields(
  style: Record<string, unknown>,
  options: { keepEmptyDecoration?: boolean; allowEmptyDecoration?: boolean } = {}
): Partial<TextStyle> {
  const out: Partial<TextStyle> = {};
  if (typeof style.fontFamily === "string" && style.fontFamily) out.fontFamily = style.fontFamily;
  const size = pxLength(style.fontSize ?? style.size);
  if (size !== undefined && size > 0) out.fontSize = Math.min(MAX_FONT_SIZE, Math.max(1, size));
  const weight = normalizeFontWeight(style.fontWeight ?? style.weight);
  if (weight !== undefined) out.fontWeight = weight;
  const fontStyle = typeof style.fontStyle === "string" ? canonicalKey(style.fontStyle) : undefined;
  if (fontStyle && ["normal", "italic"].includes(fontStyle)) {
    out.fontStyle = fontStyle as TextStyle["fontStyle"];
  }
  const numeric = typeof style.fontVariantNumeric === "string" ? canonicalKey(style.fontVariantNumeric) : undefined;
  if (numeric && ["normal", "tabular-nums"].includes(numeric)) {
    out.fontVariantNumeric = numeric as TextStyle["fontVariantNumeric"];
  }
  const lineHeight = normalizeLineHeight(style.lineHeight);
  if (lineHeight !== undefined) out.lineHeight = lineHeight;
  const letterSpacing = normalizeLetterSpacing(style.letterSpacing);
  if (letterSpacing !== undefined) out.letterSpacing = letterSpacing;
  const align = typeof style.align === "string" ? ALIGN_ALIASES[canonicalKey(style.align)] : undefined;
  if (align) out.align = align;
  const vAlign =
    typeof style.verticalAlign === "string" ? VERTICAL_ALIGN_ALIASES[canonicalKey(style.verticalAlign)] : undefined;
  if (vAlign) out.verticalAlign = vAlign;
  const color =
    (typeof style.color === "string" && style.color) ||
    (typeof style.fill === "string" && style.fill) ||
    (typeof style.textColor === "string" && style.textColor);
  if (color) out.color = color;
  const textDecoration = normalizeTextDecoration(
    style.textDecoration,
    options.keepEmptyDecoration ? { keepEmpty: true } : undefined
  );
  if (textDecoration) out.textDecoration = textDecoration;
  else if (options.allowEmptyDecoration && Array.isArray(style.textDecoration) && style.textDecoration.length === 0) {
    out.textDecoration = [];
  }
  const textTransform = typeof style.textTransform === "string" ? canonicalKey(style.textTransform) : undefined;
  if (textTransform && ["none", "uppercase", "lowercase", "capitalize"].includes(textTransform)) {
    out.textTransform = textTransform as TextStyle["textTransform"];
  }
  const maxLines = asNumber(style.maxLines);
  if (maxLines !== undefined && maxLines >= 1) out.maxLines = Math.floor(maxLines);
  const textOverflow = typeof style.textOverflow === "string" ? canonicalKey(style.textOverflow) : undefined;
  if (textOverflow && ["clip", "ellipsis"].includes(textOverflow)) {
    out.textOverflow = textOverflow as TextStyle["textOverflow"];
  }
  if (typeof style.textShadow === "string" && style.textShadow.trim()) {
    out.textShadow = style.textShadow.trim();
  }
  if (isPlainObject(style.tokenBindings)) {
    out.tokenBindings = style.tokenBindings as Record<string, string>;
  }
  return out;
}

export function normalizeTextStyle(
  raw: unknown,
  el: Record<string, unknown>,
  path?: string,
  repairs?: NormalizationRepair[]
): TextStyle {
  const style = canonicalizeStyleKeys(isPlainObject(raw) ? raw : {}, path, repairs);
  const fontUnit = lengthUnit(style.fontSize ?? style.size);
  if (fontUnit && fontUnit !== "px" && fontUnit !== "") {
    repairs?.push({
      kind: "text",
      path: `${path ?? ""}/style/fontSize`,
      message: `fontSize ${JSON.stringify(style.fontSize ?? style.size)} carries "${fontUnit}"; fontSize is a px length and ${fontUnit} is not resolved here, so it fell back to the default 24`
    });
  }
  const fields = parseTextStyleFields(style);
  const textOverflowRaw = typeof style.textOverflow === "string" ? canonicalKey(style.textOverflow) : undefined;
  if (repairs && textOverflowRaw !== undefined) {
    if (!["clip", "ellipsis"].includes(textOverflowRaw)) {
      repairs.push({
        kind: "dropped-property",
        path: `${path ?? ""}/style/textOverflow`,
        message: `textOverflow "${textOverflowRaw}" is not one of clip | ellipsis; ignored`
      });
    } else if (fields.maxLines === undefined) {
      repairs.push({
        kind: "dropped-property",
        path: `${path ?? ""}/style/textOverflow`,
        message: `textOverflow "${textOverflowRaw}" needs a line count to clamp (maxLines); ignored`
      });
    }
  }
  if (fields.maxLines === undefined) delete fields.textOverflow;

  const color =
    fields.color ||
    (typeof el.color === "string" && el.color) ||
    (typeof el.textColor === "string" && el.textColor) ||
    "#000000";

  return {
    ...fields,
    fontFamily: fields.fontFamily || DEFAULT_FONT_FAMILY,
    fontSize: fields.fontSize ?? DEFAULT_FONT_SIZE,
    color
  };
}

export function normalizePartialTextStyle(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[]
): Partial<TextStyle> | undefined {
  if (!isPlainObject(raw)) return undefined;
  const out = parseTextStyleFields(canonicalizeStyleKeys(raw, path, repairs), { allowEmptyDecoration: true });
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeSpanStyle(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[]
): TextSpan["style"] | undefined {
  if (!isPlainObject(raw)) return undefined;
  const rawStyle = { ...(raw as Record<string, unknown>) };
  if (Object.prototype.hasOwnProperty.call(rawStyle, "tokenId")) {
    delete rawStyle.tokenId;
    repairs?.push({
      kind: "dropped-property",
      path: `${path ?? ""}/style/tokenId`,
      message:
        "span tokenId is unsupported: run colour is literal; bind a colour token on the text element's fills[].tokenId"
    });
  }
  const parsed = parseTextStyleFields(canonicalizeStyleKeys(rawStyle, path, repairs), { keepEmptyDecoration: true });
  const out: NonNullable<TextSpan["style"]> = {};
  if (parsed.fontFamily !== undefined) out.fontFamily = parsed.fontFamily;
  if (parsed.fontSize !== undefined) out.fontSize = parsed.fontSize;
  if (parsed.fontWeight !== undefined) out.fontWeight = parsed.fontWeight;
  if (parsed.fontStyle !== undefined) out.fontStyle = parsed.fontStyle;
  if (parsed.color !== undefined) out.color = parsed.color;
  if (parsed.letterSpacing !== undefined) out.letterSpacing = parsed.letterSpacing;
  if (parsed.textDecoration !== undefined) out.textDecoration = parsed.textDecoration;
  return Object.keys(out).length > 0 ? out : undefined;
}

const normalizeNewlines = (text: string): string => text.replace(/\r\n?/g, "\n");

export function normalizeTextSpans(
  rawSpans: unknown,
  rawContent: string,
  path?: string,
  repairs?: NormalizationRepair[]
): { content: string; spans?: TextSpan[] } {
  const content = normalizeNewlines(rawContent);
  if (Array.isArray(rawSpans) && rawSpans.length > 0) {
    const validSpans: TextSpan[] = [];
    rawSpans.forEach((item, index) => {
      const itemPath = `${path ?? ""}/spans/${index}`;
      if (typeof item === "string") {
        validSpans.push({ text: normalizeNewlines(item) });
        return;
      }
      if (!isPlainObject(item) || typeof (item as any).text !== "string") {
        repairs?.push({
          kind: "dropped-property",
          path: itemPath,
          message: "span is not an object with a text string; dropped"
        });
        return;
      }
      const text = normalizeNewlines((item as any).text as string);
      for (const key of Object.keys(item)) {
        if (key === "text" || key === "style") continue;
        repairs?.push({
          kind: "dropped-property",
          path: `${itemPath}/${key}`,
          message:
            key === "tokenId"
              ? "span tokenId is unsupported: run colour is literal; bind a colour token on the text element's fills[].tokenId"
              : key === "color"
                ? 'span property "color" is unsupported; write style.color'
                : `span property "${key}" is unsupported; only "text" and "style" are read`
        });
      }
      const rawStyle = (item as any).style;
      let style: TextSpan["style"] | undefined;
      if (rawStyle === undefined) {
        style = undefined;
      } else if (isPlainObject(rawStyle)) {
        style = normalizeSpanStyle(rawStyle, itemPath, repairs);
      } else {
        repairs?.push({
          kind: "dropped-property",
          path: `${itemPath}/style`,
          message:
            typeof rawStyle === "string"
              ? 'span style must be an object, not a CSS declaration string; write style: { color: "…" }'
              : "span style must be an object; dropped"
        });
      }
      validSpans.push(style ? { text, style } : { text });
    });
    if (validSpans.length > 0) {
      const fullContent = validSpans.map((s) => s.text).join("");
      return { content: fullContent, spans: validSpans };
    }
  }

  return { content };
}

export type SizingAxis = "width" | "height";

export function sizeModeFrom(raw: unknown, axis: SizingAxis): SizeMode | undefined {
  if (typeof raw !== "string" && typeof raw !== "boolean") return undefined;
  const mode = SIZE_MODE_ALIASES[canonicalKey(String(raw))];
  if (!mode) return undefined;
  return mode === "max-content" && axis === "height" ? "fit-content" : mode;
}

const BOUND_KEYS = ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const;
const BOUND_CANONICAL = new Set((BOUND_KEYS as readonly string[]).map(canonicalKey));
const isBoundKey = (key: string): boolean => BOUND_CANONICAL.has(canonicalKey(key));

const BOUND_VARIANTS: Record<typeof BOUND_KEYS[number], readonly string[]> = {
  minWidth: ["minWidth", "min-width"],
  maxWidth: ["maxWidth", "max-width"],
  minHeight: ["minHeight", "min-height"],
  maxHeight: ["maxHeight", "max-height"]
};

const DYNAMIC_SIZING_KEYS = new Set([
  "widthExpr",
  "heightExpr",
  "minWidthExpr",
  "maxWidthExpr",
  "minHeightExpr",
  "maxHeightExpr"
]);

export function parseBoundLength(value: unknown): { px?: number; expr?: string } | undefined {
  const n = pxLength(value);
  if (n !== undefined && Number.isFinite(n) && n >= 0) {
    return { px: Math.round(n * 100) / 100 };
  }
  const dyn = parseDynamicLength(value);
  if (!dyn) return undefined;
  if (!dyn.hasPercent && dyn.constantPx !== undefined) {
    return { px: Math.round(dyn.constantPx * 100) / 100 };
  }
  return dyn.expr ? { expr: dyn.expr } : undefined;
}

export function normalizeElementSizing(
  rawInput: unknown,
  path: string,
  repairs: NormalizationRepair[]
): ElementSizing | undefined {
  const raw = rawInput;
  if (!isPlainObject(raw)) {

    if (typeof rawInput === "string" ? rawInput.trim() !== "" : rawInput != null) {
      repairs.push({
        kind: "sizing",
        path: `${path}/sizing`,
        message:
          typeof rawInput === "string"
            ? `sizing ${JSON.stringify(rawInput)} is not a sizing mode; expected an object like {"width":"max-content","height":"fit-content"} (string modes are not accepted here — set width / height directly instead)`
            : `sizing ${JSON.stringify(rawInput)} is not a sizing mode; expected an object of width/height modes such as {"width":"max-content","height":"fit-content"}`
      });
    }
    return undefined;
  }

  const out: ElementSizing = {};
  const record = out as Record<string, unknown>;
  for (const key of DYNAMIC_SIZING_KEYS) {
    const val = raw[key];
    if (val === undefined) continue;
    if (typeof val === "string" && val.trim()) {
      record[key] = val.trim();
    }
  }

  const set = (axis: SizingAxis, mode: SizeMode | undefined) => {
    if (!mode) return;
    if (axis === "width") out.width = mode;
    else if (mode !== "max-content") out.height = mode;
  };

  const bound = (key: typeof BOUND_KEYS[number], value: unknown): void => {
    const parsed = parseBoundLength(value);
    if (!parsed) {
      const unit = lengthUnit(value);
      repairs.push({
        kind: "sizing",
        path: `${path}/sizing/${key}`,
        message: `${JSON.stringify(value)} is not a px length or % expression${unit && unit !== "px" ? ` (carries "${unit}")` : ""}`
      });
      return;
    }
    if (parsed.expr !== undefined) {
      record[`${key}Expr`] = parsed.expr;
      delete record[key];
    } else if (parsed.px !== undefined) {
      record[key] = parsed.px;
      delete record[`${key}Expr`];
    }
  };
  for (const key of BOUND_KEYS) {
    for (const variant of BOUND_VARIANTS[key]) {
      if (raw[variant] !== undefined) {
        bound(key, raw[variant]);
        break;
      }
    }
  }

  if (raw.width !== undefined || raw.height !== undefined) {
    for (const axis of ["width", "height"] as const) {
      const raw_ = raw[axis];
      if (raw_ === undefined) continue;
      const mode = sizeModeFrom(raw_, axis);
      if (mode) {
        set(axis, mode);
        continue;
      }
      repairs.push({
        kind: "sizing",
        path: `${path}/sizing/${axis}`,
        message: `not a sizing mode (${WIDTH_SIZING_MODES.join("/")}); a pixel size goes in the element's own ${axis} — write "${axis}": ${JSON.stringify(raw_)} instead of sizing.${axis}`
      });
    }
    for (const key of Object.keys(raw)) {
      if (key !== "width" && key !== "height" && !isBoundKey(key) && !DYNAMIC_SIZING_KEYS.has(key)) {
        repairs.push({
          kind: "sizing",
          path: `${path}/sizing/${key}`,
          message: `unknown sizing key "${key}" (expected width/height)`
        });
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

