import type { DesignElement, Effect, Paint, RectElement } from "../dsl/types";
import { isNeutralColorFilter } from "../dsl/color-filter";
import { parseColorAlpha } from "../geometry/color-utils";
import { getGradientStops, isGradientPaint } from "../geometry/gradient-utils";
import type { Matrix2D } from "../geometry/matrix";
import { cornerRadiiXYOf } from "../geometry/shape-path";
import type { InstanceBox } from "../interactions/instance-inherit";
import type { ClipStep, RenderNode, SceneRect } from "./scene-graph";

export function containerOnlyNeedsDropShadowGroup(
  opacity: number,
  blendMode: string,
  adjust: DesignElement["adjust"],
  effects: readonly Effect[]
): boolean {
  if (opacity < 1) return false;
  if (blendMode && blendMode !== "normal" && blendMode !== "pass-through") return false;
  if (adjust && !isNeutralColorFilter(adjust)) return false;
  let hasDrop = false;
  for (let i = 0; i < effects.length; i++) {
    const t = effects[i]?.type;
    if (t === "layer-blur" || t === "inner-shadow" || t === "tear" || t === "liquid-glass") {
      return false;
    }
    if (t === "drop-shadow") hasDrop = true;
  }
  return hasDrop;
}

export function hasOpaqueCoverageFill(fills: readonly Paint[]): boolean {
  for (let i = 0; i < fills.length; i++) {
    const f = fills[i];
    if (!f || f.enabled === false) continue;
    if ((f.opacity ?? 1) < 0.999) continue;
    if (f.blendMode && f.blendMode !== "normal") continue;
    if (f.type === "solid") {
      if (parseColorAlpha(f.color).alphaPct >= 99.9) return true;
    } else if (isGradientPaint(f)) {
      const stops = getGradientStops(f);
      if (stops.length > 0 && stops.every((st) => parseColorAlpha(st.color).alphaPct >= 99.9)) {
        return true;
      }
    }
  }
  return false;
}

export function hasOutsideStroke(strokes: readonly any[]): boolean {
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i];
    if (!s || s.enabled === false) continue;
    if ((typeof s.opacity === "number" ? s.opacity : 1) <= 0.001) continue;
    const align = s.align || "center";
    if (align !== "inside") return true;
  }
  return false;
}

export function descendantsFitInsideOpaqueBox(
  node: RenderNode,
  nodes: readonly RenderNode[],
  el: DesignElement,
  instanceBox: InstanceBox | null
): boolean {
  const m = node.worldMatrix;
  if (Math.abs(m.b) > 1e-4 || Math.abs(m.c) > 1e-4 || m.a <= 0 || m.d <= 0) return false;
  if (node.width <= 0 || node.height <= 0) return false;
  const br =
    node.type === "instance"
      ? instanceBox?.borderRadius ?? (el as { borderRadius?: unknown }).borderRadius
      : (el as { borderRadius?: unknown }).borderRadius;
  const brY =
    node.type === "instance" ? instanceBox?.borderRadiusY : (el as { borderRadiusY?: unknown }).borderRadiusY;
  const [[tlX, trX, brX, blX], [tlY, trY, brY2, blY]] = cornerRadiiXYOf(
    br as any,
    brY as any,
    node.width,
    node.height
  );
  const rx = Math.max(tlX, trX, brX, blX) * m.a;
  const ry = Math.max(tlY, trY, brY2, blY) * m.d;
  const x0 = node.minX;
  const y0 = node.minY;
  const x1 = node.maxX;
  const y1 = node.maxY;
  const pointInRoundedBox = (px: number, py: number): boolean => {
    if (px < x0 - 0.01 || px > x1 + 0.01 || py < y0 - 0.01 || py > y1 + 0.01) return false;
    if (rx <= 0.01 || ry <= 0.01) return true;
    const dx = Math.max(0, x0 + rx - px, px - (x1 - rx));
    const dy = Math.max(0, y0 + ry - py, py - (y1 - ry));
    if (dx <= 0 || dy <= 0) return true;
    return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1.001;
  };
  for (let k = node.index + 1; k <= node.subtreeEndIndex; k++) {
    const desc = nodes[k];
    if (desc.isMask) continue;
    if (
      desc.fills.length === 0 &&
      desc.strokes.length === 0 &&
      desc.effects.length === 0 &&
      desc.type !== "text" &&
      desc.type !== "video" &&
      desc.type !== "code"
    ) {
      continue;
    }
    const useGeom = desc.strokes.length === 0 && desc.effects.length === 0;
    const bx0 = useGeom ? desc.minX : desc.paintMinX;
    const by0 = useGeom ? desc.minY : desc.paintMinY;
    const bx1 = useGeom ? desc.maxX : desc.paintMaxX;
    const by1 = useGeom ? desc.maxY : desc.paintMaxY;
    if (
      !pointInRoundedBox(bx0, by0) ||
      !pointInRoundedBox(bx1, by0) ||
      !pointInRoundedBox(bx1, by1) ||
      !pointInRoundedBox(bx0, by1)
    ) {
      return false;
    }
  }
  return true;
}

export function computeMaskOpaqueRect(
  el: DesignElement,
  worldMatrix: Matrix2D,
  boxW: number,
  boxH: number,
  fills: readonly Paint[],
  opacity: number,
  mode: "alpha" | "luminance",
  invertFlag: boolean,
  hasBlur: boolean,
  hasChildren: boolean
): SceneRect | null {
  if (
    invertFlag ||
    mode !== "alpha" ||
    opacity < 0.999 ||
    hasBlur ||
    hasChildren ||
    el.type !== "rect" ||
    boxW <= 0 ||
    boxH <= 0
  ) {
    return null;
  }
  if (
    Math.abs(worldMatrix.b) > 1e-4 ||
    Math.abs(worldMatrix.c) > 1e-4 ||
    worldMatrix.a <= 0 ||
    worldMatrix.d <= 0
  ) {
    return null;
  }
  const br = (el as RectElement).borderRadius;
  if (
    typeof br === "number"
      ? br > 0.01
      : Boolean(br && Object.values(br).some((v) => typeof v === "number" && v > 0.01))
  ) {
    return null;
  }
  if (fills.length !== 1) return null;
  const f = fills[0];
  if (!f || f.enabled === false || f.type !== "linear-gradient" || (f.opacity ?? 1) < 0.999) return null;
  const rawAngle = ((Number(f.angle ?? 180) % 360) + 360) % 360;
  const snappedAngle = (Math.round(rawAngle / 90) * 90) % 360;
  if (Math.abs(rawAngle - snappedAngle) > 0.5 && Math.abs(rawAngle - 360) > 0.5) return null;
  const stops = getGradientStops(f);
  if (stops.length < 2) return null;

  let bestStart = 0;
  let bestEnd = 0;
  let runStart: number | null = null;
  let runEnd = 0;
  for (let i = 0; i < stops.length; i++) {
    const st = stops[i];
    const off = Math.max(0, Math.min(1, Number(st.offset)));
    const opaque = parseColorAlpha(st.color).alphaPct >= 99.9;
    if (opaque) {
      if (runStart === null) runStart = i === 0 ? 0 : off;
      runEnd = i === stops.length - 1 ? 1 : off;
      if (runEnd - runStart > bestEnd - bestStart) {
        bestStart = runStart;
        bestEnd = runEnd;
      }
    } else {
      runStart = null;
    }
  }
  if (bestEnd - bestStart <= 0.01) return null;

  const x0 = worldMatrix.e;
  const y0 = worldMatrix.f;
  const ww = boxW * worldMatrix.a;
  const wh = boxH * worldMatrix.d;
  if (snappedAngle === 180) {
    return { minX: x0, minY: y0 + wh * bestStart, maxX: x0 + ww, maxY: y0 + wh * bestEnd };
  }
  if (snappedAngle === 0) {
    return { minX: x0, minY: y0 + wh * (1 - bestEnd), maxX: x0 + ww, maxY: y0 + wh * (1 - bestStart) };
  }
  if (snappedAngle === 90) {
    return { minX: x0 + ww * bestStart, minY: y0, maxX: x0 + ww * bestEnd, maxY: y0 + wh };
  }
  return { minX: x0 + ww * (1 - bestEnd), minY: y0, maxX: x0 + ww * (1 - bestStart), maxY: y0 + wh };
}

export function maxLayerBlurMargin(effects: readonly Effect[], scaleEstimate: number): number {
  let m = 0;
  for (let i = 0; i < effects.length; i++) {
    const ef = effects[i];
    if (ef && ef.type === "layer-blur") {
      const b = (Number((ef as { blur?: number }).blur) || 0) * 2.5 + 4;
      if (b * scaleEstimate > m) m = b * scaleEstimate;
    }
  }
  return m;
}

export function clampRectToClips(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  clips: readonly ClipStep[],
  extraMargin = 0
): SceneRect {
  let cMinX = -Infinity;
  let cMinY = -Infinity;
  let cMaxX = Infinity;
  let cMaxY = Infinity;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    if (c.minX > cMinX) cMinX = c.minX;
    if (c.minY > cMinY) cMinY = c.minY;
    if (c.maxX < cMaxX) cMaxX = c.maxX;
    if (c.maxY < cMaxY) cMaxY = c.maxY;
  }
  const limMinX = cMinX - extraMargin;
  const limMinY = cMinY - extraMargin;
  const limMaxX = cMaxX + extraMargin;
  const limMaxY = cMaxY + extraMargin;
  if (minX > limMaxX || maxX < limMinX || minY > limMaxY || maxY < limMinY) {
    const cx = Number.isFinite(cMinX) ? cMinX : minX;
    const cy = Number.isFinite(cMinY) ? cMinY : minY;
    return { minX: cx, minY: cy, maxX: cx, maxY: cy };
  }
  return {
    minX: Math.max(minX, limMinX),
    minY: Math.max(minY, limMinY),
    maxX: Math.min(maxX, limMaxX),
    maxY: Math.min(maxY, limMaxY)
  };
}
