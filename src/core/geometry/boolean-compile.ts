import { parsePathData, computePathBounds } from "./path-data";
import { splitSubpaths } from "./path-ops";
import {
  applyVertexCornerRadii,
  compileVectorNetwork,
  networkToPathData,
  pathDataToNetwork
} from "./vector-network";
import { ellipseToPathData, polygonToPathData, rectToPathData, starToPathData } from "./shape-path";
import type { BooleanElement, DesignElement, PathElement, VectorNetwork } from "../dsl/types";
import { elementPivot, elementTransformMatrix } from "./transforms";
import { isIdentityMatrix, transformPoint } from "./matrix";
import { elementRotatedAABB } from "./element-bounds";
import {
  booleanMultiPolygons,
  DEFAULT_CURVE_SAMPLES,
  ellipseRing,
  pathModelRing,
  pathRing,
  polygonRing,
  PREVIEW_CURVE_SAMPLES,
  rectRing,
  ringsBounds,
  ringsToFittedPath,
  ringsToMultiPolygon,
  ringsToPolylinePath,
  type MultiPolygon,
  type Ring
} from "./boolean-rings";

const MAX_BOOLEAN_DEPTH = 16;
const BOUND_EPS = 0.01;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface CompiledBoolean {
  d: string;
  fillRule: "evenodd";
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  isEmpty: boolean;
  rings: Array<[number, number][]>;
}

const EMPTY_COMPILED: CompiledBoolean = {
  d: "",
  fillRule: "evenodd",
  bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
  isEmpty: true,
  rings: []
};

const compileCache = new WeakMap<BooleanElement, CompiledBoolean>();
const multiPolygonCache = new WeakMap<CompiledBoolean, MultiPolygon>();

const compiledSubpaths = (d: string, x: number, y: number, samples: number): Ring[] => {
  const model = parsePathData(d);
  if (!model) return [];
  return splitSubpaths(model)
    .map((part) => pathModelRing(part, x, y, samples))
    .filter((r) => r.length >= 3);
};

function localRings(el: DesignElement, preview = false, depth = 0): Ring[] {
  const samples = preview ? PREVIEW_CURVE_SAMPLES : DEFAULT_CURVE_SAMPLES;
  if (el.type === "rect") {
    if ((el.cornerSmoothing && el.cornerSmoothing > 0) || el.borderRadiusY !== undefined) {
      const ring = pathRing(rectToPathData(el), el.x, el.y, samples);
      if (ring) return [ring];
    }
    const r = el.borderRadius;
    const radii: [number, number, number, number] = Array.isArray(r) ? r : [r || 0, r || 0, r || 0, r || 0];
    return [rectRing(el.x, el.y, el.width, el.height, radii, preview ? 4 : 8)];
  }
  if (el.type === "ellipse") {
    const hasArc =
      (el.sweep !== undefined && el.sweep < 360) ||
      (el.innerRadius !== undefined && el.innerRadius > 0) ||
      (el.gap !== undefined && el.gap > 0);
    if (hasArc) return compiledSubpaths(ellipseToPathData(el), el.x, el.y, samples);
    return [ellipseRing(el.x + el.width / 2, el.y + el.height / 2, el.width / 2, el.height / 2, samples)];
  }
  if (el.type === "polygon") {
    if ((el.borderRadius && el.borderRadius > 0) || (el.cornerSmoothing && el.cornerSmoothing > 0)) {
      const ring = pathRing(polygonToPathData(el), el.x, el.y, samples);
      return ring ? [ring] : [];
    }
    return [polygonRing(el.x, el.y, el.width, el.height, el.sides || 5)];
  }
  if (el.type === "star") {
    const ring = pathRing(starToPathData(el), el.x, el.y, samples);
    return ring ? [ring] : [];
  }
  if (el.type === "path") {
    const pathEl = el as PathElement;
    if (pathEl.network) {
      const compiled = compileVectorNetwork(pathEl.network);
      const rings = compiled.fillRegions.flatMap((region) => compiledSubpaths(region.d, el.x, el.y, samples));
      return rings.length > 0 ? rings : compiledSubpaths(compiled.outlineD, el.x, el.y, samples);
    }
    return compiledSubpaths(pathEl.d || "", el.x, el.y, samples);
  }
  if (el.type === "text" && el.outline?.d) {
    return compiledSubpaths(el.outline.d, el.x, el.y, samples);
  }
  if (el.type === "boolean") {
    return compileBooleanInternal(el, preview, depth + 1).rings.map((ring) =>
      ring.map(([px, py]) => [px + el.x, py + el.y] as [number, number])
    );
  }
  return [];
}

function transformRings(el: DesignElement, rings: Ring[]): Ring[] {
  if (rings.length === 0) return rings;
  const pivot = elementPivot(el);
  const m = elementTransformMatrix(el, pivot.x, pivot.y);
  if (isIdentityMatrix(m)) return rings;
  return rings.map((ring) =>
    ring.map(([px, py]) => {
      const p = transformPoint(m, { x: px, y: py });
      return [p.x, p.y] as [number, number];
    })
  );
}

export function elementToRings(
  el: DesignElement,
  options?: { preview?: boolean; depth?: number }
): Ring[] {
  const depth = options?.depth ?? 0;
  if (depth > MAX_BOOLEAN_DEPTH) return [];
  return transformRings(el, localRings(el, options?.preview ?? false, depth));
}

export function elementToMultiPolygon(
  el: DesignElement,
  options?: { preview?: boolean; depth?: number }
): MultiPolygon {
  const depth = options?.depth ?? 0;
  if (depth > MAX_BOOLEAN_DEPTH) return [];
  if (el.type === "boolean") {
    const compiled = compileBooleanInternal(el, options?.preview ?? false, depth + 1);
    if (compiled.isEmpty) return [];
    const cachedMp = multiPolygonCache.get(compiled);
    const mp = cachedMp ?? ringsToMultiPolygon(compiled.rings);
    const pivot = elementPivot(el);
    const m = elementTransformMatrix(el, pivot.x, pivot.y);
    const identity = isIdentityMatrix(m);
    return mp.map((poly) =>
      poly.map((ring) =>
        ring.map(([px, py]) => {
          const lx = px + el.x;
          const ly = py + el.y;
          if (identity) return [lx, ly] as [number, number];
          const p = transformPoint(m, { x: lx, y: ly });
          return [p.x, p.y] as [number, number];
        })
      )
    );
  }
  return ringsToMultiPolygon(elementToRings(el, options));
}

function applyBooleanCornerRadius(d: string, radius: number): string {
  const net = pathDataToNetwork(d, "evenodd");
  if (net.vertices.length === 0 || net.segments.length === 0) return d;
  const deg = new Array<number>(net.vertices.length).fill(0);
  for (const s of net.segments) {
    if (s.start >= 0 && s.start < deg.length) deg[s.start]++;
    if (s.end >= 0 && s.end < deg.length) deg[s.end]++;
  }
  const withRadii: VectorNetwork = {
    ...net,
    vertices: net.vertices.map((v, idx) => (deg[idx] === 2 ? { ...v, cornerRadius: radius } : v))
  };
  const expanded = applyVertexCornerRadii(withRadii);
  return networkToPathData(expanded) || d;
}

function compileBooleanInternal(
  el: BooleanElement,
  preview: boolean,
  depth: number
): CompiledBoolean {
  if (depth > MAX_BOOLEAN_DEPTH) return EMPTY_COMPILED;
  if (!preview) {
    const cached = compileCache.get(el);
    if (cached) return cached;
  }

  const childGeoms: MultiPolygon[] = [];
  for (const child of el.children || []) {
    if (child.visible === false) continue;
    const mp = elementToMultiPolygon(child, { preview, depth: depth + 1 });
    if (mp.length > 0) childGeoms.push(mp);
  }

  if (childGeoms.length === 0) {
    if (!preview) compileCache.set(el, EMPTY_COMPILED);
    return EMPTY_COMPILED;
  }

  const resultMp = booleanMultiPolygons(el.booleanOp, childGeoms);
  const rings: Ring[] = [];
  for (const poly of resultMp) {
    for (const ring of poly) {
      if (ring.length >= 3) rings.push(ring);
    }
  }

  const rawBounds = ringsBounds(rings);
  if (!rawBounds || rings.length === 0) {
    if (!preview) compileCache.set(el, EMPTY_COMPILED);
    return EMPTY_COMPILED;
  }

  let d = preview ? ringsToPolylinePath(rings) : ringsToFittedPath(rings);
  let bounds = rawBounds;
  let finalRings = rings;
  let finalMp = resultMp;
  if (!preview && el.borderRadius && el.borderRadius > 0 && d) {
    d = applyBooleanCornerRadius(d, el.borderRadius);
    const parsedRounded = parsePathData(d);
    if (parsedRounded) bounds = computePathBounds(parsedRounded);
    const roundedRings = compiledSubpaths(d, 0, 0, DEFAULT_CURVE_SAMPLES);
    if (roundedRings.length > 0) {
      finalRings = roundedRings;
      finalMp = ringsToMultiPolygon(roundedRings);
    }
  }

  const result: CompiledBoolean = {
    d,
    fillRule: "evenodd",
    bounds,
    isEmpty: !d,
    rings: finalRings
  };
  multiPolygonCache.set(result, finalMp);
  if (!preview) compileCache.set(el, result);
  return result;
}

export function compileBooleanElement(
  el: BooleanElement,
  options?: { preview?: boolean }
): CompiledBoolean {
  return compileBooleanInternal(el, options?.preview ?? false, 0);
}

function fallbackChildrenBounds(el: BooleanElement): { minX: number; minY: number; maxX: number; maxY: number } {
  const children = el.children || [];
  const visible = children.filter((c) => c.visible !== false);
  const pool = visible.length > 0 ? visible : children;
  if (pool.length === 0) {
    return { minX: 0, minY: 0, maxX: Math.max(1, el.width), maxY: Math.max(1, el.height) };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const child of pool) {
    const b = elementRotatedAABB(child);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.width > maxX) maxX = b.x + b.width;
    if (b.y + b.height > maxY) maxY = b.y + b.height;
  }
  return {
    minX,
    minY,
    maxX: Math.max(minX + 1, maxX),
    maxY: Math.max(minY + 1, maxY)
  };
}

export function syncBooleanBounds(el: BooleanElement): BooleanElement {
  let childrenChanged = false;
  const syncedChildren = (el.children || []).map((child) => {
    if (child.type !== "boolean") return child;
    const next = syncBooleanBounds(child);
    if (next !== child) childrenChanged = true;
    return next;
  });

  const baseEl = childrenChanged ? { ...el, children: syncedChildren } : el;
  const compiled = compileBooleanElement(baseEl);
  const target = compiled.isEmpty ? fallbackChildrenBounds(baseEl) : compiled.bounds;
  const newW = Math.max(1, round2(target.maxX - target.minX));
  const newH = Math.max(1, round2(target.maxY - target.minY));
  const dx = round2(target.minX);
  const dy = round2(target.minY);

  const unchanged =
    Math.abs(target.minX) < BOUND_EPS &&
    Math.abs(target.minY) < BOUND_EPS &&
    Math.abs(newW - baseEl.width) < BOUND_EPS &&
    Math.abs(newH - baseEl.height) < BOUND_EPS;

  if (unchanged) return baseEl;

  const oldPivot = elementPivot(baseEl);
  const oldM = elementTransformMatrix(baseEl, oldPivot.x, oldPivot.y);
  const anchorInParent = transformPoint(oldM, { x: baseEl.x + dx, y: baseEl.y + dy });
  const zeroM = elementTransformMatrix({ ...baseEl, x: 0, y: 0, width: newW, height: newH }, newW / 2, newH / 2);
  const zeroOrigin = transformPoint(zeroM, { x: 0, y: 0 });
  const newX = round2(anchorInParent.x - zeroOrigin.x);
  const newY = round2(anchorInParent.y - zeroOrigin.y);

  const shiftedChildren =
    dx === 0 && dy === 0
      ? syncedChildren
      : syncedChildren.map((child) => ({
          ...child,
          x: round2(child.x - dx),
          y: round2(child.y - dy)
        }));

  return {
    ...baseEl,
    x: newX,
    y: newY,
    width: newW,
    height: newH,
    children: shiftedChildren
  };
}

export function flattenBooleanElement(el: BooleanElement): PathElement {
  const synced = syncBooleanBounds(el);
  const compiled = compileBooleanElement(synced);
  const {
    booleanOp: _op,
    children: _children,
    borderRadius: _radius,
    type: _type,
    ...rest
  } = synced;

  const hasGeometry = !compiled.isEmpty && compiled.d.length > 0;
  return {
    ...rest,
    type: "path",
    fillRule: "evenodd",
    ...(hasGeometry ? { network: pathDataToNetwork(compiled.d, "evenodd") } : { d: "" })
  };
}
