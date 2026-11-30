import type { CornerRadius, ElementSizing, Stroke, StrokeSide, StrokeSideWeights } from "../types";
import { DEFAULT_DASH } from "../constants";
import { topLayer } from "../paint-stack";
import {
  collapseCorners,
  cornerRadiusEqual,
  parseDynamicLength,
  resolveDynamicBorderRadius,
  splitTopLevelWhitespace,
  type ResolvedBorderRadiusSpec
} from "../length-expr";
import { asNumber, canonicalKey, isPlainObject, lengthUnit, pxLength, NormalizationRepair } from "./shared";
import { expandFourSides } from "./auto-layout";
import { normalizePaint } from "./paint";

function parseBorderWidthShorthand(raw: unknown): StrokeSideWeights | undefined {
  if (typeof raw !== "string") return undefined;
  const parts = splitTopLevelWhitespace(raw.trim());
  if (parts.length < 2 || parts.length > 4) return undefined;
  const nums = parts.map((p) => pxLength(p));
  if (nums.some((n) => n === undefined || n < 0)) return undefined;
  const [top, right, bottom, left] = expandFourSides(nums as number[]);
  return { top, right, bottom, left };
}

const LINE_CAPS: readonly string[] = ["butt", "round", "square"];
const LINE_JOINS: readonly string[] = ["miter", "round", "bevel"];

const BORDER_STYLES: readonly string[] = [
  "none", "hidden", "dotted", "dashed", "solid", "double", "groove", "ridge", "inset", "outset"
];

const DECORATIVE_BORDER_STYLES: readonly string[] = [
  "double", "groove", "ridge", "inset", "outset"
];

const BORDER_SPELLINGS: ReadonlySet<string> = new Set([
  "border", "border-color", "border-width", "border-style",
  "border-top", "border-right", "border-bottom", "border-left",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style"
]);

const SIDE_NAMES = ["top", "right", "bottom", "left"] as const;
type SideName = (typeof SIDE_NAMES)[number];
const sideCap = (side: SideName): string => side[0].toUpperCase() + side.slice(1);
const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

function normalizeStrokeStyle(
  styleRaw: string | undefined,
  onDecorative?: (styleName: string) => void
): { style: NonNullable<Stroke["style"]>; none: boolean } {
  const styleName = styleRaw?.trim().toLowerCase();
  if (!styleName || styleName === "solid") return { style: "solid", none: false };
  if (styleName === "none" || styleName === "hidden") return { style: "solid", none: true };
  if (styleName === "dotted") return { style: "dotted", none: false };
  if (styleName === "dashed") return { style: "dashed", none: false };
  if (DECORATIVE_BORDER_STYLES.includes(styleName)) onDecorative?.(styleName);
  return { style: "dashed", none: false };
}

const OPEN_STROKE_TYPES: ReadonlySet<string> = new Set(["path", "line", "arrow"]);

const sitsInsideBox = (type: unknown): boolean =>
  typeof type === "string" && type.trim() !== "" && !OPEN_STROKE_TYPES.has(type.trim().toLowerCase());

export function parseBorderShorthand(raw: string): { width?: number; style?: string; color?: string; none?: boolean } | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const out: { width?: number; style?: string; color?: string; none?: boolean } = {};
  for (const token of splitTopLevelWhitespace(text)) {
    const lower = token.toLowerCase();
    if (!out.style && BORDER_STYLES.includes(lower)) {
      out.style = lower;
      if (lower === "none" || lower === "hidden") out.none = true;
      continue;
    }
    const px = pxLength(token);
    if (px !== undefined && out.width === undefined) {
      out.width = px;
      continue;
    }
    if (out.color === undefined) out.color = token;
  }
  if (out.width === undefined && out.style === undefined && out.color === undefined) return undefined;
  return out;
}

function normalizeDashArray(raw: unknown): number[] | undefined {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[\s,]+/).filter(Boolean)
      : undefined;
  if (!list || list.length === 0) return undefined;
  const out: number[] = [];
  for (const v of list) {
    const n = asNumber(v);
    if (n === undefined || !Number.isFinite(n) || n < 0) continue;
    out.push(n);
  }
  return out.length > 0 ? out : undefined;
}

function radiusToken(token: string, reference: number): number | undefined {
  const text = token.trim();
  const percent = text.match(/^(\d+(?:\.\d+)?)%$/);
  if (percent) {
    if (!(reference > 0)) return undefined;
    return (Number(percent[1]) / 100) * reference;
  }
  const n = pxLength(text);
  return n !== undefined && n >= 0 ? n : undefined;
}

export function parseRadiusString(
  raw: string,
  box?: { width: number; height: number }
): CornerRadius | undefined {
  const parts = raw.trim().split(/[\s/]+/).filter(Boolean);
  if (parts.length < 1 || parts.length > 4) return undefined;
  const reference = box ? Math.min(box.width, box.height) : 0;
  const values = parts.map((p) => radiusToken(p, reference));
  if (values.some((v) => v === undefined)) return undefined;
  const [a, b, c, d] = values as number[];
  const corners: [number, number, number, number] =
    parts.length === 1 ? [a, a, a, a]
      : parts.length === 2 ? [a, b, a, b]
        : parts.length === 3 ? [a, b, c, b]
          : [a, b, c, d];
  return corners.every((v) => v === corners[0]) ? Math.max(0, corners[0]) : corners;
}

const CORNER_LONGHANDS = [
  ["border-top-left-radius", "topLeft"],
  ["border-top-right-radius", "topRight"],
  ["border-bottom-right-radius", "bottomRight"],
  ["border-bottom-left-radius", "bottomLeft"]
] as const;

const asFourCorners = (v: unknown): readonly [number, number, number, number] | undefined => {
  const parsed = typeof v === "string" ? parseRadiusString(v) : v;
  if (typeof parsed === "number" && Number.isFinite(parsed)) return [parsed, parsed, parsed, parsed];
  if (Array.isArray(parsed) && parsed.length === 4 && parsed.every((n) => typeof n === "number")) {
    return parsed as [number, number, number, number];
  }
  return undefined;
};

export function cornerRadiusInput(el: Record<string, unknown>): unknown {
  const shorthand = el.borderRadius ?? el["border-radius"];
  const named: Record<string, unknown> = {};
  let anyCorner = false;
  for (const [key, corner] of CORNER_LONGHANDS) {
    if (el[key] !== undefined) {
      named[corner] = el[key];
      anyCorner = true;
    }
  }
  if (!anyCorner) return shorthand;
  const spread = asFourCorners(shorthand);
  const out: Record<string, unknown> = {};
  CORNER_LONGHANDS.forEach(([, corner], index) => {
    out[corner] = named[corner] !== undefined ? named[corner] : spread?.[index] ?? 0;
  });
  return out;
}

const firstUnit = (value: unknown, depth = 0): string | undefined => {
  if (depth > 4) return undefined;
  if (typeof value === "string") {
    const unit = lengthUnit(value);
    return unit && unit !== "px" && unit !== "" ? unit : undefined;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const hit = firstUnit(entry, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  if (isPlainObject(value)) {
    for (const entry of Object.values(value)) {
      const hit = firstUnit(entry, depth + 1);
      if (hit) return hit;
    }
  }
  return undefined;
};

interface CornerExprToken {
  expr: string;
  hasPercent: boolean;
  constantPx?: number;
}

function parseSingleCornerValue(value: unknown, reportAsEmpty = false): CornerExprToken | undefined {
  if (value === undefined && reportAsEmpty) return { expr: "0", hasPercent: false, constantPx: 0 };
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return undefined;
    const v = Math.round(value * 100) / 100;
    return { expr: v === 0 ? "0" : `${v}px`, hasPercent: false, constantPx: v };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const dyn = parseDynamicLength(trimmed);
    if (dyn) {
      if (!dyn.hasPercent && dyn.constantPx !== undefined) {
        return {
          expr: dyn.constantPx === 0 ? "0" : `${dyn.constantPx}px`,
          hasPercent: false,
          constantPx: dyn.constantPx
        };
      }
      if (dyn.expr) return { expr: dyn.expr, hasPercent: true };
    }
    const px = pxLength(trimmed);
    if (px !== undefined && px >= 0) {
      const v = Math.round(px * 100) / 100;
      return { expr: v === 0 ? "0" : `${v}px`, hasPercent: false, constantPx: v };
    }
  }
  return undefined;
}

export function normalizeBorderRadiusSpec(
  raw: unknown,
  path?: string,
  repairs?: NormalizationRepair[],
  box?: { width: number; height: number }
): ResolvedBorderRadiusSpec | undefined {
  const reportCorners = (value: unknown): void => {
    if (!path || !repairs) return;
    const unit = firstUnit(value);
    repairs.push({
      kind: "element",
      path: `${path}/borderRadius`,
      message: `${JSON.stringify(value)} is not a corner length (${
        box ? "px, or a % of the box" : "px"
      }${unit ? `; it carries "${unit}"` : ""})`
    });
  };

  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return { radius: raw };
  if (typeof raw === "string" && raw.trim()) {
    const trimmed = raw.trim();
    const resolved = box
      ? resolveDynamicBorderRadius(trimmed, box)
      : trimmed.includes("%")
        ? undefined
        : resolveDynamicBorderRadius(trimmed, { width: 0, height: 0 });
    if (resolved !== undefined) return resolved;
    if (path && repairs) {
      repairs.push({
        kind: "element",
        path: `${path}/borderRadius`,
        message: `borderRadius ${JSON.stringify(raw)} is not a valid CSS length (px number${box ? " or %" : ""}); dropped`
      });
    }
    return undefined;
  }

  const evalCornerTokens = (tokens: readonly [CornerExprToken, CornerExprToken, CornerExprToken, CornerExprToken]): ResolvedBorderRadiusSpec | undefined => {
    const hasPercent = tokens.some((t) => t.hasPercent);
    if (hasPercent && !box) return undefined;
    const targetBox = box ?? { width: 0, height: 0 };
    const exprStr = tokens.every((t) => t.expr === tokens[0].expr)
      ? tokens[0].expr
      : tokens.map((t) => t.expr).join(" ");
    if (!hasPercent) {
      const nums = tokens.map((t) => Math.max(0, t.constantPx ?? 0)) as [number, number, number, number];
      return { radius: collapseCorners(nums) };
    }
    const evalCorner = (tok: CornerExprToken, w: number, h: number): [number, number] => {
      if (!tok.hasPercent && tok.constantPx !== undefined) {
        const v = Math.max(0, tok.constantPx);
        return [v, v];
      }
      const xRes = resolveDynamicBorderRadius(tok.expr, { width: w, height: h });
      if (!xRes) return [0, 0];
      const rx = Array.isArray(xRes.radius) ? xRes.radius[0] : xRes.radius;
      const ry = xRes.radiusY !== undefined ? (Array.isArray(xRes.radiusY) ? xRes.radiusY[0] : xRes.radiusY) : rx;
      return [rx, ry];
    };
    const pairs = tokens.map((t) => evalCorner(t, targetBox.width, targetBox.height));
    const rx = collapseCorners([pairs[0][0], pairs[1][0], pairs[2][0], pairs[3][0]]);
    const ry = collapseCorners([pairs[0][1], pairs[1][1], pairs[2][1], pairs[3][1]]);
    return {
      radius: rx,
      ...(cornerRadiusEqual(rx, ry) ? {} : { radiusY: ry }),
      expr: exprStr
    };
  };

  if (Array.isArray(raw) && raw.length === 4) {
    const tokens = raw.map((r) => parseSingleCornerValue(r));
    if (tokens.some((t) => !t)) {
      reportCorners(raw);
      return undefined;
    }
    const spec = evalCornerTokens(tokens as [CornerExprToken, CornerExprToken, CornerExprToken, CornerExprToken]);
    if (!spec) reportCorners(raw);
    return spec;
  }

  if (isPlainObject(raw)) {
    if (raw.all !== undefined) {
      const all = parseSingleCornerValue(raw.all);
      if (!all) {
        reportCorners(raw.all);
        return undefined;
      }
      const spec = evalCornerTokens([all, all, all, all]);
      if (!spec) reportCorners(raw.all);
      return spec;
    }
    const entries = [
      raw.topLeft ?? raw.tl,
      raw.topRight ?? raw.tr,
      raw.bottomRight ?? raw.br,
      raw.bottomLeft ?? raw.bl
    ];
    const parsed = entries.map((v) => parseSingleCornerValue(v, true));
    if (parsed.some((t) => !t)) {
      reportCorners(raw);
      return undefined;
    }
    const spec = evalCornerTokens(parsed as [CornerExprToken, CornerExprToken, CornerExprToken, CornerExprToken]);
    if (!spec) reportCorners(raw);
    return spec;
  }

  if (raw !== undefined) {
    const present = isPlainObject(raw) ? Object.keys(raw).length : 1;
    if (present > 0 && path && repairs) {
      repairs.push({
        kind: "element",
        path: `${path}/borderRadius`,
        message: `borderRadius ${JSON.stringify(raw)} is not a number, a 4-value array, an object or a CSS string; dropped`
      });
    }
  }
  return undefined;
}

export function applyNormalizedBorderRadius(
  el: Record<string, unknown>,
  base: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[],
  box: { width: number; height: number }
): void {
  const spec = normalizeBorderRadiusSpec(cornerRadiusInput(el), path, repairs, box);
  if (!spec) return;
  base.borderRadius = spec.radius;
  if (spec.radiusY !== undefined) base.borderRadiusY = spec.radiusY;
  if (spec.expr !== undefined) base.borderRadiusExpr = spec.expr;
}

interface ParsedBorderSide {
  side: SideName;
  sh?: ReturnType<typeof parseBorderShorthand>;
  shObj?: Record<string, unknown>;
  shTokenId?: string;
  color?: string;
  style?: string;
  longWidth?: unknown;
}

function readBorderSides(
  el: Record<string, unknown>,
  rawSides?: Record<string, unknown>
): ParsedBorderSide[] {
  return SIDE_NAMES.map((side) => {
    const cap = sideCap(side);
    const shVal = el[`border-${side}`] ?? el[`border${cap}`];
    const sh = typeof shVal === "string" ? parseBorderShorthand(shVal) : undefined;
    const shObj = isPlainObject(shVal) ? shVal : sh;
    const shTokenId =
      isPlainObject(shVal) && typeof shVal.tokenId === "string" && shVal.tokenId.trim()
        ? shVal.tokenId.trim()
        : undefined;
    const color =
      nonEmptyString(el[`border${cap}Color`] ?? el[`border-${side}-color`]) ?? nonEmptyString(shObj?.color);
    const style =
      nonEmptyString(el[`border${cap}Style`] ?? el[`border-${side}-style`]) ??
      (sh?.none ? "none" : nonEmptyString(shObj?.style));
    const longWidth =
      rawSides?.[side] ?? el[`border${cap}Width`] ?? el[`border-${side}-width`];
    return { side, sh, shObj, shTokenId, color, style, longWidth };
  });
}

function parseSidePx(
  value: unknown,
  side: string,
  path?: string,
  repairs?: NormalizationRepair[]
): number | undefined {
  if (value === undefined) return undefined;
  const n = pxLength(value);
  if (n === undefined && path && repairs) {
    const unit = lengthUnit(value);
    repairs.push({
      kind: "stroke",
      path: `${path}/border-${side}-width`,
      message: `border-${side}-width ${JSON.stringify(value)} is not a px length${
        unit ? ` (it carries "${unit}")` : ""
      }; dropped`
    });
  }
  return n;
}

export function normalizeStroke(
  raw: unknown,
  el: Record<string, unknown>,
  path?: string,
  repairs?: NormalizationRepair[]
): Stroke | undefined {
  const direct = isPlainObject(raw) ? raw : typeof raw === "string" ? { color: raw } : undefined;

  const border = el.border;
  const borderShorthand = typeof border === "string" ? parseBorderShorthand(border) : undefined;
  const borderObj = isPlainObject(border) ? border : borderShorthand;

  if (borderShorthand?.none && raw === undefined) return undefined;

  const rawSides = direct && isPlainObject(direct.sides) ? direct.sides : undefined;
  const parsedSides = readBorderSides(el, rawSides);

  const color =
    (direct && typeof direct.color === "string" && direct.color) ||
    (borderObj && typeof borderObj.color === "string" && borderObj.color) ||
    (typeof el.borderColor === "string" && el.borderColor) ||
    (typeof el["border-color"] === "string" && (el["border-color"] as string)) ||
    parsedSides.find((s) => s.color)?.color ||
    undefined;

  const widthRaw =
    (direct ? direct.width ?? direct.strokeWidth : undefined) ??
    (borderObj ? borderObj.width : undefined) ??
    el.borderWidth ?? el["border-width"] ?? el.strokeWidth;
  const multiSideWidths = parseBorderWidthShorthand(widthRaw);
  const width = multiSideWidths ? undefined : pxLength(widthRaw);
  if (widthRaw !== undefined && width === undefined && !multiSideWidths && path && repairs) {
    const unit = lengthUnit(widthRaw);
    repairs.push({
      kind: "stroke",
      path: `${path}/strokeWidth`,
      message: `stroke width ${JSON.stringify(widthRaw)} is not a px length${unit ? ` (it carries "${unit}")` : ""}; dropped`
    });
  }

  const [t, r, b, l] = parsedSides.map((s) =>
    s.sh?.none ? 0 : (parseSidePx(s.longWidth, s.side, path, repairs) ?? s.sh?.width)
  );

  let sides: StrokeSideWeights | undefined;
  if (t !== undefined || r !== undefined || b !== undefined || l !== undefined) {
    sides = {
      top: Math.max(0, t ?? multiSideWidths?.top ?? 0),
      right: Math.max(0, r ?? multiSideWidths?.right ?? 0),
      bottom: Math.max(0, b ?? multiSideWidths?.bottom ?? 0),
      left: Math.max(0, l ?? multiSideWidths?.left ?? 0)
    };
  } else if (multiSideWidths) {
    const allSame =
      multiSideWidths.top === multiSideWidths.right &&
      multiSideWidths.right === multiSideWidths.bottom &&
      multiSideWidths.bottom === multiSideWidths.left;
    if (!allSame) sides = multiSideWidths;
  }

  const uniformMultiWidth =
    multiSideWidths && !sides ? multiSideWidths.top : undefined;

  const authoredStyle =
    (borderObj && typeof borderObj.style === "string" ? borderObj.style : undefined) ||
    (typeof el.borderStyle === "string" ? el.borderStyle : undefined) ||
    (typeof el["border-style"] === "string" ? (el["border-style"] as string) : undefined) ||
    parsedSides.find((s) => s.style && s.style !== "none")?.style;

  if (authoredStyle?.trim().toLowerCase() === "none" && raw === undefined) return undefined;

  if (!color && width === undefined && !sides && authoredStyle === undefined && !direct?.paint) {
    return undefined;
  }

  const styleRaw =
    (direct && typeof direct.style === "string" ? direct.style : undefined) || authoredStyle;

  const { style } = normalizeStrokeStyle(styleRaw, (decorative) => {
    if (path && repairs) {
      repairs.push({
        kind: "stroke",
        path: `${path}/border-style`,
        message: `border-style "${decorative}" has no DSL spelling; drawn as dashed`
      });
    }
  });
  const declaredAlign = direct && typeof direct.align === "string" && ["inside", "center", "outside"].includes(direct.align)
    ? (direct.align as "inside" | "center" | "outside")
    : undefined;

  const fromCssBorder = Object.keys(el).some((key) => BORDER_SPELLINGS.has(canonicalKey(key)));
  const align =
    declaredAlign ??
    (direct === undefined && fromCssBorder && sitsInsideBox(el.type) ? "inside" : undefined);
  const enabled = direct && typeof direct.enabled === "boolean" ? direct.enabled : undefined;
  const opacity = direct && typeof direct.opacity === "number" ? direct.opacity : undefined;
  const paint =
    direct && isPlainObject(direct.paint)
      ? normalizePaint(direct.paint, path && `${path}/paint`, repairs)
      : undefined;

  const borderTokenId =
    isPlainObject(border) && typeof border.tokenId === "string" && border.tokenId.trim()
      ? border.tokenId.trim()
      : undefined;
  const tokenId =
    direct && typeof direct.tokenId === "string" && direct.tokenId ? direct.tokenId : borderTokenId;

  const cap = direct && typeof direct.cap === "string" && LINE_CAPS.includes(direct.cap)
    ? (direct.cap as Stroke["cap"])
    : undefined;
  const join = direct && typeof direct.join === "string" && LINE_JOINS.includes(direct.join)
    ? (direct.join as Stroke["join"])
    : undefined;
  const miterLimitRaw = asNumber(direct?.miterLimit);

  const miterLimit = miterLimitRaw !== undefined ? Math.max(1, miterLimitRaw) : undefined;
  const dashArray = normalizeDashArray(direct?.dashArray ?? direct?.dash);
  const dashOffsetRaw = asNumber(direct?.dashOffset);

  const sideMax = sides
    ? Math.max(sides.top ?? 0, sides.right ?? 0, sides.bottom ?? 0, sides.left ?? 0)
    : undefined;
  const rawSide = direct && typeof direct.side === "string" ? direct.side.toLowerCase() : undefined;
  const side = rawSide && ["all", "top", "right", "bottom", "left", "custom"].includes(rawSide)
    ? (rawSide as StrokeSide)
    : sides
      ? "custom"
      : undefined;

  const res: Stroke = {
    color: color || (paint?.type === "solid" ? paint.color : "#000000"),
    width: Math.max(0, width ?? uniformMultiWidth ?? sideMax ?? 1),
    style
  };
  if (align) res.align = align;
  if (enabled !== undefined) res.enabled = enabled;
  if (opacity !== undefined) res.opacity = opacity;
  if (paint) res.paint = paint;
  if (tokenId) res.tokenId = tokenId;
  if (side) res.side = side;
  if (sides) res.sides = sides;
  if (cap) res.cap = cap;
  if (join) res.join = join;
  if (miterLimit !== undefined) res.miterLimit = miterLimit;

  if (dashArray) res.dashArray = dashArray;
  else if (style === "dashed") res.dashArray = [...DEFAULT_DASH];
  if (dashOffsetRaw !== undefined) res.dashOffset = dashOffsetRaw;

  return res;
}

function normalizeElementBorders(
  el: Record<string, unknown>,
  path?: string,
  repairs?: NormalizationRepair[]
): Stroke[] | undefined {
  const parsedSideData = readBorderSides(el);
  if (!parsedSideData.some((s) => s.color !== undefined || s.style !== undefined)) {
    const fromElement = normalizeStroke(undefined, el, path, repairs);
    return fromElement ? [fromElement] : undefined;
  }

  const border = el.border;
  const borderShorthand = typeof border === "string" ? parseBorderShorthand(border) : undefined;
  const borderObj = isPlainObject(border) ? border : borderShorthand;
  const borderTokenId =
    isPlainObject(border) && typeof border.tokenId === "string" && border.tokenId.trim()
      ? border.tokenId.trim()
      : undefined;

  const baseColor =
    nonEmptyString(borderObj?.color) ??
    nonEmptyString(el.borderColor) ??
    nonEmptyString(el["border-color"]);
  const baseStyleRaw =
    nonEmptyString(borderObj?.style) ??
    nonEmptyString(el.borderStyle) ??
    nonEmptyString(el["border-style"]);
  const baseStyleLower = baseStyleRaw?.trim().toLowerCase();
  const baseNone = Boolean(borderShorthand?.none || baseStyleLower === "none" || baseStyleLower === "hidden");

  const widthRaw = (borderObj ? borderObj.width : undefined) ?? el.borderWidth ?? el["border-width"] ?? el.strokeWidth;
  const multiSideWidths = parseBorderWidthShorthand(widthRaw);
  const baseWidth = multiSideWidths ? undefined : pxLength(widthRaw);

  if (widthRaw !== undefined && baseWidth === undefined && !multiSideWidths && path && repairs) {
    const unit = lengthUnit(widthRaw);
    repairs.push({
      kind: "stroke",
      path: `${path}/strokeWidth`,
      message: `stroke width ${JSON.stringify(widthRaw)} is not a px length${unit ? ` (it carries "${unit}")` : ""}; dropped`
    });
  }

  const hasBaseBorder = Boolean(baseColor || (baseStyleRaw && !baseNone) || borderObj || baseWidth !== undefined || multiSideWidths);
  const reportedDecorative = new Set<string>();
  const reportDecorative = (decorative: string) => {
    if (reportedDecorative.has(decorative)) return;
    reportedDecorative.add(decorative);
    if (path && repairs) {
      repairs.push({
        kind: "stroke",
        path: `${path}/border-style`,
        message: `border-style "${decorative}" has no DSL spelling; drawn as dashed`
      });
    }
  };

  interface ResolvedSide {
    side: SideName;
    width: number;
    color: string;
    style: NonNullable<Stroke["style"]>;
    none: boolean;
    tokenId?: string;
    authoredSideWeight: boolean;
  }

  const resolved: ResolvedSide[] = parsedSideData.map(({ side, sh, shObj, shTokenId, color: sideColor, style: sideStyle, longWidth }) => {
    const parsedLongWidth = parseSidePx(longWidth, side, path, repairs);
    const shWidth = sh?.none ? 0 : isPlainObject(shObj) ? pxLength(shObj.width) : sh?.width;
    const explicitSideW = sh?.none ? 0 : (parsedLongWidth ?? shWidth);
    const effectiveStyleRaw = sideStyle ?? (baseNone ? "none" : baseStyleRaw);
    const parsedStyle = normalizeStrokeStyle(effectiveStyleRaw, reportDecorative);
    const effWidth = parsedStyle.none
      ? 0
      : explicitSideW !== undefined
        ? Math.max(0, explicitSideW)
        : multiSideWidths?.[side] !== undefined
          ? Math.max(0, multiSideWidths[side]!)
          : baseWidth !== undefined
            ? Math.max(0, baseWidth)
            : hasBaseBorder || sideStyle !== undefined || sideColor !== undefined
              ? 1
              : 0;
    const color = sideColor ?? baseColor ?? "#000000";
    const tokenId = shTokenId ?? (!sideColor ? borderTokenId : undefined);
    return {
      side,
      width: effWidth,
      color,
      style: parsedStyle.style,
      none: parsedStyle.none,
      tokenId,
      authoredSideWeight: explicitSideW !== undefined
    };
  });

  const active = resolved.filter((r) => !r.none && r.width > 0);
  if (active.length === 0) return undefined;

  const align = sitsInsideBox(el.type) ? ("inside" as const) : undefined;
  const groupOrder: { color: string; style: NonNullable<Stroke["style"]>; tokenId?: string; sides: ResolvedSide[] }[] = [];
  for (const item of active) {
    const existing = groupOrder.find(
      (g) => g.color === item.color && g.style === item.style && g.tokenId === item.tokenId
    );
    if (existing) existing.sides.push(item);
    else groupOrder.push({ color: item.color, style: item.style, tokenId: item.tokenId, sides: [item] });
  }

  const makeStroke = (
    color: string,
    style: NonNullable<Stroke["style"]>,
    width: number,
    tokenId: string | undefined,
    extra: Partial<Stroke>
  ): Stroke => {
    const stroke: Stroke = {
      color,
      width,
      style,
      ...(align ? { align } : {}),
      ...(tokenId ? { tokenId } : {}),
      ...extra
    };
    if (style === "dashed") stroke.dashArray = [...DEFAULT_DASH];
    return stroke;
  };

  if (groupOrder.length === 1) {
    const g = groupOrder[0];
    const [topR, rightR, bottomR, leftR] = resolved;
    const allActive = active.length === 4;
    const sameWidth = resolved.every((r) => r.width === topR.width);
    const anyAuthoredWeights = resolved.some((r) => r.authoredSideWeight);
    if (allActive && sameWidth && !anyAuthoredWeights) {
      return [makeStroke(g.color, g.style, topR.width, g.tokenId, {})];
    }
    const maxW = Math.max(topR.width, rightR.width, bottomR.width, leftR.width);
    return [
      makeStroke(g.color, g.style, maxW, g.tokenId, {
        side: "custom",
        sides: { top: topR.width, right: rightR.width, bottom: bottomR.width, left: leftR.width }
      })
    ];
  }

  return groupOrder.map((g) => {
    const widthBySide = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const s of g.sides) widthBySide[s.side] = s.width;
    const maxW = Math.max(widthBySide.top, widthBySide.right, widthBySide.bottom, widthBySide.left);
    if (g.sides.length === 1) {
      return makeStroke(g.color, g.style, maxW, g.tokenId, { side: g.sides[0].side });
    }
    return makeStroke(g.color, g.style, maxW, g.tokenId, {
      side: "custom",
      sides: widthBySide
    });
  });
}

export function normalizeStrokes(
  el: Record<string, unknown>,
  path?: string,
  repairs?: NormalizationRepair[]
): Stroke[] | undefined {
  if (Array.isArray(el.strokes)) {
    if (el.strokes.length === 0) return [];
    const list: Stroke[] = [];
    el.strokes.forEach((item, index) => {

      const s = normalizeStroke(item, el, path && `${path}/strokes/${index}`, repairs);
      if (s) list.push(s);
    });
    return list.length > 0 ? list : undefined;
  }
  return normalizeElementBorders(el, path, repairs);
}
