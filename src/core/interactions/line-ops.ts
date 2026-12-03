import { DesignElement } from "../dsl/types";
import {
  isLineElement,
  LineElementLike,
  elementAABB,
  placeChildAt
} from "../geometry/element-bounds";
import { invert, transformVector } from "../geometry/matrix";
import { elementTransformMatrix } from "../geometry/transforms";

export { isLineElement, elementAABB, placeChildAt };
export type { LineElementLike };

const round2 = (v: number): number => Math.round(v * 100) / 100;

const normalizeDeg = (deg: number): number => ((deg % 360) + 360) % 360;

const hasLineDistortion = (el: LineElementLike): boolean =>
  Boolean(el.flipX) ||
  Boolean(el.flipY) ||
  Boolean(el.skewX) ||
  Boolean(el.skewY) ||
  (el.scaleX ?? 1) !== 1 ||
  (el.scaleY ?? 1) !== 1;

const withCanonicalRotation = (el: LineElementLike, angleDeg: number): LineElementLike => {
  const norm = round2(normalizeDeg(angleDeg));
  if (Math.abs(norm) > 0.01 && Math.abs(norm - 360) > 0.01) {
    return { ...el, rotation: norm };
  }
  const next = { ...el };
  delete next.rotation;
  return next;
};

export function lineLength(el: Pick<LineElementLike, "dx" | "dy">): number {
  return Math.hypot(el.dx, el.dy);
}

export function moveElementTo(el: DesignElement, x: number, y: number): DesignElement {
  return { ...el, x, y };
}

export function translateElement(el: DesignElement, ddx: number, ddy: number): DesignElement {
  return { ...el, x: el.x + ddx, y: el.y + ddy };
}

export function setLineEndpoint(
  el: LineElementLike,
  which: "start" | "end",
  px: number,
  py: number
): LineElementLike {
  if (which === "start") {
    const absEndX = el.x + el.dx;
    const absEndY = el.y + el.dy;
    const newDx = absEndX - px;
    const newDy = absEndY - py;
    return {
      ...el,
      x: px,
      y: py,
      dx: newDx,
      dy: newDy,
      width: Math.abs(newDx),
      height: Math.abs(newDy)
    };
  }
  const newDx = px - el.x;
  const newDy = py - el.y;
  return {
    ...el,
    dx: newDx,
    dy: newDy,
    width: Math.abs(newDx),
    height: Math.abs(newDy)
  };
}

export function setLineEndpoints(
  el: LineElementLike,
  p0: { x: number; y: number },
  p1: { x: number; y: number }
): LineElementLike {
  const ox = el.offsetX || 0;
  const oy = el.offsetY || 0;
  const nextX = ox ? round2(p0.x - ox) : p0.x;
  const nextY = oy ? round2(p0.y - oy) : p0.y;
  const rawDx = p1.x - p0.x;
  const rawDy = p1.y - p0.y;
  if (!hasLineDistortion(el)) {
    const length = round2(Math.hypot(rawDx, rawDy));
    const base: LineElementLike = {
      ...el,
      x: nextX,
      y: nextY,
      dx: length,
      dy: 0,
      width: length,
      height: 0
    };
    if (rawDx === 0 && rawDy === 0) return base;
    return withCanonicalRotation(base, (Math.atan2(rawDy, rawDx) * 180) / Math.PI);
  }
  let dx = round2(rawDx);
  let dy = round2(rawDy);
  const inv = invert(elementTransformMatrix({ ...el, offsetX: 0, offsetY: 0 }, 0, 0));
  if (inv) {
    const local = transformVector(inv, { x: rawDx, y: rawDy });
    dx = round2(local.x);
    dy = round2(local.y);
  }
  return {
    ...el,
    x: nextX,
    y: nextY,
    dx,
    dy,
    width: Math.abs(dx),
    height: Math.abs(dy)
  };
}

export function setLineLength(el: LineElementLike, length: number): LineElementLike {
  const len = Math.max(0, round2(length));
  if (el.dy === 0) {
    const sx = el.dx < 0 ? -1 : 1;
    return { ...el, dx: sx * len, dy: 0, width: len, height: 0 };
  }
  if (hasLineDistortion(el)) {
    const curLen = Math.hypot(el.dx, el.dy);
    if (curLen <= 0) return { ...el, dx: len, dy: 0, width: len, height: 0 };
    const factor = len / curLen;
    const dx = round2(el.dx * factor);
    const dy = round2(el.dy * factor);
    return { ...el, dx, dy, width: Math.abs(dx), height: Math.abs(dy) };
  }
  const angleDeg = (el.rotation || 0) + (Math.atan2(el.dy, el.dx) * 180) / Math.PI;
  return withCanonicalRotation({ ...el, dx: len, dy: 0, width: len, height: 0 }, angleDeg);
}

export function setLineSize(el: LineElementLike, width: number, height: number): LineElementLike {
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));
  const sx = el.dx >= 0 ? 1 : -1;
  const sy = el.dy >= 0 ? 1 : -1;
  return { ...el, dx: sx * w, dy: sy * h, width: w, height: h };
}

export function mirrorElement(el: DesignElement, axis: "h" | "v", center: number): DesignElement {
  if (isLineElement(el)) {
    if (axis === "h") {
      const newX = Math.round(2 * center - el.x - el.dx);
      return { ...el, x: newX, dx: -el.dx };
    }
    const newY = Math.round(2 * center - el.y - el.dy);
    return { ...el, y: newY, dy: -el.dy };
  }
  if (axis === "h") {
    const elCx = el.x + el.width / 2;
    return {
      ...el,
      x: Math.round(center - (elCx - center) - el.width / 2),
      flipX: !el.flipX
    };
  }
  const elCy = el.y + el.height / 2;
  return {
    ...el,
    y: Math.round(center - (elCy - center) - el.height / 2),
    flipY: !el.flipY
  };
}
