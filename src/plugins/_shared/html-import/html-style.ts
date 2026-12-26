import type {
  BlendMode,
  ColorFilter,
  CornerRadius,
  Effect,
  ImagePaint,
  InnerShadowEffect,
  Paint,
  PaintStack,
  Overflow,
  Stroke,
  TextStyle
} from "../../../core/dsl/types";
import type { MissingPaint } from "./html-types";
import type { TokenLookup } from "./html-tokens";
import {
  backgroundImageUrls,
  backgroundLayers,
  isFullyTransparent,
  isPureTranslation,
  paintFromBackgroundImage,
  parseBoxShadows,
  parseCssColor,
  parseFilterValue,
  px,
  affineFromTransform,
  unrotateBox
} from "./css-values";

export type UnmappedSink = (property: string, value: string) => void;

export type TokenSource = TokenLookup | undefined;

export interface AssetLookup {
  assetId?: string;
  reason?: string;
  url?: string;
}

export type AssetResolver = (
  url: string,
  hint: { name: string; width: number; height: number }
) => AssetLookup;

export interface BorderWidths {
  top: number;
  right: number;
  bottom: number;
  left: number;
  uniform: boolean;
  color: string | null;
  opacity?: number;
}

export interface VisualStyle {
  fills?: PaintStack;
  textFills?: PaintStack;
  stroke?: Stroke;
  borderRadius?: CornerRadius;
  borderRadiusY?: CornerRadius;
  effects?: Effect[];
  adjust?: ColorFilter;
  opacity?: number;
  blendMode?: BlendMode;
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
  rotation?: number;
  skewX?: number;
  skewY?: number;
  visible?: boolean;
  maskPaint?: Paint;
  border: BorderWidths;
  tokenBindings?: Record<string, string>;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const round2 = (n: number): number => Math.round(n * 100) / 100;

function cssProperty(cs: CSSStyleDeclaration, name: string): string {
  const value = (cs as unknown as Record<string, string | undefined>)[name];
  return typeof value === "string" ? value : "";
}

function standaloneRotation(cs: CSSStyleDeclaration): number | undefined {
  const raw = cssProperty(cs, "rotate");
  if (!raw || raw === "none") return undefined;
  const trimmed = raw.trim();
  return /^-?[\d.]+deg$/.test(trimmed) ? Number.parseFloat(trimmed) : undefined;
}

function sideValue(cs: CSSStyleDeclaration, side: string, suffix: string): string {
  return cs.getPropertyValue(`border-${side}-${suffix}`) || (cs as unknown as Record<string, string>)[`border${cap(side)}${cap(suffix)}`] || "";
}

export function borderWidthsOf(cs: CSSStyleDeclaration): BorderWidths {
  const widths = SIDES.map((side) => {
    const style = sideValue(cs, side, "style");
    if (!style || style === "none" || style === "hidden") return 0;
    return Math.max(0, px(sideValue(cs, side, "width")) ?? 0);
  });
  const colours = SIDES.map((side) => parseCssColor(sideValue(cs, side, "color")));
  const drawn = widths.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0);
  const drawnWidths = drawn.map((i) => widths[i]);
  const drawnColours = drawn.map((i) => colours[i]);
  const sameColour = (a: (typeof drawnColours)[number], b: (typeof drawnColours)[number]): boolean =>
    (a?.color ?? null) === (b?.color ?? null) && (a?.opacity ?? 1) === (b?.opacity ?? 1);
  const first = drawnColours[0];
  return {
    top: widths[0],
    right: widths[1],
    bottom: widths[2],
    left: widths[3],
    uniform:
      drawn.length === SIDES.length &&
      drawnWidths.every((w) => Math.abs(w - drawnWidths[0]) < 1e-6) &&
      drawnColours.every((c) => sameColour(c, first)),
    color: first?.color ?? null,
    ...(first?.opacity !== undefined ? { opacity: first.opacity } : {})
  };
}

function borderStyleOf(cs: CSSStyleDeclaration, widths: number[], sink: UnmappedSink): Stroke["style"] {
  const styles = SIDES.map((side) => sideValue(cs, side, "style"));
  const drawn = SIDES.map((side, i) => (widths[i] > 0 ? i : -1)).filter((i) => i >= 0);
  const used = drawn.map((i) => styles[i]);
  if (new Set(used).size > 1) sink("border-style", used.join(" "));
  const first = used[0] ?? "solid";
  if (first === "dashed") return "dashed";
  if (first === "dotted") return "dotted";
  if (first === "inset" || first === "outset" || first === "groove" || first === "ridge") return "solid";
  if (first !== "solid") sink("border-style", first);
  return "solid";
}

function strokeTokenOf(cs: CSSStyleDeclaration, border: BorderWidths, tokens: TokenSource): string | undefined {
  if (!tokens || !border.color) return undefined;
  const widths = [border.top, border.right, border.bottom, border.left];
  const names = SIDES.map((side, i) =>
    widths[i] > 0 ? tokens.name([`border-${side}-color`, `border-${side}`, "border-color", "border"]) : undefined
  );
  const drawn = names.filter((name, i) => widths[i] > 0);
  if (drawn.length === 0 || drawn.some((name) => !name)) return undefined;
  if (new Set(drawn).size > 1) return undefined;
  const first = names.findIndex((name) => name !== undefined);
  return tokens.color([`border-${SIDES[first]}-color`, `border-${SIDES[first]}`, "border-color", "border"], border.color);
}

function strokeFrom(
  cs: CSSStyleDeclaration,
  border: BorderWidths,
  sink: UnmappedSink,
  tokens?: TokenSource
): Stroke | undefined {
  const widths = [border.top, border.right, border.bottom, border.left];
  if (widths.every((w) => w === 0)) return undefined;
  if (!border.color) return undefined;

  const style = borderStyleOf(cs, widths, sink);
  const tokenId = strokeTokenOf(cs, border, tokens);
  const opacity = border.opacity !== undefined ? { opacity: border.opacity } : {};

  if (border.uniform) {
    return {
      color: border.color,
      width: Math.max(...widths),
      align: "inside",
      style,
      ...opacity,
      ...(tokenId ? { tokenId } : {})
    };
  }

  const drawnColours = SIDES.map((side, i) => (widths[i] > 0 ? parseCssColor(sideValue(cs, side, "color")) : null)).filter(Boolean);
  const drawnKeys = new Set(drawnColours.map((c) => `${c!.color}|${c!.opacity ?? 1}`));
  if (drawnKeys.size > 1) {
    sink("border-color", SIDES.map((s) => sideValue(cs, s, "color")).join(" "));
  }
  return {
    color: border.color,
    width: Math.max(...widths),
    align: "inside",
    style,
    ...opacity,
    ...(tokenId ? { tokenId } : {}),
    side: "custom",
    sides: {
      ...(widths[0] > 0 ? { top: widths[0] } : {}),
      ...(widths[1] > 0 ? { right: widths[1] } : {}),
      ...(widths[2] > 0 ? { bottom: widths[2] } : {}),
      ...(widths[3] > 0 ? { left: widths[3] } : {})
    }
  };
}

function radiusLength(raw: string, basis: number): number | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return undefined;
  if (value.endsWith("%")) return (n / 100) * basis;
  return Math.max(0, n);
}

interface CornerRadii {
  x: CornerRadius;
  y?: CornerRadius;
}

function cornerRadiiOf(corners: readonly number[]): CornerRadius {
  if (corners.every((r) => Math.abs(r - corners[0]) < 1e-6)) return corners[0];
  return corners as [number, number, number, number];
}

function radiusFrom(
  cs: CSSStyleDeclaration,
  box: { width: number; height: number },
  sink: UnmappedSink
): CornerRadii | undefined {
  const keys = ["border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius"];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const key of keys) {
    const raw = cs.getPropertyValue(key).trim();
    if (!raw) {
      xs.push(0);
      ys.push(0);
      continue;
    }
    const parts = raw.split(/\s+/);
    const horizontal = radiusLength(parts[0], box.width);
    const vertical = parts.length > 1 ? radiusLength(parts[1], box.height) : radiusLength(parts[0], box.height);
    if (horizontal === undefined || vertical === undefined) {
      sink("border-radius", raw);
      return undefined;
    }
    xs.push(horizontal);
    ys.push(vertical);
  }
  if (xs.every((r) => r === 0) && ys.every((r) => r === 0)) return undefined;
  const x = cornerRadiiOf(xs);
  const y = cornerRadiiOf(ys);
  const same =
    typeof x === "number" && typeof y === "number"
      ? Math.abs(x - y) < 1e-6
      : JSON.stringify(x) === JSON.stringify(y);
  return same ? { x } : { x, y };
}

function effectsFrom(
  cs: CSSStyleDeclaration,
  filter: ReturnType<typeof parseFilterValue>,
  sink: UnmappedSink
): Effect[] {
  const out: Effect[] = [];
  for (const shadow of parseBoxShadows(cs.boxShadow)) {
    out.push({
      type: shadow.inset ? "inner-shadow" : "drop-shadow",
      color: shadow.color,
      offset: { x: shadow.offsetX, y: shadow.offsetY },
      blur: shadow.blur,
      ...(shadow.spread !== 0 ? { spread: shadow.spread } : {}),
      enabled: true
    });
  }
  for (const shadow of filter.shadows) {
    out.push({
      type: "drop-shadow",
      color: shadow.color,
      offset: { x: shadow.offsetX, y: shadow.offsetY },
      blur: shadow.blur,
      ...(shadow.spread !== 0 ? { spread: shadow.spread } : {}),
      enabled: true
    });
  }
  if (filter.blur !== undefined && filter.blur > 0) {
    out.push({ type: "layer-blur", blur: filter.blur, enabled: true });
  }
  for (const name of filter.unsupported) sink("filter", `${name}()`);

  const backdrop = cs.backdropFilter;
  if (backdrop && backdrop !== "none") {
    const parsed = parseFilterValue(backdrop);
    if (parsed.blur !== undefined && parsed.blur > 0) {
      out.push({ type: "backdrop-blur", blur: parsed.blur, enabled: true });
    }
    if (parsed.filter) sink("backdrop-filter", backdrop);
    for (const name of parsed.unsupported) sink("backdrop-filter", `${name}()`);
  }
  return out;
}

const FIT: Record<string, ImagePaint["fit"]> = {
  cover: "cover",
  contain: "contain",
  "100% 100%": "fill"
};

function isDefaultPosition(raw: string): boolean {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return true;
  if (parts[0] === "0%" || parts[0] === "left") return parts[1] === undefined || parts[1] === "0%" || parts[1] === "top";
  return false;
}

function urlPaint(
  url: string,
  cs: CSSStyleDeclaration,
  box: { width: number; height: number },
  sink: UnmappedSink,
  resolveAsset: AssetResolver | undefined,
  onMissing?: (url: string, paint: MissingPaint) => void
): ImagePaint | null {
  const fit = FIT[cs.backgroundSize] ?? "fill";
  const template: MissingPaint = { fit };
  const found = resolveAsset?.(url, { name: "background", width: box.width, height: box.height });
  if (!found?.assetId) {
    const pageUrl = found?.url ?? url;
    sink("background-image", found?.reason ? `${pageUrl} — ${found.reason}` : pageUrl);
    onMissing?.(pageUrl, template);
    return null;
  }
  if (!FIT[cs.backgroundSize]) sink("background-size", cs.backgroundSize);
  if (cs.backgroundRepeat !== "no-repeat") sink("background-repeat", cs.backgroundRepeat);
  if (!isDefaultPosition(cs.backgroundPosition)) sink("background-position", cs.backgroundPosition);
  return { type: "image", assetId: found.assetId, ...template };
}

function clipsBackgroundToText(cs: CSSStyleDeclaration): boolean {
  return cs.backgroundClip === "text" || cssProperty(cs, "webkitBackgroundClip") === "text";
}

function fillsFrom(
  cs: CSSStyleDeclaration,
  box: { width: number; height: number },
  sink: UnmappedSink,
  resolveAsset: AssetResolver | undefined,
  onMissing: ((url: string, paint: MissingPaint) => void) | undefined,
  tokens: TokenSource
): { fills?: PaintStack; textFills?: PaintStack } {
  const toText = clipsBackgroundToText(cs);
  const fills: Paint[] = [];
  const textFills: Paint[] = [];
  const stack = toText ? textFills : fills;

  const background = parseCssColor(cs.backgroundColor);
  if (background) {
    const tokenId = tokens?.color(["background-color", "background"], background.color);
    stack.push({
      type: "solid",
      color: background.color,
      ...(background.opacity !== undefined ? { opacity: background.opacity } : {}),
      ...(tokenId ? { tokenId } : {})
    });
  }

  const layers = backgroundLayers(cs.backgroundImage);
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const paint = paintFromBackgroundImage(layer, box.width, box.height);
    if (paint) {
      stack.push(paint);
      continue;
    }
    const urls = backgroundImageUrls(layer);
    if (urls.length > 0) {
      const paint = urlPaint(urls[urls.length - 1], cs, box, sink, resolveAsset, onMissing);
      if (paint) stack.push(paint);
    } else if (layer && layer !== "none") {
      sink("background-image", layer);
    }
  }

  return {
    fills: fills.length > 0 ? fills : undefined,
    textFills: textFills.length > 0 ? textFills : undefined
  };
}

function overflowFrom(cs: CSSStyleDeclaration): {
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
} {
  const map = (v: string): Overflow | undefined =>
    v === "hidden" || v === "clip" ? "hidden" : v === "auto" || v === "scroll" ? "auto" : v === "visible" ? "visible" : undefined;
  const x = map(cs.overflowX);
  const y = map(cs.overflowY);
  if (x === undefined || y === undefined || (x === "visible" && y === "visible")) return {};
  const fx = x === "visible" ? "hidden" : x;
  const fy = y === "visible" ? "hidden" : y;
  return fx === fy ? { overflow: fx } : { overflowX: fx, overflowY: fy };
}

export function visualStyleOf(
  cs: CSSStyleDeclaration,
  box: { width: number; height: number },
  sink: UnmappedSink,
  resolveAsset?: AssetResolver,
  onMissingImage?: (url: string, paint: MissingPaint) => void,
  tokens?: TokenSource
): VisualStyle {
  const border = borderWidthsOf(cs);
  const filter = parseFilterValue(cs.filter);
  const effects = effectsFrom(cs, filter, sink);
  const stroke = strokeFrom(cs, border, sink, tokens);
  const opacity = px(cs.opacity);

  const blendMode = cs.mixBlendMode && cs.mixBlendMode !== "normal" ? (cs.mixBlendMode as BlendMode) : undefined;

  const affine = cs.transform && cs.transform !== "none" ? affineFromTransform(cs.transform) : undefined;
  const spin = standaloneRotation(cs);

  let rotation: number | undefined;
  let skewX: number | undefined;
  let skewY: number | undefined;
  if (cs.transform && cs.transform !== "none") {
    if (affine && (affine.rotation || affine.skewX || affine.skewY)) {
      rotation = affine.rotation;
      skewX = affine.skewX;
      skewY = affine.skewY;
    } else if (!affine && !isPureTranslation(cs.transform)) {
      sink("transform", cs.transform);
    }
  }
  if (spin !== undefined) {
    rotation = (rotation ?? 0) + spin;
  }

  if (cs.clipPath && cs.clipPath !== "none") sink("clip-path", cs.clipPath);
  if (cs.isolation && cs.isolation !== "auto") sink("isolation", cs.isolation);

  const scaled = cssProperty(cs, "scale");
  if (scaled && scaled !== "none") {
    const axes = scaled.trim().split(/\s+/).map(Number.parseFloat);
    if (axes.some((n) => !Number.isFinite(n) || n !== 1)) sink("scale", scaled);
  }
  if (cs.outlineStyle && cs.outlineStyle !== "none" && (px(cs.outlineWidth) ?? 0) > 0) {
    sink("outline", `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`.trim());
  }
  const masked = cssProperty(cs, "maskImage") || cssProperty(cs, "webkitMaskImage");
  let maskPaint: Paint | undefined;
  if (masked && masked !== "none") {
    const layers = backgroundLayers(masked);
    const parsed = layers.length === 1 ? paintFromBackgroundImage(layers[0], box.width, box.height) : null;
    if (parsed) {
      maskPaint = parsed;
    } else {
      sink("mask-image", masked);
    }
  }
  if (cs.direction === "rtl") sink("direction", cs.direction);
  const columns = Number.parseFloat(cs.columnCount);
  if (Number.isFinite(columns) && columns > 1) sink("column-count", cs.columnCount);


  const style: VisualStyle = { border };
  const { fills, textFills } = fillsFrom(cs, box, sink, resolveAsset, onMissingImage, tokens);
  if (fills) style.fills = fills;
  if (textFills) style.textFills = textFills;
  if (stroke) style.stroke = stroke;
  const radius = radiusFrom(cs, box, sink);
  if (radius !== undefined) {
    style.borderRadius = radius.x;
    if (radius.y !== undefined) style.borderRadiusY = radius.y;
    if (typeof radius.x === "number" && tokens) {
      const tokenId = tokens.number(["border-radius", "border-top-left-radius"], radius.x);
      if (tokenId) style.tokenBindings = { ...style.tokenBindings, borderRadius: tokenId };
    }
  }

  const emptyBackground = cs.backgroundImage === "none" && parseCssColor(cs.backgroundColor) === null;
  if (!stroke && emptyBackground && effects.length === 1) {
    const ring = effects[0] as InnerShadowEffect;
    if (ring.type === "inner-shadow" && ring.offset.x === 0 && ring.offset.y === 0 && ring.blur === 0 && (ring.spread ?? 0) > 0) {
      style.stroke = {
        color: ring.color,
        width: ring.spread as number,
        align: "inside",
        style: "solid"
      };
      effects.length = 0;
    }
  }

  if (effects.length > 0) style.effects = effects;
  if (filter.filter) style.adjust = filter.filter;
  if (opacity !== undefined && opacity < 1) style.opacity = opacity;
  if (blendMode) style.blendMode = blendMode;
  Object.assign(style, overflowFrom(cs));
  if (rotation !== undefined && Math.abs(rotation) > 1e-6) style.rotation = round2(rotation);
  if (skewX !== undefined && Math.abs(skewX) > 1e-6) style.skewX = round2(skewX);
  if (skewY !== undefined && Math.abs(skewY) > 1e-6) style.skewY = round2(skewY);
  if (cs.visibility === "hidden" || cs.visibility === "collapse") style.visible = false;
  if (maskPaint) style.maskPaint = maskPaint;
  return style;
}

const ALIGN: Record<string, TextStyle["align"]> = {
  left: "left",
  start: "left",
  center: "center",
  right: "right",
  end: "right",
  justify: "justify"
};

export interface TextStyleResult {
  style: TextStyle;
  maxLines?: number;
  textOverflow?: TextStyle["textOverflow"];
  fills: Paint[];
  strokes?: Stroke[];
  tokenBindings?: Record<string, string>;
}

function textStrokeOf(cs: CSSStyleDeclaration, sink: UnmappedSink): Stroke[] | undefined {
  const read = (kebab: string, camel: string): string =>
    cssProperty(cs, camel) || cs.getPropertyValue(`-webkit-${kebab}`);
  const shorthand = read("text-stroke", "webkitTextStroke").trim();
  const match = shorthand ? /^([\d.]+)px\s+(.+)$/.exec(shorthand) : null;
  const width = match ? Number(match[1]) : px(read("text-stroke-width", "webkitTextStrokeWidth"));
  if (width === undefined || !(width > 0)) return undefined;
  const colour = (match ? match[2] : read("text-stroke-color", "webkitTextStrokeColor")).trim();
  const paint = parseCssColor(colour);
  if (!paint) {
    if (!isFullyTransparent(colour)) sink("-webkit-text-stroke-color", colour);
    return undefined;
  }
  return [{ color: paint.color, width, ...(paint.opacity !== undefined ? { opacity: paint.opacity } : {}) }];
}

export function textStyleOf(
  cs: CSSStyleDeclaration,
  sink: UnmappedSink,
  clippedTextFills?: PaintStack,
  tokens?: TokenSource
): TextStyleResult {
  const decoration: TextStyle["textDecoration"] = [];
  for (const line of cs.textDecorationLine.split(/\s+/)) {
    if (line === "underline" || line === "line-through") decoration.push(line);
    else if (line && line !== "none") sink("text-decoration-line", line);
  }
  if (decoration.length > 0) {
    const colour = cs.getPropertyValue("text-decoration-color");
    if (colour && colour !== cs.color) sink("text-decoration-color", cs.textDecorationColor);
    const styleToken = cssProperty(cs, "textDecorationStyle");
    if (styleToken && styleToken !== "solid") sink("text-decoration-style", styleToken);
    const thickness = px(cssProperty(cs, "textDecorationThickness"));
    const auto = Math.max(1, (Number.parseFloat(cs.fontSize) || 16) * 0.05);
    if (thickness !== undefined && Math.abs(thickness - auto) > 0.5) sink("text-decoration-thickness", String(thickness));
    const offset = px(cssProperty(cs, "textUnderlineOffset"));
    if (offset !== undefined && Math.abs(offset) > 0.5) sink("text-underline-offset", String(offset));
  }

  const fontSize = Math.max(1, px(cs.fontSize) ?? 16);
  const weightRaw = cs.fontWeight;
  const weight = /^\d+$/.test(weightRaw) ? parseInt(weightRaw, 10) : undefined;
  const letterSpacingRaw = cs.letterSpacing;
  const letterSpacing = letterSpacingRaw === "normal" ? undefined : px(letterSpacingRaw);
  const transformRaw = cs.textTransform;

  const rtl = cs.direction === "rtl";
  let align = ALIGN[cs.textAlign];
  if (!align || align === (rtl ? "right" : "left")) {
    const display = cs.display;
    if (display === "flex" || display === "inline-flex") {
      const isCol = cs.flexDirection.startsWith("column");
      const flexAlign = isCol ? cs.alignItems : cs.justifyContent;
      if (flexAlign === "center" || flexAlign === "space-around" || flexAlign === "space-evenly") {
        align = "center";
      } else if (flexAlign === "flex-end" || flexAlign === "end") {
        align = rtl ? "left" : "right";
      } else if (flexAlign === "flex-start" || flexAlign === "start") {
        align = rtl ? "right" : "left";
      }
    } else if (display === "grid" || display === "inline-grid") {
      const gridAlign = cs.justifyItems || cs.justifyContent;
      if (gridAlign === "center" || gridAlign === "space-around" || gridAlign === "space-evenly") {
        align = "center";
      } else if (gridAlign === "end" || gridAlign === "flex-end") {
        align = rtl ? "left" : "right";
      } else if (gridAlign === "start" || gridAlign === "flex-start") {
        align = rtl ? "right" : "left";
      }
    }
  }
  const side = rtl && (align === "left" || align === "right") ? (align === "left" ? "right" : "left") : align;

  const ink = parseCssColor(cs.color);
  const hidden = !ink && isFullyTransparent(cs.color);
  if (!ink && !hidden) sink("color", cs.color);
  const inkToken = clippedTextFills ? undefined : ink ? tokens?.color("color", ink.color) : undefined;
  const fills: Paint[] = clippedTextFills
    ? [...clippedTextFills]
    : ink
      ? [
          {
            type: "solid",
            color: ink.color,
            ...(ink.opacity !== undefined ? { opacity: ink.opacity } : {}),
            ...(inkToken ? { tokenId: inkToken } : {})
          }
        ]
      : [];

  const style: TextStyle = {
    fontFamily: cs.fontFamily,
    fontSize,
    ...(weight !== undefined ? { fontWeight: weight } : {}),
    ...(cs.fontStyle === "italic" || cs.fontStyle === "oblique" ? { fontStyle: "italic" as const } : {}),
    ...(cs.fontVariantNumeric === "tabular-nums" ? { fontVariantNumeric: "tabular-nums" as const } : {}),
    ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    ...(side ? { align: side } : {}),
    color: ink?.color ?? (hidden ? "transparent" : "#000000"),
    ...(decoration.length > 0 ? { textDecoration: decoration } : {}),
    ...(transformRaw === "uppercase" || transformRaw === "lowercase" || transformRaw === "capitalize"
      ? { textTransform: transformRaw }
      : {}),
    ...(cs.textShadow && cs.textShadow !== "none" ? { textShadow: cs.textShadow } : {})
  };

  const nowrap = cs.whiteSpace === "nowrap";
  const strokes = textStrokeOf(cs, sink);
  const tokenBindings: Record<string, string> = {};
  if (tokens) {
    const size = tokens.number("font-size", fontSize);
    if (size) tokenBindings.fontSize = size;
    if (letterSpacing !== undefined) {
      const tracking = tokens.number("letter-spacing", letterSpacing);
      if (tracking) tokenBindings.letterSpacing = tracking;
    }
  }
  const result: TextStyleResult = {
    style,
    fills,
    ...(strokes ? { strokes } : {}),
    ...(Object.keys(tokenBindings).length > 0 ? { tokenBindings } : {})
  };
  if (nowrap) {
    result.maxLines = 1;
    result.textOverflow = cs.textOverflow === "ellipsis" ? "ellipsis" : "clip";
  }
  if (cs.whiteSpace !== "normal" && !nowrap) sink("white-space", cs.whiteSpace);
  const indent = px(cs.textIndent);
  if (indent !== undefined && Math.abs(indent) > 0.5) sink("text-indent", cs.textIndent);
  if (cs.wordBreak && cs.wordBreak !== "normal") sink("word-break", cs.wordBreak);
  if (cs.overflowWrap && cs.overflowWrap !== "normal") sink("overflow-wrap", cs.overflowWrap);
  if (cs.hyphens && cs.hyphens !== "manual") sink("hyphens", cs.hyphens);

  if (!nowrap) {
    const clamp = Number.parseFloat(cssProperty(cs, "webkitLineClamp"));
    if (Number.isFinite(clamp) && clamp > 0 && (cs.overflow === "hidden" || cs.overflowY === "hidden")) {
      result.maxLines = clamp;
      result.textOverflow = "ellipsis";
    }
  }
  return result;
}
