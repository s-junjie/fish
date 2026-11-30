import type { GradientStop } from "../../core/dsl/types";
import { getGradientStops, linearAngleFromVector, sampleGradientAt } from "../../core/geometry/gradient-utils";
import type { GradientPaint } from "./kind-memory";

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export const roundOffset = (ratio: number) => Math.round(clamp01(ratio) * 1000) / 1000;

export function withStops(paint: GradientPaint, stops: GradientStop[]): GradientPaint {
  const sorted = [...stops].sort((a, b) => a.offset - b.offset);
  const last = sorted.length - 1;
  return {
    ...paint,
    stops: sorted,
    from: sorted[0].color,
    to: sorted[last].color,
    fromOffset: sorted[0].offset,
    toOffset: sorted[last].offset
  };
}

export function sameStopOffset(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-6;
}

export function pickStopAtOffset(stops: GradientStop[], index: number, selected: number): number {
  const target = stops[index];
  if (!target) return index;
  const twins = stops.reduce<number[]>(
    (acc, stop, i) => (sameStopOffset(stop.offset, target.offset) ? [...acc, i] : acc),
    []
  );
  if (twins.length < 2 || index !== selected) return index;
  return twins[(twins.indexOf(index) + 1) % twins.length];
}

export function detachedStop(stop: GradientStop): GradientStop {
  const { tokenId: _tokenId, ...rest } = stop;
  return rest;
}

export function clampStopOffset(stops: GradientStop[], index: number, offset: number): number {
  const low = index > 0 ? stops[index - 1].offset : 0;
  const high = index < stops.length - 1 ? stops[index + 1].offset : 1;
  return Math.max(low, Math.min(high, offset));
}

export function insertStopAt(
  stops: GradientStop[],
  offset: number
): { stops: GradientStop[]; index: number } {
  const index = stops.filter((s) => s.offset <= offset).length;
  return {
    index,
    stops: [...stops.slice(0, index), { color: sampleGradientAt(stops, offset), offset }, ...stops.slice(index)]
  };
}

export function rotateAxisToAngle(paint: GradientPaint, angle: number): GradientPaint {
  if (paint.type !== "linear-gradient" || !paint.start || !paint.end) {
    return { ...paint, angle };
  }
  const { start, end } = paint;
  const current = linearAngleFromVector(end.x - start.x, end.y - start.y);
  const rad = ((angle - current) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const mx = (start.x + end.x) / 2;
  const my = (start.y + end.y) / 2;
  const rot = (pt: { x: number; y: number }) => ({
    x: round4(mx + (pt.x - mx) * cos - (pt.y - my) * sin),
    y: round4(my + (pt.x - mx) * sin + (pt.y - my) * cos)
  });
  return { ...paint, angle, start: rot(start), end: rot(end) };
}

export function flipGradient(paint: GradientPaint): GradientPaint {
  const stops = getGradientStops(paint);
  return withStops(
    paint,
    stops.map((stop) => ({ ...stop, offset: round4(1 - stop.offset) })).reverse()
  );
}

export function rotateGradient(paint: GradientPaint, by = 90): GradientPaint {
  const turned = (paint.angle ?? 0) + by;
  return rotateAxisToAngle(paint, ((turned % 360) + 360) % 360);
}
