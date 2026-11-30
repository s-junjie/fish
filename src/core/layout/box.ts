import { AutoLayout, AutoLayoutFields, DesignElement, FrameElement } from "../dsl/types";
import { isInFlow, layoutOf } from "../dsl/layout-flat";
import { SizingAxis, resolveAxis } from "../geometry/resolve-axis";
import { envelopeOf, isLineElement, turnMixOf, type Envelope } from "../geometry/element-bounds";
import { makeProjector, tiltParamsOf } from "../geometry/projection";
import { resolveStrokeWeights } from "../geometry/stroke-utils";

const FLAT_TURN = 1e-6;

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function maxFrom(values: ArrayLike<number>, floor = -Infinity): number {
  let out = floor;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v)) return NaN;
    if (v > out) out = v;
  }
  return out;
}

export function resolvePadding(padding: AutoLayout["padding"]): [number, number, number, number] {
  if (typeof padding === "number") return [padding, padding, padding, padding];
  if (Array.isArray(padding) && padding.length === 4) return padding as [number, number, number, number];
  return [0, 0, 0, 0];
}

export function resolveInsideBorder(
  el: Pick<DesignElement, "strokes"> | null | undefined
): [number, number, number, number] {
  const strokes = el?.strokes;
  if (!strokes || strokes.length === 0) return [0, 0, 0, 0];
  let top = 0;
  let right = 0;
  let bottom = 0;
  let left = 0;
  for (const s of strokes) {
    if (s.enabled === false || s.align !== "inside") continue;
    const w = resolveStrokeWeights(s);
    if (w.top > top) top = w.top;
    if (w.right > right) right = w.right;
    if (w.bottom > bottom) bottom = w.bottom;
    if (w.left > left) left = w.left;
  }
  return [top, right, bottom, left];
}

export function resolveContentInsets(
  el: Pick<DesignElement, "strokes"> | null | undefined,
  padding: AutoLayout["padding"]
): [number, number, number, number] {
  const [pt, pr, pb, pl] = resolvePadding(padding);
  const [bt, br, bb, bl] = resolveInsideBorder(el);
  return [round2(pt + bt), round2(pr + br), round2(pb + bb), round2(pl + bl)];
}

export interface ResolvedMargin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function resolveMargin(margin: unknown): ResolvedMargin {
  if (typeof margin === "number" && Number.isFinite(margin)) {
    return { top: margin, right: margin, bottom: margin, left: margin };
  }
  if (Array.isArray(margin) && margin.length === 4) {
    const [top, right, bottom, left] = margin as number[];
    return { top: top ?? 0, right: right ?? 0, bottom: bottom ?? 0, left: left ?? 0 };
  }
  return { top: 0, right: 0, bottom: 0, left: 0 };
}

export function hugsAxis(el: DesignElement, axis: SizingAxis): boolean {
  const mode = resolveAxis(el, null, axis);
  return mode === "fit-content" || mode === "max-content";
}

export function isFillAxis(child: DesignElement, parent: FrameElement, axis: SizingAxis): boolean {
  return resolveAxis(child, parent, axis) === "fill";
}

export function clampAxis(el: DesignElement, axis: SizingAxis, value: number): number {
  const sizing = el.sizing;
  if (!sizing) return value;
  const min = axis === "width" ? sizing.minWidth : sizing.minHeight;
  const max = axis === "width" ? sizing.maxWidth : sizing.maxHeight;
  let out = value;
  if (typeof max === "number" && Number.isFinite(max)) out = Math.min(max, out);
  if (typeof min === "number" && Number.isFinite(min)) out = Math.max(min, out);
  return out;
}

export function clampFixedBox<T extends DesignElement>(el: T, parentHasLayout: boolean): T {
  const sizing = el.sizing;
  if (!sizing) return el;
  if (
    sizing.minWidth === undefined &&
    sizing.maxWidth === undefined &&
    sizing.minHeight === undefined &&
    sizing.maxHeight === undefined
  ) {
    return el;
  }
  const hasOwnLayout = Boolean(layoutOf(el as AutoLayoutFields));
  const inFlowUnderParent = parentHasLayout && isInFlow(el);
  const clampIfFixed = (axis: SizingAxis, current: number): number => {
    const mode = sizing[axis];
    if (hasOwnLayout && (mode === "fit-content" || mode === "max-content")) return current;
    if (inFlowUnderParent && mode !== "fixed") return current;
    if (mode === "fill" && parentHasLayout) return current;
    return round2(clampAxis(el, axis, current));
  };
  const nextW = clampIfFixed("width", el.width);
  const nextH = clampIfFixed("height", el.height);
  if (nextW === el.width && nextH === el.height) return el;
  if (isLineElement(el)) {
    const sx = el.dx >= 0 ? 1 : -1;
    const sy = el.dy >= 0 ? 1 : -1;
    return { ...el, width: nextW, height: nextH, dx: sx * nextW, dy: sy * nextH };
  }
  return { ...el, width: nextW, height: nextH };
}

export type ChildSizeResolver = (el: DesignElement) => { width: number; height: number } | null;

export function childBox(
  el: DesignElement,
  resolveChild?: ChildSizeResolver
): { width: number; height: number } {
  return resolveChild?.(el) ?? { width: el.width, height: el.height };
}

export function childEnvelope(el: DesignElement, resolveChild?: ChildSizeResolver): Envelope {
  const box = childBox(el, resolveChild);
  return envelopeOf(el, clampAxis(el, "width", box.width), clampAxis(el, "height", box.height));
}

export function sizeForEnvelope(
  el: DesignElement,
  target: number,
  other: number,
  fallback: number,
  axis: "x" | "y" = "x"
): number {
  if (isLineElement(el)) return fallback;
  const tilt = tiltParamsOf(el);
  if (tilt) {
    if (target <= 0) return 0;
    const measure = (size: number): number | null => {
      const w = axis === "x" ? size : other;
      const h = axis === "x" ? other : size;
      const project = makeProjector(0, 0, Math.max(1, w), Math.max(1, h), tilt);
      const pts = [project(0, 0), project(w, 0), project(w, h), project(0, h)];
      if (pts.some(([px, py]) => !Number.isFinite(px) || !Number.isFinite(py))) return null;
      const env = envelopeOf(el, w, h);
      return axis === "x" ? env.width : env.height;
    };
    const atZero = measure(0);
    if (atZero === null) return fallback;
    if (atZero >= target) return 0;
    let lo = 0;
    let hi = Math.max(target, fallback, 1);
    for (let i = 0; i < 16; i++) {
      const m = measure(hi);
      if (m === null || m >= target) break;
      lo = hi;
      hi *= 2;
      if (hi > 1e6) return fallback;
    }
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      const m = measure(mid);
      if (m === null || m >= target) hi = mid;
      else lo = mid;
    }
    return hi;
  }
  const [c, s] = turnMixOf(el);
  return c > FLAT_TURN ? (target - other * s) / c : fallback;
}
