
import type { BlendMode, ColorFilter, Effect, LiquidGlassEffect, Paint, PaintStack, Stroke } from "../../../core/dsl/types";
import { LIQUID_GLASS_DEFAULTS } from "../../_host";
import { figmaFillCrop } from "./figma-image-fill";
import type { FigmaColor, FigmaEffect, FigmaNode, FigmaPaint } from "./figma-types";

const HEX = (n: number): string =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, "0");

export function figmaColor(c: FigmaColor | undefined, opacity = 1): string {
  if (!c) return "#000000";
  const r = Math.round((c.r ?? 0) * 255);
  const g = Math.round((c.g ?? 0) * 255);
  const b = Math.round((c.b ?? 0) * 255);
  const a = (c.a ?? 1) * opacity;
  if (a < 1) return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
  return `#${HEX(r)}${HEX(g)}${HEX(b)}`;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function figmaGradientAxes(
  transform: number[][] | undefined
): { axis: { x: number; y: number }; center: { x: number; y: number } } | null {
  if (!transform || !Array.isArray(transform[0]) || !Array.isArray(transform[1])) return null;
  const [a, b, tx] = transform[0];
  const [c, d, ty] = transform[1];
  if (![a, b, tx, c, d, ty].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  const det = a * d - b * c;
  if (det === 0) return null;

  const at = (u: number, v: number) => ({
    x: (d * (u - tx) - b * (v - ty)) / det,
    y: (a * (v - ty) - c * (u - tx)) / det
  });
  const center = at(0.5, 0.5);
  const along = at(1, 0.5);
  const axis = { x: along.x - center.x, y: along.y - center.y };
  if (axis.x === 0 && axis.y === 0) return null;
  return { axis, center };
}

function angleFromTop(dx: number, dy: number): number {
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  return Math.round(((deg % 360) + 360) % 360) % 360;
}

export function figmaGradientAngle(transform: number[][] | undefined): number {
  const axes = figmaGradientAxes(transform);
  return axes ? angleFromTop(axes.axis.x, axes.axis.y) : 0;
}

const BLEND_MODES: Record<string, BlendMode> = {
  NORMAL: "normal",
  DARKEN: "darken",
  MULTIPLY: "multiply",
  LINEAR_BURN: "color-burn",
  COLOR_BURN: "color-burn",
  LIGHTEN: "lighten",
  SCREEN: "screen",
  LINEAR_DODGE: "plus-lighter",
  COLOR_DODGE: "color-dodge",
  OVERLAY: "overlay",
  SOFT_LIGHT: "soft-light",
  HARD_LIGHT: "hard-light",
  DIFFERENCE: "difference",
  EXCLUSION: "exclusion",
  HUE: "hue",
  SATURATION: "saturation",
  COLOR: "color",
  LUMINOSITY: "luminosity"
};

export function figmaBlendMode(mode: string | undefined): BlendMode | undefined {
  return mode ? BLEND_MODES[mode] : undefined;
}

function stopsOf(paint: FigmaPaint): { color: string; offset: number }[] {
  return (paint.gradientStops ?? []).map((s) => ({
    color: figmaColor(s.color),
    offset: s.position ?? 0
  }));
}

export type ImageRefResolver = (ref: string) => string | undefined;

export interface PaintPlacement {
  box: { width: number; height: number };
  naturalOf?: (assetId: string) => { width: number; height: number } | null;
}

function imageFit(scaleMode: string | undefined): "cover" | "contain" | "fill" {
  if (scaleMode === "FIT") return "contain";
  if (scaleMode === "STRETCH") return "fill";
  return "cover";
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function imageColorFilter(filters: unknown): ColorFilter | undefined {
  if (!filters || typeof filters !== "object") return undefined;
  const raw = filters as Record<string, unknown>;
  const at = (key: string): number => (typeof raw[key] === "number" && Number.isFinite(raw[key]) ? (raw[key] as number) : 0);
  const out: ColorFilter = {};
  if (at("exposure") !== 0) out.exposure = clamp(at("exposure") * 2, -2, 2);
  if (at("contrast") !== 0) out.contrast = clamp(1 + at("contrast"), 0, 2);
  if (at("saturation") !== 0) out.saturation = clamp(1 + at("saturation"), 0, 2);
  if (at("temperature") !== 0) out.temperature = clamp(at("temperature"), -1, 1);
  if (at("tint") !== 0) out.tint = clamp(at("tint"), -1, 1);
  if (at("highlights") !== 0) out.highlights = clamp(at("highlights"), -1, 1);
  if (at("shadows") !== 0) out.shadows = clamp(at("shadows"), -1, 1);
  return Object.keys(out).length > 0 ? out : undefined;
}

export function mapFigmaPaint(
  paint: FigmaPaint | undefined,
  resolve?: ImageRefResolver,
  placement?: PaintPlacement
): Paint | null {
  if (!paint || paint.visible === false) return null;
  const opacity = paint.opacity ?? 1;
  const blendMode = figmaBlendMode(paint.blendMode);
  const common = {
    ...(blendMode && blendMode !== "normal" ? { blendMode } : {}),
    ...(opacity !== 1 ? { opacity } : {})
  };

  switch (paint.type) {
    case "SOLID":
      return { type: "solid", color: figmaColor(paint.color), ...common };
    case "IMAGE": {
      const assetId = paint.imageRef ? resolve?.(paint.imageRef) : undefined;
      if (!assetId) return null;
      const filter = imageColorFilter(paint.filters);
      const crop = figmaFillCrop(paint, placement?.box, placement?.naturalOf?.(assetId));
      return {
        type: "image",
        assetId,
        fit: crop ? ("crop" as const) : imageFit(paint.scaleMode),
        ...(crop ? { crop } : {}),
        ...(filter ? { adjust: filter } : {}),
        enabled: true,
        ...common
      };
    }
    case "VIDEO": {
      const assetId = paint.videoRef ? resolve?.(paint.videoRef) : undefined;
      if (!assetId) return null;
      const filter = imageColorFilter(paint.filters);
      return { type: "image", assetId, fit: "cover", ...(filter ? { adjust: filter } : {}), enabled: true, ...common };
    }
    case "GRADIENT_LINEAR": {
      const stops = stopsOf(paint);
      if (stops.length < 2) return null;
      return {
        type: "linear-gradient",
        from: stops[0].color,
        to: stops[stops.length - 1].color,
        angle: figmaGradientAngle(paint.gradientTransform),
        stops,
        ...common
      };
    }
    case "GRADIENT_RADIAL": {
      const stops = stopsOf(paint);
      if (stops.length < 2) return null;
      return { type: "radial-gradient", from: stops[0].color, to: stops[stops.length - 1].color, stops, ...common };
    }
    case "GRADIENT_ANGULAR": {
      const stops = stopsOf(paint);
      if (stops.length < 2) return null;
      const axes = figmaGradientAxes(paint.gradientTransform);
      const box = placement?.box ?? { width: 1, height: 1 };
      return {
        type: "angular-gradient",
        from: stops[0].color,
        to: stops[stops.length - 1].color,
        ...(axes
          ? {
              angle: angleFromTop(axes.axis.x * box.width, axes.axis.y * box.height),
              center: { x: round4(axes.center.x), y: round4(axes.center.y) }
            }
          : {}),
        stops,
        ...common
      };
    }
    case "GRADIENT_DIAMOND": {
      const stops = stopsOf(paint);
      if (stops.length < 2) return null;
      return { type: "diamond-gradient", from: stops[0].color, to: stops[stops.length - 1].color, stops, ...common };
    }
    default:
      return null;
  }
}

export function mapFigmaFills(
  fills: FigmaPaint[] | undefined,
  resolve?: ImageRefResolver,
  placement?: PaintPlacement
): PaintStack | undefined {
  if (!Array.isArray(fills)) return undefined;
  const paints = fills.map((f) => mapFigmaPaint(f, resolve, placement)).filter((p): p is Paint => p !== null);
  return paints.length > 0 ? paints : undefined;
}

const STROKE_ALIGNS: Record<string, Stroke["align"]> = {
  INSIDE: "inside",
  CENTER: "center",
  OUTSIDE: "outside"
};

const CAPS: Record<string, Stroke["cap"]> = { NONE: "butt", ROUND: "round", SQUARE: "square", LINE_ARROW: "butt", TRIANGLE_ARROW: "butt" };
const JOINS: Record<string, Stroke["join"]> = { MITER: "miter", ROUND: "round", BEVEL: "bevel" };

function strokeShape(node: FigmaNode): Omit<Stroke, "paint" | "color"> & { color?: string } {
  const dashes = Array.isArray(node.strokeDashes) && node.strokeDashes.length > 0 ? node.strokeDashes : undefined;
  const individual = node.individualStrokeWeights;
  const weights = individual
    ? ([individual.top, individual.right, individual.bottom, individual.left].filter(
        (v): v is number => typeof v === "number"
      ) as number[])
    : [];
  const hasSideWeights = new Set(weights).size > 1;

  return {
    width: node.strokeWeight ?? 1,
    style: dashes ? "dashed" : "solid",
    ...(dashes ? { dashArray: dashes } : {}),
    align: STROKE_ALIGNS[node.strokeAlign ?? ""] ?? "center",
    ...(node.strokeCap && CAPS[node.strokeCap] ? { cap: CAPS[node.strokeCap] } : {}),
    ...(node.strokeJoin && JOINS[node.strokeJoin] ? { join: JOINS[node.strokeJoin] } : {}),
    ...(hasSideWeights
      ? {
          side: "custom" as const,
          sides: {
            top: individual!.top,
            right: individual!.right,
            bottom: individual!.bottom,
            left: individual!.left
          }
        }
      : {}),
    enabled: true
  };
}

function strokePaints(node: FigmaNode, box?: { width: number; height: number }): Paint[] {
  const paints: Paint[] = [];
  for (const stroke of node.strokes ?? []) {
    if (stroke.visible === false) continue;
    const paint = mapFigmaPaint(stroke, undefined, box ? { box } : undefined);
    if (paint) paints.push(paint);
  }
  return paints;
}

export function mapFigmaStrokes(
  node: FigmaNode,
  box?: { width: number; height: number }
): { strokes: Stroke[] } | undefined {
  const paints = strokePaints(node, box);
  if (paints.length === 0) return undefined;
  const shape = strokeShape(node);
  return { strokes: paints.map((paint) => ({ ...shape, paint })) };
}

export function mapFigmaStrokeAsFills(node: FigmaNode, box?: { width: number; height: number }): Paint[] | undefined {
  const paints = strokePaints(node, box);
  return paints.length > 0 ? paints : undefined;
}

export const EFFECT_BLEND_MODES = new Set([...Object.keys(BLEND_MODES), "PASS_THROUGH"]);

export function mapFigmaEffects(effects: FigmaEffect[] | undefined): Effect[] | undefined {
  if (!Array.isArray(effects)) return undefined;
  const out: Effect[] = [];
  for (const e of effects) {
    if (e.visible === false) continue;
    const blendMode = figmaBlendMode(e.blendMode);
    if (typeof e.blendMode === "string" && e.blendMode !== "PASS_THROUGH" && !blendMode) continue;
    const offset = { x: e.offset?.x ?? 0, y: e.offset?.y ?? 0 };
    const spread = e.spread ?? 0;
    switch (e.type) {
      case "DROP_SHADOW":
        out.push({
          type: "drop-shadow",
          color: figmaColor(e.color),
          offset,
          blur: e.radius ?? 0,
          ...(spread !== 0 ? { spread } : {}),
          ...(blendMode && blendMode !== "normal" ? { blendMode } : {}),
          enabled: true
        });
        break;
      case "INNER_SHADOW":
        out.push({
          type: "inner-shadow",
          color: figmaColor(e.color),
          offset,
          blur: e.radius ?? 0,
          ...(spread !== 0 ? { spread } : {}),
          ...(blendMode && blendMode !== "normal" ? { blendMode } : {}),
          enabled: true
        });
        break;
      case "LAYER_BLUR":
        out.push({ type: "layer-blur", blur: e.radius ?? 0, enabled: true });
        break;
      case "BACKGROUND_BLUR":
        out.push({ type: "backdrop-blur", blur: e.radius ?? 0, enabled: true });
        break;
      case "GLASS":
        out.push(mapFigmaGlass(e));
        break;
      default:
        break;
    }
  }
  return out.length > 0 ? out : undefined;
}

function mapFigmaGlass(e: FigmaEffect): LiquidGlassEffect {
  const raw = e as Record<string, unknown>;
  const d = LIQUID_GLASS_DEFAULTS;
  const ratio = (key: string, fallbackPercent: number): number =>
    clamp(num(key, fallbackPercent / 100) * 100, 0, 100);
  const num = (key: string, fallback: number): number =>
    typeof raw[key] === "number" && Number.isFinite(raw[key]) ? (raw[key] as number) : fallback;

  return {
    type: "liquid-glass",
    refraction: ratio("refraction", d.refraction),
    dispersion: ratio("dispersion", d.dispersion),
    lightIntensity: ratio("lightIntensity", d.lightIntensity),
    splay: ratio("splay", d.splay),
    depth: Math.max(1, num("depth", d.depth)),
    frost: Math.max(0, num("radius", d.frost)),
    lightAngle: clamp(num("lightAngle", d.lightAngle), -180, 180),
    enabled: true
  };
}

export function mapFigmaCornerRadius(node: FigmaNode): number | [number, number, number, number] | undefined {
  if (Array.isArray(node.rectangleCornerRadii) && node.rectangleCornerRadii.length === 4) {
    return node.rectangleCornerRadii.slice(0, 4) as [number, number, number, number];
  }
  if (typeof node.cornerRadius === "number" && node.cornerRadius > 0) return node.cornerRadius;
  return undefined;
}