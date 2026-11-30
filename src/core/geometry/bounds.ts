
import type { Matrix2D, Point } from './matrix';
import { transformPoint } from './matrix';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Bounds extends Rect {}

export function getRectCorners(rect: Rect): Point[] {
  const { x, y, width: w, height: h } = rect;
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h }
  ];
}

export function getTransformedCorners(rect: Rect, m: Matrix2D): Point[] {
  return getRectCorners(rect).map((p) => transformPoint(m, p));
}

export function boundingBoxOfPoints(points: Point[]): Rect | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function transformBoundsToAABB(rect: Rect, m: Matrix2D): Rect | null {
  return boundingBoxOfPoints(getTransformedCorners(rect, m));
}
