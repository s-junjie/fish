import * as polygonClippingNs from "polygon-clipping";
import { parsePathData, serializePathData, EditablePath, EditableSegment, Pt } from "./path-data";
import { fitRingToEdges } from "./curve-fit";
import type { BooleanOp } from "../dsl/types";

interface PolygonClippingApi {
  union(geom: unknown, ...geoms: unknown[]): unknown;
  difference(geom: unknown, ...geoms: unknown[]): unknown;
  intersection(geom: unknown, ...geoms: unknown[]): unknown;
  xor(geom: unknown, ...geoms: unknown[]): unknown;
}

const pc: PolygonClippingApi =
  (polygonClippingNs as unknown as { default?: PolygonClippingApi }).default ??
  (polygonClippingNs as unknown as PolygonClippingApi);

export type Ring = [number, number][];
export type Polygon = Ring[];
export type MultiPolygon = Polygon[];

export const DEFAULT_CURVE_SAMPLES = 20;
export const PREVIEW_CURVE_SAMPLES = 8;
const CORNER_SAMPLES = 8;

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function rectRing(
  x: number,
  y: number,
  width: number,
  height: number,
  radii: [number, number, number, number] = [0, 0, 0, 0],
  cornerSamples = CORNER_SAMPLES
): Ring {
  const r = radii.map((v) => Math.max(0, Math.min(v, Math.min(width, height) / 2)));
  const pts: Ring = [];
  const arc = (cx: number, cy: number, from: number, to: number, radius: number) => {
    for (let i = 0; i <= cornerSamples; i++) {
      const a = from + ((to - from) * i) / cornerSamples;
      pts.push([cx + Math.cos(a) * radius, cy + Math.sin(a) * radius]);
    }
  };
  const [tl, tr, br, bl] = r;
  arc(x + tl, y + tl, Math.PI, (3 * Math.PI) / 2, tl);
  arc(x + width - tr, y + tr, (3 * Math.PI) / 2, 2 * Math.PI, tr);
  arc(x + width - br, y + height - br, 0, Math.PI / 2, br);
  arc(x + bl, y + height - bl, Math.PI / 2, Math.PI, bl);
  return dedupeRing(pts);
}

export function ellipseRing(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  curveSamples = DEFAULT_CURVE_SAMPLES
): Ring {
  const pts: Ring = [];
  const steps = curveSamples * 4;
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return dedupeRing(pts);
}

export function polygonRing(
  x: number,
  y: number,
  width: number,
  height: number,
  sides: number
): Ring {
  const n = Math.min(24, Math.max(3, Math.round(sides) || 5));
  const rx = width / 2;
  const ry = height / 2;
  const pts: Ring = [];
  for (let i = 0; i < n; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / n;
    pts.push([x + rx + rx * Math.cos(angle), y + ry + ry * Math.sin(angle)]);
  }
  return dedupeRing(pts);
}

export function pathRing(
  d: string,
  offsetX = 0,
  offsetY = 0,
  curveSamples = DEFAULT_CURVE_SAMPLES
): Ring | null {
  const model = parsePathData(d);
  if (!model || model.segments.length === 0) return null;
  return pathModelRing(model, offsetX, offsetY, curveSamples);
}

export function pathModelRing(
  model: EditablePath,
  offsetX = 0,
  offsetY = 0,
  curveSamples = DEFAULT_CURVE_SAMPLES
): Ring {
  const pts: Ring = [];
  const at = (p: Pt): [number, number] => [p.x + offsetX, p.y + offsetY];
  const cur = model.anchors[0];
  if (!cur) return pts;
  pts.push(at(cur));
  for (const seg of model.segments) {
    const a = model.anchors[seg.a];
    const b = model.anchors[seg.b];
    if (!a || !b) continue;
    if (seg.kind === "line") {
      pts.push(at(b));
    } else if (seg.kind === "quad") {
      for (let i = 1; i <= curveSamples; i++) {
        const t = i / curveSamples;
        const u = 1 - t;
        pts.push(at({
          x: u * u * a.x + 2 * u * t * seg.c.x + t * t * b.x,
          y: u * u * a.y + 2 * u * t * seg.c.y + t * t * b.y
        }));
      }
    } else {
      for (let i = 1; i <= curveSamples; i++) {
        const t = i / curveSamples;
        const u = 1 - t;
        pts.push(at({
          x: u * u * u * a.x + 3 * u * u * t * seg.ca.x + 3 * u * t * t * seg.cb.x + t * t * t * b.x,
          y: u * u * u * a.y + 3 * u * u * t * seg.ca.y + 3 * u * t * t * seg.cb.y + t * t * t * b.y
        }));
      }
    }
  }
  return dedupeRing(pts);
}

export function dedupeRing(pts: Ring): Ring {
  const out: Ring = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.abs(prev[0] - p[0]) > 1e-6 || Math.abs(prev[1] - p[1]) > 1e-6) {
      out.push(p);
    }
  }
  while (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(first[0] - last[0]) <= 1e-6 && Math.abs(first[1] - last[1]) <= 1e-6) {
      out.pop();
    } else break;
  }
  return out;
}

function pointInRing(px: number, py: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function ringAbsArea(ring: Ring): number {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(area) * 0.5;
}

export function ringsToMultiPolygon(rings: Ring[]): MultiPolygon {
  const valid = rings.filter((r) => r.length >= 3);
  if (valid.length === 0) return [];
  if (valid.length === 1) return [[valid[0]]];
  const indexed = valid.map((ring) => ({ ring, area: ringAbsArea(ring) }));
  indexed.sort((a, b) => b.area - a.area);

  const depths = new Array<number>(indexed.length).fill(0);
  const parents = new Array<number>(indexed.length).fill(-1);
  for (let i = 1; i < indexed.length; i++) {
    const probe = indexed[i].ring[0];
    for (let j = i - 1; j >= 0; j--) {
      if (pointInRing(probe[0], probe[1], indexed[j].ring)) {
        parents[i] = j;
        depths[i] = depths[j] + 1;
        break;
      }
    }
  }

  const polysByOuter = new Map<number, Polygon>();
  for (let i = 0; i < indexed.length; i++) {
    if (depths[i] % 2 === 0) {
      polysByOuter.set(i, [indexed[i].ring]);
    } else {
      const outerIdx = parents[i];
      const poly = polysByOuter.get(outerIdx);
      if (poly) poly.push(indexed[i].ring);
    }
  }
  return [...polysByOuter.values()];
}

export function booleanMultiPolygons(op: BooleanOp, geoms: MultiPolygon[]): MultiPolygon {
  const inputs = geoms.filter((mp) => mp.some((poly) => poly.some((r) => r.length >= 3)));
  if (inputs.length === 0) return [];
  let acc: MultiPolygon = inputs[0];
  for (let i = 1; i < inputs.length; i++) {
    const clip = inputs[i];
    const raw =
      op === "union"
        ? pc.union(acc, clip)
        : op === "subtract"
          ? pc.difference(acc, clip)
          : op === "intersect"
            ? pc.intersection(acc, clip)
            : pc.xor(acc, clip);
    acc = (raw ?? []) as MultiPolygon;
    if (acc.length === 0) return [];
  }
  return acc;
}

export function booleanPolygons(op: BooleanOp, polygons: Ring[][]): Ring[] {
  const out: Ring[] = [];
  for (const poly of booleanMultiPolygons(op, polygons.map((p) => [p]))) {
    out.push(...poly);
  }
  return out;
}

export function booleanRings(op: BooleanOp, rings: Ring[]): Ring[] {
  return booleanPolygons(op, rings.map((r) => [r] as Ring[]));
}

export interface RingPathData {
  d: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function ringsBounds(rings: Ring[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const valid = rings.filter((r) => r.length >= 3);
  if (valid.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of valid) {
    for (const [px, py] of ring) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

export function ringsToPolylinePath(rings: Ring[]): string {
  const parts: string[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const cmds = [`M ${r2(ring[0][0])} ${r2(ring[0][1])}`];
    for (let i = 1; i < ring.length; i++) {
      cmds.push(`L ${r2(ring[i][0])} ${r2(ring[i][1])}`);
    }
    cmds.push("Z");
    parts.push(cmds.join(" "));
  }
  return parts.join(" ");
}

export function ringsToFittedPath(rings: Ring[], offsetX = 0, offsetY = 0): string {
  const local = (p: Pt): Pt => ({ x: p.x - offsetX, y: p.y - offsetY });
  const anchors: Array<Pt & { m?: true }> = [];
  const segments: EditableSegment[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const fitted = fitRingToEdges(ring);
    if (!fitted) continue;
    const base = anchors.length;
    for (let i = 0; i < fitted.anchors.length; i++) {
      const p = local(fitted.anchors[i]);
      anchors.push(i === 0 && base > 0 ? { x: p.x, y: p.y, m: true } : { x: p.x, y: p.y });
    }
    let a = base;
    for (let edgeIdx = 0; edgeIdx < fitted.edges.length; edgeIdx++) {
      const edge = fitted.edges[edgeIdx];
      const b = base + edge.toIdx;
      const closes = edgeIdx === fitted.edges.length - 1 ? { zc: true as const } : {};
      if (edge.kind === "line") {
        segments.push({ kind: "line", a, b, ...closes });
      } else {
        segments.push({
          kind: "cubic",
          a,
          b,
          ca: edge.ca ? local(edge.ca) : local(fitted.anchors[b]),
          cb: edge.cb ? local(edge.cb) : local(fitted.anchors[b]),
          ...closes
        });
      }
      a = b;
    }
  }
  if (anchors.length === 0) return "";
  return serializePathData({ anchors, segments, closed: true });
}

export function ringsToPathData(rings: Ring[]): RingPathData | null {
  const bounds = ringsBounds(rings);
  if (!bounds) return null;
  const d = ringsToFittedPath(rings, bounds.minX, bounds.minY);
  if (!d) return null;
  return {
    d,
    x: bounds.minX,
    y: bounds.minY,
    width: Math.max(1, bounds.maxX - bounds.minX),
    height: Math.max(1, bounds.maxY - bounds.minY)
  };
}
