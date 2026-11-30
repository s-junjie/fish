
import type { EdgeFinish, TearInput } from "../dsl/types";
import { edgeProfileShape, edgeScaleOf, edgeStepOf, resolveEdge } from "./edge-profiles";
import { bandD, boxD, curveD, pt, type Point } from "./edge-path";
import { holeGeometry } from "./edge-hole";
import type { EdgeEnv, EdgeRuns, EdgeSpec } from "./edge-profiles/types";
import { clamp, lattice } from "./edge-profiles/noise";

export type { Point };

export interface EdgeGeometry {
  region: string;
  curve: string;
  fringe: string;
  ply: string;
  veil: string;
  points: Point[];
  finish: EdgeFinish;
}

export const EDGE_DEFAULT: Omit<TearInput, "seed"> = {
  side: "right",
  scale: 150,
  roughness: 0.6,
  fiber: 0
};

function awaySign(side: TearInput["side"]): number {
  return side === "right" || side === "bottom" ? 1 : -1;
}

export function edgeGeometry(w: number, h: number, edge: TearInput, ox = 0, oy = 0): EdgeGeometry {
  const spec = resolveEdge(edge);
  const shape = edgeProfileShape(spec.profile);

  const width = Math.max(1, w);
  const height = Math.max(1, h);

  const side = spec.side;
  if (!side) {
    return { region: boxD(ox, oy, width, height), curve: "", fringe: "", ply: "", veil: "", points: [], finish: "none" };
  }

  const s = edgeScaleOf(spec.scale);
  const step = edgeStepOf(s);

  const base = lattice(spec.seed);
  const fibreLattice = lattice(spec.seed * 7919 + 13);

  const vertical = side === "left" || side === "right";
  const length = vertical ? height : width;
  const size = vertical ? width : height;

  const count = Math.max(2, Math.round(length / step));
  const actualStep = length / count;

  const amp = shape.amplitude(spec);
  const away = awaySign(side);

  const atOf = (t: number): number => {
    const one = spec.at;
    if (!Array.isArray(one)) return clamp(one ?? (side === "right" || side === "bottom" ? 1 : 0), 0, 1);
    const f = length > 0 ? clamp(t / length, 0, 1) : 0;
    return clamp(one[0], 0, 1) + (clamp(one[1], 0, 1) - clamp(one[0], 0, 1)) * f;
  };
  const guideOf = (at: number): number => (at >= 1 ? size - amp : at <= 0 ? amp : at * size);

  const L = pt(ox);
  const T = pt(oy);
  const R = pt(ox + width);
  const B = pt(oy + height);

  const regionOf = (first: Point, last: Point, body: string): string => {
    if (side === "right") return `M ${L} ${T} L ${pt(first.x)} ${T} ${body} L ${L} ${B} Z`;
    if (side === "left") return `M ${R} ${T} L ${pt(first.x)} ${T} ${body} L ${R} ${B} Z`;
    if (side === "top") return `M ${L} ${B} L ${L} ${pt(first.y)} ${body} L ${R} ${B} Z`;
    return `M ${L} ${T} L ${L} ${pt(first.y)} ${body} L ${R} ${pt(last.y)} L ${R} ${T} Z`;
  };

  if (amp === 0) {
    const g0 = guideOf(atOf(0));
    const g1 = guideOf(atOf(length));
    const first: Point = vertical ? { x: g0 + ox, y: oy } : { x: ox, y: g0 + oy };
    const last: Point = vertical ? { x: g1 + ox, y: oy + height } : { x: ox + width, y: g1 + oy };
    const cut = `M ${pt(first.x)} ${pt(first.y)} L ${pt(last.x)} ${pt(last.y)}`;
    return {
      region: regionOf(first, last, cut.slice(cut.indexOf("L"))),
      curve: cut,
      fringe: "",
      ply: "",
      veil: "",
      points: [first, last],
      finish: shape.finish
    };
  }

  const offsetOf = (which: EdgeSpec, t: number): number => {
    const at = atOf(t);
    const outer = at <= 0 || at >= 1;
    const raw = shape.offset(which, { t, base, away, outer });
    if (!outer || !shape.plies || which.fiber <= 0) return raw;
    const a = shape.amplitude(which);
    if (a <= 0) return raw;
    const headroom = Math.min(a * 0.62, (8.5 + 9.5 * which.fiber) * Math.min(1.25, s / 120));
    return raw * ((2 * a - headroom) / (2 * a)) - away * (headroom * 0.5);
  };

  const runs: EdgeRuns = { t: [], offset: [] };
  const posArr: number[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i * actualStep;
    const o = offsetOf(spec, t);
    runs.t.push(t);
    runs.offset.push(o);
    posArr.push(clamp(guideOf(atOf(t)) + o, 0, size));
  }

  const env: EdgeEnv = { fibre: fibreLattice, away, maxAmp: amp, offsetOf };
  const plyRuns = shape.plies ? shape.plies(spec, runs, env) : null;

  const points: Point[] = [];
  const innerPts: Point[] = [];
  const fringePts: Point[] = [];
  const plyPts: Point[] = [];
  const veilPts: Point[] = [];

  for (let i = 0; i <= count; i++) {
    const t = runs.t[i];
    const pos = posArr[i];
    const maxOutRoom = Math.max(0, (away > 0 ? size - pos : pos) - 0.35);
    const maxInRoom = Math.max(0, (away > 0 ? pos : size - pos) - 0.35);
    const w1 = plyRuns ? plyRuns.s1[i] : 0;
    const w2 = plyRuns ? plyRuns.s2[i] : 0;
    const w3 = plyRuns ? plyRuns.s3[i] : 0;

    const tuck = -Math.min(0.45, w3 * 0.3, maxInRoom) * away;
    const f1 = Math.min(w1, maxOutRoom) * away;
    const f2 = Math.min(w2, maxOutRoom) * away;
    const f3 = Math.min(w3, maxOutRoom) * away;

    if (vertical) {
      points.push({ x: pos + ox, y: t + oy });
      innerPts.push({ x: pos + tuck + ox, y: t + oy });
      fringePts.push({ x: pos + f1 + ox, y: t + oy });
      plyPts.push({ x: pos + f2 + ox, y: t + oy });
      veilPts.push({ x: pos + f3 + ox, y: t + oy });
    } else {
      points.push({ x: t + ox, y: pos + oy });
      innerPts.push({ x: t + ox, y: pos + tuck + oy });
      fringePts.push({ x: t + ox, y: pos + f1 + oy });
      plyPts.push({ x: t + ox, y: pos + f2 + oy });
      veilPts.push({ x: t + ox, y: pos + f3 + oy });
    }
  }

  const curve = curveD(points, shape.tension ?? 1 / 10);
  const first = points[0];
  const last = points[points.length - 1];
  const body = curve.slice(curve.indexOf("C") >= 0 ? curve.indexOf("C") : curve.length);

  const region = regionOf(first, last, body);

  const hasFibre = plyRuns !== null && spec.fiber > 0;
  return {
    region,
    curve,
    fringe: hasFibre ? bandD(innerPts, fringePts) : "",
    ply: hasFibre ? bandD(innerPts, plyPts) : "",
    veil: hasFibre ? bandD(innerPts, veilPts) : "",
    points,
    finish: shape.finish
  };
}

const cache = new Map<string, EdgeGeometry>();
const CACHE_LIMIT = 256;

export function edgeFor(
  id: string,
  slot: number,
  x: number,
  y: number,
  w: number,
  h: number,
  edge: TearInput
): EdgeGeometry {
  const key =
    `${id}|${slot}|${Math.round(x)}|${Math.round(y)}|${Math.round(w)}|${Math.round(h)}|` +
    `${edge.side ?? ""}|${Array.isArray(edge.at) ? edge.at.join(",") : edge.at ?? ""}|` +
    `${edge.profile ?? "torn"}|${edge.scale}|${edge.roughness ?? ""}|${edge.fiber ?? ""}|${edge.seed}|` +
    `${edge.form ?? ""}|${edge.inset ?? ""}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const loop = edge.form === "hole" || edge.form === "scrap";
  const next = loop ? holeGeometry(w, h, edge, x, y) : edgeGeometry(w, h, edge, x, y);
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, next);
  return next;
}
