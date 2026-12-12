import type { VectorNetwork, VectorPt, VectorSegment } from "../../dsl/types";

export const EPS = 1e-6;

export const round2 = (n: number): number => {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
};

export const ptDist = (a: VectorPt, b: VectorPt): number => Math.hypot(b.x - a.x, b.y - a.y);

export const addPt = (a: VectorPt, b: VectorPt): VectorPt => ({ x: a.x + b.x, y: a.y + b.y });

export const subPt = (a: VectorPt, b: VectorPt): VectorPt => ({ x: a.x - b.x, y: a.y - b.y });

export const scalePt = (p: VectorPt, k: number): VectorPt => ({ x: p.x * k, y: p.y * k });

export const lerpPt = (a: VectorPt, b: VectorPt, t: number): VectorPt => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t
});

export function cleanTangent(t: VectorPt | undefined): VectorPt | undefined {
  if (!t) return undefined;
  const x = round2(t.x);
  const y = round2(t.y);
  return x === 0 && y === 0 ? undefined : { x, y };
}

export function isNonZeroVec(t: VectorPt | undefined, tol = 1e-4): boolean {
  return !!t && Math.hypot(t.x, t.y) > tol;
}

export interface CubicPoints {
  p0: VectorPt;
  c1: VectorPt;
  c2: VectorPt;
  p1: VectorPt;
  isLine: boolean;
}

export function segmentCubic(net: VectorNetwork, segIdx: number, reversed = false): CubicPoints | null {
  const seg = net.segments[segIdx];
  if (!seg) return null;
  const va = net.vertices[seg.start];
  const vb = net.vertices[seg.end];
  if (!va || !vb) return null;
  const ts = seg.tangentStart;
  const te = seg.tangentEnd;
  const isLine = !isNonZeroVec(ts) && !isNonZeroVec(te);
  const p0 = reversed ? { x: vb.x, y: vb.y } : { x: va.x, y: va.y };
  const p1 = reversed ? { x: va.x, y: va.y } : { x: vb.x, y: vb.y };
  const t0 = reversed ? te : ts;
  const t1 = reversed ? ts : te;
  const c1 = isNonZeroVec(t0) ? { x: p0.x + t0!.x, y: p0.y + t0!.y } : { ...p0 };
  const c2 = isNonZeroVec(t1) ? { x: p1.x + t1!.x, y: p1.y + t1!.y } : { ...p1 };
  return { p0, c1, c2, p1, isLine };
}

export function evalCubic(p0: VectorPt, c1: VectorPt, c2: VectorPt, p1: VectorPt, t: number): VectorPt {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const a = uu * u;
  const b = 3 * uu * t;
  const c = 3 * u * tt;
  const d = tt * t;
  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p1.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p1.y
  };
}

export function evalCubicDeriv(p0: VectorPt, c1: VectorPt, c2: VectorPt, p1: VectorPt, t: number): VectorPt {
  const u = 1 - t;
  return {
    x: 3 * u * u * (c1.x - p0.x) + 6 * u * t * (c2.x - c1.x) + 3 * t * t * (p1.x - c2.x),
    y: 3 * u * u * (c1.y - p0.y) + 6 * u * t * (c2.y - c1.y) + 3 * t * t * (p1.y - c2.y)
  };
}

export function evalCubicSecondDeriv(p0: VectorPt, c1: VectorPt, c2: VectorPt, p1: VectorPt, t: number): VectorPt {
  const u = 1 - t;
  return {
    x: 6 * u * (c2.x - 2 * c1.x + p0.x) + 6 * t * (p1.x - 2 * c2.x + c1.x),
    y: 6 * u * (c2.y - 2 * c1.y + p0.y) + 6 * t * (p1.y - 2 * c2.y + c1.y)
  };
}

export function splitCubicAt(
  p0: VectorPt,
  c1: VectorPt,
  c2: VectorPt,
  p1: VectorPt,
  t: number
): {
  left: { p0: VectorPt; c1: VectorPt; c2: VectorPt; p1: VectorPt };
  right: { p0: VectorPt; c1: VectorPt; c2: VectorPt; p1: VectorPt };
  mid: VectorPt;
} {
  const q0 = lerpPt(p0, c1, t);
  const q1 = lerpPt(c1, c2, t);
  const q2 = lerpPt(c2, p1, t);
  const r0 = lerpPt(q0, q1, t);
  const r1 = lerpPt(q1, q2, t);
  const mid = lerpPt(r0, r1, t);
  return {
    left: { p0, c1: q0, c2: r0, p1: mid },
    right: { p0: mid, c1: r1, c2: q2, p1 },
    mid
  };
}

export function cubicExtrema1D(p0: number, p1: number, p2: number, p3: number, out: number[]): void {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  if (Math.abs(a) < EPS) {
    if (Math.abs(b) > EPS) out.push(-c / b);
    return;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return;
  const root = Math.sqrt(disc);
  out.push((-b + root) / (2 * a), (-b - root) / (2 * a));
}

export function cubicApproxLength(c: CubicPoints, steps = 16): number {
  if (c.isLine) return ptDist(c.p0, c.p1);
  let len = 0;
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const pt = evalCubic(c.p0, c.c1, c.c2, c.p1, i / steps);
    len += ptDist(prev, pt);
    prev = pt;
  }
  return len;
}

export function tAtArcLength(c: CubicPoints, targetDist: number, steps = 24): number {
  if (c.isLine) {
    const total = ptDist(c.p0, c.p1);
    return total > EPS ? Math.min(1, Math.max(0, targetDist / total)) : 0;
  }
  let acc = 0;
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const t0 = (i - 1) / steps;
    const t1 = i / steps;
    const pt = evalCubic(c.p0, c.c1, c.c2, c.p1, t1);
    const segLen = ptDist(prev, pt);
    if (acc + segLen >= targetDist) {
      const frac = segLen > EPS ? (targetDist - acc) / segLen : 0;
      return t0 + (t1 - t0) * Math.min(1, Math.max(0, frac));
    }
    acc += segLen;
    prev = pt;
  }
  return 1;
}

export interface IncidentSeg {
  segIdx: number;
  end: "start" | "end";
  otherVertex: number;
  seg: VectorSegment;
}

export function incidentSegments(net: VectorNetwork, vIdx: number): IncidentSeg[] {
  const out: IncidentSeg[] = [];
  for (let i = 0; i < net.segments.length; i++) {
    const seg = net.segments[i];
    if (seg.start === vIdx) {
      out.push({ segIdx: i, end: "start", otherVertex: seg.end, seg });
    } else if (seg.end === vIdx) {
      out.push({ segIdx: i, end: "end", otherVertex: seg.start, seg });
    }
  }
  return out;
}

export function makeSegment(
  start: number,
  end: number,
  ts?: VectorPt,
  te?: VectorPt
): VectorSegment {
  return {
    start,
    end,
    ...(ts ? { tangentStart: ts } : {}),
    ...(te ? { tangentEnd: te } : {})
  };
}

export function withSegmentTangent(
  seg: VectorSegment,
  end: "start" | "end",
  vec: VectorPt | undefined
): VectorSegment {
  const cleaned = cleanTangent(vec);
  return makeSegment(
    seg.start,
    seg.end,
    end === "start" ? cleaned : seg.tangentStart,
    end === "end" ? cleaned : seg.tangentEnd
  );
}

export function cubicToSvgCmd(
  p0: VectorPt,
  c1: VectorPt,
  c2: VectorPt,
  p1: VectorPt,
  isLine: boolean,
  withMove = true
): string {
  const head = withMove ? `M ${round2(p0.x)} ${round2(p0.y)} ` : "";
  if (isLine) return `${head}L ${round2(p1.x)} ${round2(p1.y)}`;
  return `${head}C ${round2(c1.x)} ${round2(c1.y)} ${round2(c2.x)} ${round2(c2.y)} ${round2(p1.x)} ${round2(p1.y)}`;
}

export function walkLoopSegments(
  segments: VectorSegment[],
  loop: number[],
  visit: (segIdx: number, forward: boolean, currV: number, nextV: number, i: number) => boolean | void,
  strict = false
): boolean {
  if (loop.length < 2) return false;
  const s0 = segments[loop[0]];
  const s1 = segments[loop[1]];
  if (!s0 || !s1) return false;
  let currV = s1.start === s0.end || s1.end === s0.end ? s0.start : s0.end;
  for (let i = 0; i < loop.length; i++) {
    const segIdx = loop[i];
    const seg = segments[segIdx];
    if (!seg) {
      if (strict) break;
      continue;
    }
    const reversed = seg.end === currV;
    if (strict && !reversed && seg.start !== currV) break;
    const forward = strict ? !reversed : seg.start === currV;
    const nextV = forward ? seg.end : seg.start;
    if (visit(segIdx, forward, currV, nextV, i) === false) break;
    currV = nextV;
  }
  return true;
}

export function segmentTangentAt(seg: VectorSegment, end: "start" | "end"): VectorPt | undefined {
  return end === "start" ? seg.tangentStart : seg.tangentEnd;
}

export function segmentDepartureVec(net: VectorNetwork, segIdx: number, vIdx: number): VectorPt {
  const seg = net.segments[segIdx];
  const reversed = seg.end === vIdx;
  const c = segmentCubic(net, segIdx, reversed);
  if (!c) return { x: 1, y: 0 };
  const d1 = subPt(c.c1, c.p0);
  if (Math.hypot(d1.x, d1.y) > 1e-4) return d1;
  const d2 = subPt(c.c2, c.p0);
  if (Math.hypot(d2.x, d2.y) > 1e-4) return d2;
  const d3 = subPt(c.p1, c.p0);
  return Math.hypot(d3.x, d3.y) > 1e-4 ? d3 : { x: 1, y: 0 };
}

export function computeBoundsOfNetwork(net: VectorNetwork): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  if (net.vertices.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (p: VectorPt) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  };
  for (const v of net.vertices) include(v);
  for (let i = 0; i < net.segments.length; i++) {
    const c = segmentCubic(net, i);
    if (!c || c.isLine) continue;
    const candidates: number[] = [];
    cubicExtrema1D(c.p0.x, c.c1.x, c.c2.x, c.p1.x, candidates);
    cubicExtrema1D(c.p0.y, c.c1.y, c.c2.y, c.p1.y, candidates);
    for (const t of candidates) {
      if (t > 0 && t < 1) include(evalCubic(c.p0, c.c1, c.c2, c.p1, t));
    }
  }
  return { minX, minY, maxX, maxY };
}

export function closestPointOnCubic(
  c: CubicPoints,
  target: VectorPt
): { t: number; point: VectorPt; dist: number } {
  if (c.isLine) {
    const dx = c.p1.x - c.p0.x;
    const dy = c.p1.y - c.p0.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > EPS ? Math.min(1, Math.max(0, ((target.x - c.p0.x) * dx + (target.y - c.p0.y) * dy) / lenSq)) : 0;
    const point = lerpPt(c.p0, c.p1, t);
    return { t, point, dist: ptDist(point, target) };
  }
  const COARSE = 24;
  let bestT = 0;
  let bestD = Infinity;
  for (let i = 0; i <= COARSE; i++) {
    const t = i / COARSE;
    const p = evalCubic(c.p0, c.c1, c.c2, c.p1, t);
    const d = (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
    if (d < bestD) {
      bestD = d;
      bestT = t;
    }
  }
  let lo = Math.max(0, bestT - 1 / COARSE);
  let hi = Math.min(1, bestT + 1 / COARSE);
  for (let i = 0; i < 20; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    const p1 = evalCubic(c.p0, c.c1, c.c2, c.p1, m1);
    const p2 = evalCubic(c.p0, c.c1, c.c2, c.p1, m2);
    const d1 = (p1.x - target.x) ** 2 + (p1.y - target.y) ** 2;
    const d2 = (p2.x - target.x) ** 2 + (p2.y - target.y) ** 2;
    if (d1 < d2) hi = m2;
    else lo = m1;
  }
  const t = (lo + hi) / 2;
  const point = evalCubic(c.p0, c.c1, c.c2, c.p1, t);
  return { t, point, dist: ptDist(point, target) };
}
