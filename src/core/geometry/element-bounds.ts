import { DesignElement, ContainerElement } from "../dsl/types";
import { Rect, transformBoundsToAABB } from "./bounds";
import { isContainer } from "./tree-ops";
import { identityMatrix, multiply, transformPoint, translation, type Matrix2D } from "./matrix";
import { elementPivot, elementTransformMatrix, type TransformableBox } from "./transforms";
import { makeProjector, tiltParamsOf, tiltProjectedAABB } from "./projection";

export type LineElementLike = Extract<DesignElement, { type: "line" | "arrow" }>;

export function isLineElement(el: DesignElement): el is LineElementLike {
  return el.type === "line" || el.type === "arrow";
}

export function elementAABB(el: DesignElement): Rect {
  if (isLineElement(el)) {
    const x2 = el.x + el.dx;
    const y2 = el.y + el.dy;
    return {
      x: Math.min(el.x, x2),
      y: Math.min(el.y, y2),
      width: Math.abs(el.dx),
      height: Math.abs(el.dy)
    };
  }
  return { x: el.x, y: el.y, width: el.width, height: el.height };
}

export function turnMixOf(el: TransformableBox): [number, number] {
  if (isLineElement(el as DesignElement)) return [1, 0];
  const rad = ((el.rotation || 0) * Math.PI) / 180;
  return [Math.abs(Math.cos(rad)), Math.abs(Math.sin(rad))];
}

export function rotatedSize(
  width: number,
  height: number,
  mix: [number, number]
): { width: number; height: number } {
  const [c, s] = mix;
  return { width: width * c + height * s, height: width * s + height * c };
}

export interface Envelope {
  width: number;
  height: number;
  left: number;
  top: number;
}

export function envelopeOf(el: DesignElement, width: number, height: number): Envelope {
  if (isLineElement(el)) {
    const rad = ((el.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const u = (el.dx >= 0 ? width : -width) * cos - (el.dy >= 0 ? height : -height) * sin;
    const v = (el.dx >= 0 ? width : -width) * sin + (el.dy >= 0 ? height : -height) * cos;
    return { width: Math.abs(u), height: Math.abs(v), left: Math.min(0, u), top: Math.min(0, v) };
  }
  const tilt = tiltParamsOf(el);
  if (tilt) {
    const project = makeProjector(0, 0, Math.max(1, width), Math.max(1, height), tilt);
    const projected = [
      project(0, 0),
      project(width, 0),
      project(width, height),
      project(0, height)
    ];
    if (projected.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) {
      const rad = ((el.rotation || 0) * Math.PI) / 180;
      const cos = rad ? Math.cos(rad) : 1;
      const sin = rad ? Math.sin(rad) : 0;
      const cx = width / 2;
      const cy = height / 2;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [px, py] of projected) {
        const rx = rad ? cx + (px - cx) * cos - (py - cy) * sin : px;
        const ry = rad ? cy + (px - cx) * sin + (py - cy) * cos : py;
        if (rx < minX) minX = rx;
        if (ry < minY) minY = ry;
        if (rx > maxX) maxX = rx;
        if (ry > maxY) maxY = ry;
      }
      return { width: maxX - minX, height: maxY - minY, left: minX, top: minY };
    }
  }
  const env = rotatedSize(width, height, turnMixOf(el));
  return {
    width: env.width,
    height: env.height,
    left: (width - env.width) / 2,
    top: (height - env.height) / 2
  };
}

export function elementRotatedAABB(el: DesignElement): Rect {
  const base = elementAABB(el);
  if (!(el.rotation || 0) && !(el.rotateX || 0) && !(el.rotateY || 0)) return base;
  const env = envelopeOf(el, base.width, base.height);
  return { x: el.x + env.left, y: el.y + env.top, width: env.width, height: env.height };
}

const subtreeBoundsCache = new WeakMap<DesignElement, Rect>();

export function subtreeBounds(el: DesignElement): Rect {
  const cached = subtreeBoundsCache.get(el);
  if (cached) return cached;

  let box = elementAABB(el);
  if (isContainer(el)) {
    for (const child of (el as ContainerElement).children || []) {
      const childBox = subtreeBounds(child);
      const minX = Math.min(box.x, el.x + childBox.x);
      const minY = Math.min(box.y, el.y + childBox.y);
      const maxX = Math.max(box.x + box.width, el.x + childBox.x + childBox.width);
      const maxY = Math.max(box.y + box.height, el.y + childBox.y + childBox.height);
      box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
  }

  subtreeBoundsCache.set(el, box);
  return box;
}

const worldBoundsCache = new WeakMap<DesignElement[], Map<string, Rect>>();

export function worldSubtreeBounds(elements: DesignElement[]): Map<string, Rect> {
  const cached = worldBoundsCache.get(elements);
  if (cached) return cached;

  const map = new Map<string, Rect>();
  const walk = (list: readonly DesignElement[], parentM: Matrix2D) => {
    for (const el of list) {
      const pivot = elementPivot(el);
      const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
      map.set(el.id, transformBoundsToAABB(subtreeBounds(el), worldM)!);
      if (isContainer(el)) walk(el.children || [], multiply(worldM, translation(el.x, el.y)));
    }
  };
  walk(elements, identityMatrix());
  worldBoundsCache.set(elements, map);
  return map;
}

const paintedSubtreeCache = new WeakMap<DesignElement, Rect>();

export function paintedSubtreeBounds(el: DesignElement): Rect {
  const cached = paintedSubtreeCache.get(el);
  if (cached) return cached;

  let box = elementRotatedAABB(el);
  if (isContainer(el)) {
    for (const child of (el as ContainerElement).children || []) {
      const childBox = paintedSubtreeBounds(child);
      const minX = Math.min(box.x, el.x + childBox.x);
      const minY = Math.min(box.y, el.y + childBox.y);
      const maxX = Math.max(box.x + box.width, el.x + childBox.x + childBox.width);
      const maxY = Math.max(box.y + box.height, el.y + childBox.y + childBox.height);
      box = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
  }
  const tiltBox = tiltProjectedAABB(el, box);
  if (tiltBox) {
    box = unionRect(box, tiltBox);
  }

  paintedSubtreeCache.set(el, box);
  return box;
}

export function contentBounds(elements: readonly DesignElement[]): Rect | null {
  const walk = (list: readonly DesignElement[], parentM: Matrix2D, box: Rect | null): Rect | null => {
    for (const el of list) {
      if (el.visible === false) continue;
      const pivot = elementPivot(el);
      const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
      const own = isLineElement(el)
        ? segmentBounds(worldM, el)
        : transformBoundsToAABB(elementAABB(el), worldM)!;
      box = unionRect(box, own);
      if (isContainer(el)) {
        box = walk(el.children || [], multiply(worldM, translation(el.x, el.y)), box);
      }
    }
    return box;
  };
  return walk(elements, identityMatrix(), null);
}

function segmentBounds(m: Matrix2D, el: LineElementLike): Rect {
  const p = transformPoint(m, { x: el.x, y: el.y });
  const q = transformPoint(m, { x: el.x + el.dx, y: el.y + el.dy });
  return {
    x: Math.min(p.x, q.x),
    y: Math.min(p.y, q.y),
    width: Math.abs(q.x - p.x),
    height: Math.abs(q.y - p.y)
  };
}

function unionRect(a: Rect | null, b: Rect): Rect {
  if (!a) return b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y
  };
}

export function shiftChildren(children: DesignElement[], ddx: number, ddy: number): DesignElement[] {
  if (ddx === 0 && ddy === 0) return children;
  return children.map((c) => {
    const next: DesignElement = { ...c, x: c.x + ddx, y: c.y + ddy };
    if ((next.type === "frame" || next.type === "component") && (next as ContainerElement).children?.length) {
      return { ...next, children: shiftChildren((next as ContainerElement).children, ddx, ddy) } as DesignElement;
    }
    return next;
  });
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function placeChildAt(
  child: DesignElement,
  x: number,
  y: number,
  width: number,
  height: number
): DesignElement {
  const rx = round2(x);
  const ry = round2(y);
  if (isLineElement(child)) {
    const w = Math.max(0, round2(width));
    const h = Math.max(0, round2(height));
    const sx = child.dx >= 0 ? 1 : -1;
    const sy = child.dy >= 0 ? 1 : -1;
    if (rx === child.x && ry === child.y && w === child.width && h === child.height) {
      return child;
    }
    return { ...child, x: rx, y: ry, dx: sx * w, dy: sy * h, width: w, height: h };
  }
  const rw = round2(width);
  const rh = round2(height);
  if (rx === child.x && ry === child.y && rw === child.width && rh === child.height) {
    return child;
  }
  return { ...child, x: rx, y: ry, width: rw, height: rh };
}
