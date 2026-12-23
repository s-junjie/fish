import { ADJUST_AXES } from "../dsl/color-filter";
import type {
  ColorFilter,
  DesignElement,
  GradientStop,
  LineHeight,
  LetterSpacing,
  Paint,
  PaintStack,
  Stroke,
  TextSpan,
  TextStyle
} from "../dsl/types";
import { lerpColor, transparentColor } from "./interpolate-color";

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const round2 = (n: number): number => Math.round(n * 100) / 100;
const pick = <T,>(a: T | undefined, b: T | undefined, p: number): T | undefined =>
  p < 0.5 ? (a ?? b) : (b ?? a);

const alphaOf = (paint: Paint | Stroke): number => (typeof paint.opacity === "number" ? paint.opacity : 1);

function lerpNumbers(
  out: Record<string, unknown>,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  keys: readonly string[],
  p: number
): void {
  for (const key of keys) {
    if (typeof a[key] === "number" && typeof b[key] === "number") {
      out[key] = round2(lerp(a[key] as number, b[key] as number, p));
    }
  }
}

function lerpPoint(
  out: Record<string, unknown>,
  key: string,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  p: number
): void {
  const pa = a[key] as { x?: number; y?: number } | undefined;
  const pb = b[key] as { x?: number; y?: number } | undefined;
  if (typeof pa?.x !== "number" || typeof pa?.y !== "number") return;
  if (typeof pb?.x !== "number" || typeof pb?.y !== "number") return;
  out[key] = { x: round2(lerp(pa.x, pb.x, p)), y: round2(lerp(pa.y, pb.y, p)) };
}

function lerpStops(
  a: GradientStop[] | undefined,
  b: GradientStop[] | undefined,
  p: number
): GradientStop[] | undefined {
  if (!a && !b) return undefined;
  const out: GradientStop[] = [];
  const count = Math.max(a?.length ?? 0, b?.length ?? 0);
  for (let i = 0; i < count; i++) {
    const sa = a?.[i];
    const sb = b?.[i];
    if (!sa || !sb) {
      const only = (sa ?? sb)!;
      out.push({ ...only, color: transparentColor(only.color) });
      continue;
    }
    out.push({ ...sb, color: lerpColor(sa.color, sb.color, p), offset: round2(lerp(sa.offset, sb.offset, p)) });
  }
  return out;
}

function lerpNested(
  out: Record<string, unknown>,
  key: string,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  keys: readonly string[],
  p: number
): void {
  const oa = a[key] as Record<string, unknown> | undefined;
  const ob = b[key] as Record<string, unknown> | undefined;
  if (typeof oa !== "object" || oa === null || typeof ob !== "object" || ob === null) return;
  const next = { ...ob };
  lerpNumbers(next, oa, ob, keys, p);
  out[key] = next;
}

function mergeable(a: Paint, b: Paint): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "image" && b.type === "image") return a.assetId === b.assetId;
  if (a.type === "pattern" && b.type === "pattern") return a.motif === b.motif;
  if (a.type === "shader" && b.type === "shader") return a.shader === b.shader;
  return true;
}

function lerpPaint(a: Paint, b: Paint, p: number): Paint {
  const pa = a as unknown as Record<string, unknown>;
  const pb = b as unknown as Record<string, unknown>;
  const out = { ...pb };

  const alpha = round2(lerp(alphaOf(a), alphaOf(b), p));
  if (alpha === 1) delete out.opacity;
  else out.opacity = alpha;
  if (a.blendMode !== b.blendMode) {
    const mode = pick(a.blendMode, b.blendMode, p);
    if (mode === undefined) delete out.blendMode;
    else out.blendMode = mode;
  }

  if (a.type === "solid" && b.type === "solid") {
    out.color = lerpColor(a.color, b.color, p);
    return out as unknown as Paint;
  }

  if (b.type === "image") {
    const cropA = pa.crop as Record<string, unknown> | undefined;
    const cropB = pb.crop as Record<string, unknown> | undefined;
    if (cropA && cropB) {
      const crop = { ...cropB };
      lerpNumbers(crop, cropA, cropB, ["x", "y", "scale", "rotation"], p);
      out.crop = crop;
    }
    lerpPoint(out, "focalPoint", pa, pb, p);
    return out as unknown as Paint;
  }

  if (b.type === "pattern") {
    if (typeof pa.foreground === "string" && typeof pb.foreground === "string") {
      out.foreground = lerpColor(pa.foreground, pb.foreground, p);
    }
    if (typeof pa.background === "string" && typeof pb.background === "string") {
      out.background = lerpColor(pa.background, pb.background, p);
    } else if (pa.background !== pb.background) {
      out.background = pick(pa.background as string | undefined, pb.background as string | undefined, p);
    }
    lerpNumbers(out, pa, pb, ["scale", "weight", "angle"], p);
    lerpNested(out, "tile", pa, pb, ["width", "height"], p);
    lerpNested(out, "spacing", pa, pb, ["x", "y"], p);
    return out as unknown as Paint;
  }

  if (a.type === "shader" && b.type === "shader") {
    lerpNumbers(out, pa, pb, ["time", "speed"], p);
    const paramsA = a.params ?? {};
    const paramsB = b.params ?? {};
    const keys = new Set([...Object.keys(paramsA), ...Object.keys(paramsB)]);
    if (keys.size > 0) {
      const nextParams: Record<string, number | string | [number, number]> = {};
      for (const k of keys) {
        const va = paramsA[k];
        const vb = paramsB[k];
        if (typeof va === "number" && typeof vb === "number") {
          nextParams[k] = round2(lerp(va, vb, p));
        } else if (typeof va === "string" && typeof vb === "string" && va.startsWith("#") && vb.startsWith("#")) {
          nextParams[k] = lerpColor(va, vb, p);
        } else if (Array.isArray(va) && Array.isArray(vb)) {
          nextParams[k] = [round2(lerp(va[0], vb[0], p)), round2(lerp(va[1], vb[1], p))];
        } else {
          const chosen = pick(va, vb, p);
          if (chosen !== undefined) nextParams[k] = chosen;
        }
      }
      out.params = nextParams;
    }
    return out as unknown as Paint;
  }

  if (typeof pa.from === "string" && typeof pb.from === "string") {
    out.from = lerpColor(pa.from, pb.from, p);
  }
  if (typeof pa.to === "string" && typeof pb.to === "string") {
    out.to = lerpColor(pa.to, pb.to, p);
  }
  lerpNumbers(out, pa, pb, ["fromOffset", "toOffset", "angle", "radius", "rx", "ry"], p);
  lerpPoint(out, "start", pa, pb, p);
  lerpPoint(out, "end", pa, pb, p);
  lerpPoint(out, "center", pa, pb, p);
  const stops = lerpStops(pa.stops as GradientStop[] | undefined, pb.stops as GradientStop[] | undefined, p);
  if (stops !== undefined) out.stops = stops;
  return out as unknown as Paint;
}

export function interpolatePaints(
  from: PaintStack | undefined,
  to: PaintStack | undefined,
  p: number
): PaintStack | undefined {
  const a = from ?? [];
  const b = to ?? [];
  if (a.length === 0 && b.length === 0) return undefined;

  const out: Paint[] = [];
  const count = Math.max(a.length, b.length);
  for (let i = 0; i < count; i++) {
    const pa = a[i];
    const pb = b[i];
    if (!pa || !pb) {
      const only = (pa ?? pb)!;
      const fade = pa ? 1 - p : p;
      out.push({ ...only, opacity: round2(alphaOf(only) * fade) } as Paint);
      continue;
    }
    if (mergeable(pa, pb)) {
      out.push(lerpPaint(pa, pb, p));
      continue;
    }
    out.push({ ...pa, opacity: round2(alphaOf(pa) * (1 - p)) } as Paint);
    out.push({ ...pb, opacity: round2(alphaOf(pb) * p) } as Paint);
  }
  return out;
}

export function interpolateStrokes(
  from: Stroke[] | undefined,
  to: Stroke[] | undefined,
  p: number
): Stroke[] | undefined {
  const a = from ?? [];
  const b = to ?? [];
  if (a.length === 0 && b.length === 0) return undefined;

  const out: Stroke[] = [];
  const count = Math.max(a.length, b.length);
  for (let i = 0; i < count; i++) {
    const sa = a[i];
    const sb = b[i];
    if (!sa || !sb) {
      const only = (sa ?? sb)!;
      out.push({ ...only, width: round2(only.width * (sa ? 1 - p : p)) });
      continue;
    }

    const row: Stroke = { ...sb, width: round2(lerp(sa.width, sb.width, p)) };
    if (sa.color && sb.color) row.color = lerpColor(sa.color, sb.color, p);
    if (typeof sa.miterLimit === "number" && typeof sb.miterLimit === "number") {
      row.miterLimit = round2(lerp(sa.miterLimit, sb.miterLimit, p));
    }
    if (typeof sa.dashOffset === "number" && typeof sb.dashOffset === "number") {
      row.dashOffset = round2(lerp(sa.dashOffset, sb.dashOffset, p));
    }
    if (sa.opacity !== undefined || sb.opacity !== undefined) {
      row.opacity = round2(lerp(sa.opacity ?? 1, sb.opacity ?? 1, p));
    }
    if (sa.dashArray && sb.dashArray && sa.dashArray.length === sb.dashArray.length) {
      row.dashArray = sa.dashArray.map((n, j) => round2(lerp(n, sb.dashArray![j], p)));
    }
    if (sa.sides && sb.sides) {
      row.sides = { ...sb.sides };
      lerpNumbers(row.sides as Record<string, unknown>, sa.sides as Record<string, unknown>, sb.sides as Record<string, unknown>, ["top", "right", "bottom", "left"], p);
    }
    if (sa.paint || sb.paint) {
      const paint = interpolatePaints(sa.paint ? [sa.paint] : undefined, sb.paint ? [sb.paint] : undefined, p);
      if (paint?.[0]) row.paint = paint[0];
    }
    out.push(row);
  }
  return out;
}

function lerpLength<T extends LineHeight | LetterSpacing>(
  a: T | undefined,
  b: T | undefined,
  p: number
): T | undefined {
  if (typeof a === "number" && typeof b === "number") return round2(lerp(a, b, p)) as T;
  const pa = /^(-?\d*\.?\d+)(px|em)$/.exec(String(a ?? ""));
  const pb = /^(-?\d*\.?\d+)(px|em)$/.exec(String(b ?? ""));
  if (!pa || !pb || pa[2] !== pb[2]) return undefined;
  return `${round2(lerp(Number(pa[1]), Number(pb[1]), p))}${pa[2]}` as T;
}

export function interpolateTextStyle(
  from: TextStyle | undefined,
  to: TextStyle | undefined,
  p: number
): TextStyle | undefined {
  if (!from || !to) return undefined;
  const out: TextStyle = { ...to };
  out.fontSize = round2(lerp(from.fontSize, to.fontSize, p));
  const lineHeight = lerpLength(from.lineHeight, to.lineHeight, p);
  if (lineHeight !== undefined) out.lineHeight = lineHeight;
  const letterSpacing = lerpLength(from.letterSpacing, to.letterSpacing, p);
  if (letterSpacing !== undefined) out.letterSpacing = letterSpacing;
  if (from.color && to.color) out.color = lerpColor(from.color, to.color, p);
  return out;
}

export function interpolateSpans(
  from: DesignElement,
  to: DesignElement,
  p: number
): TextSpan[] | undefined {
  const target = (to as { spans?: TextSpan[] }).spans;
  if (!target || target.length === 0) return undefined;
  const source = (from as { spans?: TextSpan[] }).spans;
  const fromStyle = (from as { style?: TextStyle }).style;
  const toStyle = (to as { style?: TextStyle }).style;

  return target.map((span, i) => {
    const a = source?.[i]?.style;
    const b = span.style;
    const style = { ...b };

    const sizeA = a?.fontSize ?? fromStyle?.fontSize;
    const sizeB = b?.fontSize ?? toStyle?.fontSize;
    if (sizeA !== undefined && sizeB !== undefined) style.fontSize = round2(lerp(sizeA, sizeB, p));

    const tracking = lerpLength(
      a?.letterSpacing ?? fromStyle?.letterSpacing,
      b?.letterSpacing ?? toStyle?.letterSpacing,
      p
    );
    if (tracking !== undefined) style.letterSpacing = tracking;

    if (a?.color && b?.color) style.color = lerpColor(a.color, b.color, p);
    return { ...span, style };
  });
}

export function interpolateAdjust(
  from: ColorFilter | undefined,
  to: ColorFilter | undefined,
  p: number
): ColorFilter | undefined {
  if (!from && !to) return undefined;
  const out: ColorFilter = {};
  for (const axis of ADJUST_AXES) {
    const a = from?.[axis.key];
    const b = to?.[axis.key];
    if (a === undefined && b === undefined) continue;
    out[axis.key] = round2(lerp(a ?? axis.neutral, b ?? axis.neutral, p));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface TextPath {
  pathId: string;
  startOffset?: number;
  side?: "in" | "out";
}

function interpolateOnPath(from: DesignElement, to: DesignElement, p: number): TextPath | undefined {
  const a = (from as { onPath?: TextPath }).onPath;
  const b = (to as { onPath?: TextPath }).onPath;
  if (!a || !b || a.pathId !== b.pathId) return undefined;
  return { ...b, startOffset: round2(lerp(a.startOffset ?? 0, b.startOffset ?? 0, p)) };
}

export function appearanceFrame(from: DesignElement, to: DesignElement, p: number): Record<string, unknown> {
  const a = from as unknown as Record<string, unknown>;
  const b = to as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  const fills = interpolatePaints(a.fills as PaintStack | undefined, b.fills as PaintStack | undefined, p);
  if (fills !== undefined) out.fills = fills;
  const strokes = interpolateStrokes(a.strokes as Stroke[] | undefined, b.strokes as Stroke[] | undefined, p);
  if (strokes !== undefined) out.strokes = strokes;
  const style = interpolateTextStyle(a.style as TextStyle | undefined, b.style as TextStyle | undefined, p);
  if (style !== undefined) out.style = style;
  const spans = interpolateSpans(from, to, p);
  if (spans !== undefined) out.spans = spans;
  const adjust = interpolateAdjust(a.adjust as ColorFilter | undefined, b.adjust as ColorFilter | undefined, p);
  if (adjust !== undefined) out.adjust = adjust;
  const onPath = interpolateOnPath(from, to, p);
  if (onPath !== undefined) out.onPath = onPath;

  return out;
}
