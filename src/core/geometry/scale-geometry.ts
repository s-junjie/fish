import {
  AutoLayout,
  ComponentOverride,
  ContainerElement,
  CornerRadius,
  DesignElement,
  Effect,
  ElementSizing,
  InstanceElement,
  LetterSpacing,
  LineHeight,
  PathElement,
  Stroke,
  TextSpan,
  TextStyle,
  TrackSize
} from "../dsl/types";
import { isLineElement } from "./element-bounds";
import { edgeScaleOf } from "./edge-profiles";
import { layoutOf, withLayout, type FlatAutoLayout } from "../dsl/layout-flat";
import { expectNever } from "../exhaustive";
import { parsePathData, scalePathData, serializePathData } from "./path-data";
import { scaleVectorNetwork } from "./vector-network";
import { isContainer } from "./tree-ops";
import { releaseScaledBindings, type ScaledProperties } from "./scale-bindings";

const round2 = (n: number): number => Math.round(n * 100) / 100;

const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

export function instanceScaleOf(inst: InstanceElement): { x: number; y: number } {
  const s = inst.instanceScale;
  if (!s || !(s.x > 0) || !(s.y > 0) || !Number.isFinite(s.x) || !Number.isFinite(s.y)) {
    return { x: 1, y: 1 };
  }
  return s;
}

const MIN_DIMENSION = 0.01;

export function scalePathGeometry(d: string, sx: number, sy: number): string | null {
  if (!d) return d;
  const parsed = parsePathData(d);
  if (!parsed || parsed.anchors.length === 0) return null;
  return serializePathData(scalePathData(parsed, sx, sy));
}

export function scaleElementGeometry<T extends DesignElement>(el: T, sx: number, sy: number): T {
  if (sx === 1 && sy === 1) return el;
  if (isLineElement(el)) {
    return { ...el, dx: round2(el.dx * sx), dy: round2(el.dy * sy) };
  }
  if (el.type === "path") {
    const pathEl = el as PathElement;
    if (pathEl.network) {
      return { ...el, network: scaleVectorNetwork(pathEl.network, sx, sy) } as T;
    }
    const d = scalePathGeometry(pathEl.d ?? "", sx, sy);
    return d === null ? el : ({ ...el, d } as T);
  }
  if (el.type === "boolean") {
    const corner = { x: 0, y: 0 };
    return {
      ...el,
      children: (el.children || []).map((child) => scaleSubtreeAbout(child, corner, sx, sy))
    } as T;
  }
  return el;
}

export function scaleCornerRadius(radius: CornerRadius | undefined, k: number): CornerRadius | undefined {
  if (radius === undefined) return undefined;
  if (typeof radius === "number") return round2(radius * k);
  return radius.map((r) => round2(r * k)) as CornerRadius;
}

function uniformFactorOf(el: DesignElement, width: number, height: number): number {
  const sides: Array<[before: number, after: number]> = [
    [el.width, width],
    [el.height, height]
  ];
  const live = sides.filter(([before]) => before > 0);
  if (live.length === 0) return 1;
  return Math.min(...live.map(([, after]) => after)) / Math.min(...live.map(([before]) => before));
}

function scaleStroke(stroke: Stroke | undefined, k: number): Stroke | undefined {
  return stroke ? { ...stroke, width: round2(stroke.width * k) } : undefined;
}

export function scaleStrokeWidth(stroke: Stroke, k: number): Stroke {
  return { ...stroke, width: round2(stroke.width * k) };
}

type BlurredEffect = Extract<Effect, { blur: number }>;

function scaleBlur(effect: BlurredEffect, k: number): Effect {
  return { ...effect, blur: round2(effect.blur * k) };
}

export function scaleEffect(effect: Effect, sx: number, sy: number, k: number): Effect {

  const kind = effect.type;
  switch (kind) {
    case "drop-shadow":
      return {
        ...effect,
        blur: round2(effect.blur * k),
        offset: { x: round2(effect.offset.x * sx), y: round2(effect.offset.y * sy) },
        ...(effect.spread !== undefined ? { spread: round2(effect.spread * k) } : {})
      };

    case "inner-shadow":
      return {
        ...effect,
        blur: round2(effect.blur * k),
        offset: { x: round2(effect.offset.x * sx), y: round2(effect.offset.y * sy) },
        ...((effect as any).spread !== undefined ? { spread: round2((effect as any).spread * k) } : {})
      };
    case "layer-blur":
    case "backdrop-blur":
      return scaleBlur(effect, k);
    case "tear":

      return { ...effect, scale: edgeScaleOf(round2(effect.scale * k)) };
    case "liquid-glass":

      return { ...effect, frost: round2(effect.frost * k), depth: round2(effect.depth * k) };
    default:

      expectNever(kind);
      return scaleBlur(effect, k);
  }
}

function scaleStyleMeasurements<T extends Partial<TextStyle>>(style: T, k: number): T {
  const next = { ...style };
  if (typeof next.fontSize === "number") next.fontSize = round2(next.fontSize * k);
  if (next.lineHeight !== undefined) next.lineHeight = scaleLineHeight(next.lineHeight, k);
  if (next.letterSpacing !== undefined) next.letterSpacing = scaleLetterSpacing(next.letterSpacing, k);
  return next;
}

function scaleTextStyle(style: TextStyle, k: number): TextStyle {
  return scaleStyleMeasurements(style, k);
}

function scaleTextSpan(span: TextSpan, k: number): TextSpan {
  if (!span.style) return span;
  return { ...span, style: scaleStyleMeasurements(span.style, k) };
}

export function scaleLetterSpacing(letterSpacing: LetterSpacing, k: number): LetterSpacing {
  if (typeof letterSpacing === "number") return round2(letterSpacing * k);
  if (letterSpacing.endsWith("em")) return letterSpacing;
  return `${round2(Number.parseFloat(letterSpacing) * k)}px` as LetterSpacing;
}

function scaleLineHeight(lineHeight: LineHeight, k: number): LineHeight {
  return typeof lineHeight === "number"
    ? lineHeight
    : (`${round2(Number.parseFloat(lineHeight) * k)}px` as LineHeight);
}

function scalePadding(value: NonNullable<AutoLayout["padding"]>, sx: number, sy: number, k: number): NonNullable<AutoLayout["padding"]> {
  if (typeof value === "number") return round2(value * k);
  const [t, r, b, l] = value;
  return [round2(t * sy), round2(r * sx), round2(b * sy), round2(l * sx)];
}

export function scaleSizingBounds(
  sizing: ElementSizing | undefined,
  sx: number,
  sy: number
): ElementSizing | undefined {
  if (!sizing) return sizing;
  if (
    sizing.minWidth === undefined &&
    sizing.maxWidth === undefined &&
    sizing.minHeight === undefined &&
    sizing.maxHeight === undefined
  ) {
    return sizing;
  }
  return {
    ...sizing,
    ...(sizing.minWidth !== undefined ? { minWidth: round2(sizing.minWidth * sx) } : {}),
    ...(sizing.maxWidth !== undefined ? { maxWidth: round2(sizing.maxWidth * sx) } : {}),
    ...(sizing.minHeight !== undefined ? { minHeight: round2(sizing.minHeight * sy) } : {}),
    ...(sizing.maxHeight !== undefined ? { maxHeight: round2(sizing.maxHeight * sy) } : {})
  };
}

function scaleMargin(value: number | [number, number, number, number], sx: number, sy: number, k: number): number | [number, number, number, number] {
  if (typeof value === "number") return round2(value * k);
  const [t, r, b, l] = value;
  return [round2(t * sy), round2(r * sx), round2(b * sy), round2(l * sx)];
}

function scaleTracks(tracks: TrackSize[] | undefined, sx: number, sy: number, k: number): TrackSize[] | undefined {
  if (!tracks) return undefined;
  return tracks.map((t) => (typeof t === "number" ? round2(t * k) : t));
}

export function scaleLayout(layout: AutoLayout, sx: number, sy: number, k: number): AutoLayout {
  const columnSizes = scaleTracks(layout.columnSizes, sx, sy, k);
  const rowSizes = scaleTracks(layout.rowSizes, sx, sy, k);
  return {
    ...layout,
    ...(layout.gap !== undefined ? { gap: round2(layout.gap * k) } : {}),
    ...(layout.padding !== undefined ? { padding: scalePadding(layout.padding, sx, sy, k) } : {}),
    ...(layout.columnGap !== undefined ? { columnGap: round2(layout.columnGap * sx) } : {}),
    ...(layout.rowGap !== undefined ? { rowGap: round2(layout.rowGap * sy) } : {}),
    ...(layout.columnWidthMin !== undefined ? { columnWidthMin: round2(layout.columnWidthMin * sx) } : {}),
    ...(columnSizes !== undefined ? { columnSizes } : {}),
    ...(rowSizes !== undefined ? { rowSizes } : {})
  };
}

export interface ScaledAxes {
  x: boolean;
  y: boolean;
}

const BOTH_AXES: ScaledAxes = { x: true, y: true };

export function scaleElement<T extends DesignElement>(
  el: T,
  sx: number,
  sy: number,
  uniform = Math.min(sx, sy)
): T {
  if (sx === 1 && sy === 1) return el;
  const k = uniform;
  const shaped = scaleElementGeometry(el, sx, sy);
  const box = shaped as DesignElement & {
    borderRadius?: CornerRadius;
    stroke?: Stroke;
    strokes?: Stroke[];
    effects?: Effect[];
    style?: TextStyle;
  };
  let next = box;
  const scaled: ScaledProperties = {};
  if (box.borderRadius !== undefined) {
    const radius = scaleCornerRadius(box.borderRadius, k);
    if (radius !== undefined) {
      next = { ...next, borderRadius: radius } as typeof next;
      scaled.radius = !sameValue(radius, box.borderRadius);
    }
  }
  if (box.strokes) {
    const strokes = box.strokes.map((s) => scaleStroke(s, k) as Stroke);
    next = { ...next, strokes };
    scaled.stroke = strokes.some((s, i) => s.width !== box.strokes![i]?.width);
  }
  if (box.effects) {
    const effects = box.effects.map((e) => scaleEffect(e, sx, sy, k));
    next = { ...next, effects };
    scaled.effect = effects.some((e, i) => !sameValue(e, box.effects![i]));
  }
  if (box.style) {
    const style = scaleTextStyle(box.style, k);
    next = { ...next, style };
    scaled.text =
      style.fontSize !== box.style.fontSize ||
      style.lineHeight !== box.style.lineHeight ||
      style.letterSpacing !== box.style.letterSpacing;
  }
  const spans = (box as { spans?: TextSpan[] }).spans;
  if (spans && spans.length > 0) {
    const nextSpans = spans.map((span) => scaleTextSpan(span, k));
    next = { ...next, spans: nextSpans } as T;
    scaled.text = scaled.text || nextSpans.some((span, i) => !sameValue(span, spans[i]));
  }
  if (box.margin !== undefined) {
    next = { ...next, margin: scaleMargin(box.margin, sx, sy, k) };
  }
  const bounds = scaleSizingBounds((box as { sizing?: ElementSizing }).sizing, sx, sy);
  if (bounds !== (box as { sizing?: ElementSizing }).sizing) next = { ...next, sizing: bounds };
  const boxLayout = layoutOf(box as FlatAutoLayout);
  if (boxLayout && isContainer(next)) {
    const layout = scaleLayout(boxLayout, sx, sy, k);
    next = withLayout(next, layout);
    scaled.spacing = !sameValue(layout, boxLayout);
  }
  if (next.type === "instance") next = accumulateInstanceScale(next, sx, sy, k);
  return releaseScaledBindings(next, scaled) as T;
}

function accumulateInstanceScale(inst: InstanceElement, sx: number, sy: number, k: number): InstanceElement {
  const before = instanceScaleOf(inst);
  return {
    ...inst,
    instanceScale: { x: round6(before.x * sx), y: round6(before.y * sy) },
    ...(inst.overrides && inst.overrides.length > 0
      ? { overrides: inst.overrides.map((ov) => scaleOverride(ov, sx, sy, k)) }
      : {})
  };
}

function scaleOverride(ov: ComponentOverride, sx: number, sy: number, k: number): ComponentOverride {
  switch (ov.property) {
    case "style":
      return isRecord(ov.value) ? { ...ov, value: scaleStyleMeasurements(ov.value as Partial<TextStyle>, k) } : ov;
    case "spans":
      return Array.isArray(ov.value) ? { ...ov, value: (ov.value as TextSpan[]).map((s) => scaleTextSpan(s, k)) } : ov;
    case "borderRadius":
      return { ...ov, value: scaleCornerRadius(ov.value as CornerRadius, k) };
    case "strokes": {
      const stack = Array.isArray(ov.value) ? (ov.value as Stroke[]) : ov.value ? [ov.value as Stroke] : undefined;
      return stack ? { ...ov, value: stack.map((s) => scaleStrokeWidth(s, k)) } : ov;
    }
    case "effects":
      return Array.isArray(ov.value)
        ? { ...ov, value: (ov.value as Effect[]).map((e) => scaleEffect(e, sx, sy, k)) }
        : ov;
    default:
      return ov;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function floorScaleFactor(el: { width: number; height: number }, factor: number): number {
  const shorter = Math.min(el.width, el.height);
  return shorter > 0 ? Math.max(factor, MIN_DIMENSION / shorter) : factor;
}

function flooredScale(el: DesignElement, sx: number, sy: number): { width: number; height: number } {

  const proportional = Math.abs(sx - sy) <= 1e-6 * Math.max(Math.abs(sx), Math.abs(sy));
  const fx = proportional ? floorScaleFactor(el, sx) : sx;
  const fy = proportional ? fx : sy;
  return {
    width: el.width > 0 ? Math.max(MIN_DIMENSION, round2(el.width * fx)) : 0,
    height: el.height > 0 ? Math.max(MIN_DIMENSION, round2(el.height * fy)) : 0
  };
}

export function scaleSubtreeAbout(
  el: DesignElement,
  fixed: { x: number; y: number },
  sx: number,
  sy: number
): DesignElement {
  if (sx === 1 && sy === 1) return el;
  const { width, height } = flooredScale(el, sx, sy);
  const resized: DesignElement = {
    ...el,

    x: round2(fixed.x + (el.x - fixed.x) * sx),
    y: round2(fixed.y + (el.y - fixed.y) * sy),
    width,
    height
  };
  return withScaledChildren(resized, ...effectiveFactorsOf(el, width, height));
}

export function scaleSubtreeByFactor(
  el: DesignElement,
  sx: number,
  sy: number,
  anchor: { x: number; y: number },
  axes: ScaledAxes = BOTH_AXES
): DesignElement {
  if (sx === 1 && sy === 1) return el;
  const { width, height } = flooredScale(el, sx, sy);

  const anchorX = el.x + anchor.x * el.width;
  const anchorY = el.y + anchor.y * el.height;
  const resized: DesignElement = {
    ...el,
    x: round2(anchorX - anchor.x * width),
    y: round2(anchorY - anchor.y * height),
    width,
    height
  };
  return withScaledChildren(resized, ...effectiveFactorsOf(el, width, height, axes));
}

function effectiveFactorsOf(
  el: DesignElement,
  width: number,
  height: number,
  axes: ScaledAxes = BOTH_AXES
): [number, number, number] {
  const sx = el.width > 0 ? width / el.width : 1;
  const sy = el.height > 0 ? height / el.height : 1;
  const moved = [axes.x ? sx : 1, axes.y ? sy : 1].filter((f) => Math.abs(f - 1) > 1e-9);
  const uniform = moved.length === 1 ? moved[0] : uniformFactorOf(el, width, height);
  return [sx, sy, uniform];
}

function withScaledChildren(resized: DesignElement, sx: number, sy: number, uniform: number): DesignElement {
  const next = scaleElement(resized, sx, sy, uniform);
  if (isContainer(next) && next.type !== "boolean" && next.children?.length) {

    const corner = { x: 0, y: 0 };
    return {
      ...next,
      children: next.children.map((child) => scaleSubtreeAbout(child, corner, sx, sy))
    } as ContainerElement;
  }
  return next;
}
