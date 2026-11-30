import { Pt } from "./path-data";


export interface FittedEdge {
  kind: "line" | "cubic";
  toIdx: number;
  to: Pt;
  ca?: Pt;
  cb?: Pt;
}

export interface FittedRing {
  anchors: Pt[];
  edges: FittedEdge[];
}

const MAX_DEPTH = 8;
const CORNER_TURN = 1 - Math.cos((30 * Math.PI) / 180);
const MIN_HANDLE_DENOM = 0.05;

const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Pt, b: Pt): number => a.x * b.x + a.y * b.y;
const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });

const unit = (v: Pt): Pt => {
  const l = Math.hypot(v.x, v.y);
  return l < 1e-9 ? { x: 0, y: 0 } : { x: v.x / l, y: v.y / l };
};

export function fitTolerance(pts: Array<{ x: number; y: number }>): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return Math.min(1, Math.max(0.02, Math.hypot(maxX - minX, maxY - minY) * 1.5e-3));
}

function tangentAt(pts: Pt[], i: number): Pt {
  const n = pts.length;
  if (i > 0 && i < n - 1) return unit(sub(pts[i + 1], pts[i - 1]));
  if (i === 0) return unit(sub(pts[1], pts[0]));
  return unit(sub(pts[n - 1], pts[n - 2]));
}

function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

function isStraightWindow(pts: Pt[], from: number, to: number, tol: number): boolean {
  const a = pts[from];
  const v = sub(pts[to], a);
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-9) return false;
  const normal = { x: -v.y / len, y: v.x / len };
  for (let i = from + 1; i < to; i++) {
    if (Math.abs(dot(sub(pts[i], a), normal)) > tol) return false;
  }
  return true;
}

function handleLength(len: number, denom: number): number {
  return denom > MIN_HANDLE_DENOM ? ((2 / 3) * len) / denom : len * 0.35;
}

function fitWindow(
  pts: Pt[],
  from: number,
  to: number
): { ca: Pt; cb: Pt; err: number; idx: number } {
  const p0 = pts[from];
  const p3 = pts[to];
  const v = sub(p3, p0);
  const len = Math.hypot(v.x, v.y);
  let ca: Pt;
  let cb: Pt;
  if (len < 1e-9) {
    ca = p0;
    cb = p3;
  } else {
    const u = mul(v, 1 / len);
    const t0 = tangentAt(pts, from);
    const t1 = tangentAt(pts, to);
    ca = add(p0, mul(t0, handleLength(len, 1 + dot(t0, u))));
    cb = sub(p3, mul(t1, handleLength(len, 1 + dot(t1, u))));
  }

  const n = to - from;
  const chord: number[] = [0];
  for (let i = 1; i <= n; i++) {
    chord[i] = chord[i - 1] + Math.hypot(pts[from + i].x - pts[from + i - 1].x, pts[from + i].y - pts[from + i - 1].y);
  }
  const total = chord[n] || 1;

  const evalAt = (t: number): Pt => {
    const s = 1 - t;
    return {
      x: s * s * s * p0.x + 3 * s * s * t * ca.x + 3 * s * t * t * cb.x + t * t * t * p3.x,
      y: s * s * s * p0.y + 3 * s * s * t * ca.y + 3 * s * t * t * cb.y + t * t * t * p3.y
    };
  };

  let err = 0;
  let idx = from + 1;
  const note = (d: number, i: number) => {
    if (d > err) {
      err = d;
      idx = i;
    }
  };
  for (let i = from + 1; i < to; i++) {
    const b = evalAt(chord[i - from] / total);
    note(Math.hypot(b.x - pts[i].x, b.y - pts[i].y), i);
  }

  const dense = Math.min(32, Math.max(6, 4 * (to - from)));
  for (let k = 1; k < dense; k++) {
    const b = evalAt(k / dense);
    let best = Infinity;
    let nearest = from + 1;
    for (let i = from; i < to; i++) {
      const d = pointSegmentDistance(b, pts[i], pts[i + 1]);
      if (d < best) {
        best = d;
        nearest = i + 1;
      }
    }
    note(best, Math.min(to - 1, Math.max(from + 1, nearest)));
  }

  return { ca, cb, err, idx };
}

function sharpestCornerIn(pts: Pt[], from: number, to: number): number {
  let best = -1;
  let worst = -1;
  for (let i = from + 1; i < to; i++) {
    const into = unit(sub(pts[i], pts[i - 1]));
    const outOf = unit(sub(pts[i + 1], pts[i]));
    const turn = 1 - dot(into, outOf);
    if (turn > worst) {
      worst = turn;
      best = i;
    }
  }
  return worst > CORNER_TURN ? best : -1;
}

type RawEdge = Omit<FittedEdge, "toIdx"> & { toIdx: number };

function farthestFrom(pts: Pt[], from: number, to: number): number {
  let best = from + 1;
  let bestD = -1;
  for (let i = from + 1; i < to; i++) {
    const d = (pts[i].x - pts[from].x) ** 2 + (pts[i].y - pts[from].y) ** 2;
    if (d > bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function fitRun(pts: Pt[], from: number, to: number, tol: number, depth: number): RawEdge[] {
  if (to <= from) return [];
  const end = pts[to];
  if (to === from + 1) return [{ kind: "line", toIdx: to, to: end }];

  const p0 = pts[from];
  if (Math.hypot(end.x - p0.x, end.y - p0.y) < 1e-9) {
    const mid = farthestFrom(pts, from, to);
    if (depth >= MAX_DEPTH || mid <= from || mid >= to) {
      return [{ kind: "line", toIdx: to, to: end }];
    }
    return [...fitRun(pts, from, mid, tol, depth + 1), ...fitRun(pts, mid, to, tol, depth + 1)];
  }

  if (isStraightWindow(pts, from, to, tol * 0.25)) {
    return [{ kind: "line", toIdx: to, to: end }];
  }

  const corner = depth < MAX_DEPTH ? sharpestCornerIn(pts, from, to) : -1;
  if (corner !== -1) {
    return [...fitRun(pts, from, corner, tol, depth + 1), ...fitRun(pts, corner, to, tol, depth + 1)];
  }

  const one = fitWindow(pts, from, to);
  if (one.err <= tol || depth >= MAX_DEPTH || one.idx <= from || one.idx >= to) {
    return [{ kind: "cubic", toIdx: to, to: end, ca: one.ca, cb: one.cb }];
  }

  return [...fitRun(pts, from, one.idx, tol, depth + 1), ...fitRun(pts, one.idx, to, tol, depth + 1)];
}

function sharpestVertex(pts: Pt[]): number {
  const n = pts.length;
  let best = 0;
  let bestTurn = -1;
  for (let i = 0; i < n; i++) {
    const into = unit(sub(pts[i], pts[(i - 1 + n) % n]));
    const outOf = unit(sub(pts[(i + 1) % n], pts[i]));
    const turn = 1 - dot(into, outOf);
    if (turn > bestTurn) {
      bestTurn = turn;
      best = i;
    }
  }
  return best;
}

function dedupePoints(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(prev.x - p.x, prev.y - p.y) > 1e-9) out.push(p);
  }
  while (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-9) out.pop();
    else break;
  }
  return out;
}

export function fitRingToEdges(ring: Array<[number, number]>): FittedRing | null {
  const pts = dedupePoints(ring.map(([x, y]) => ({ x, y })));
  if (pts.length < 3) return null;
  const tol = fitTolerance(pts);

  const start = sharpestVertex(pts);
  const rotated = [...pts.slice(start), ...pts.slice(0, start)];
  const n = rotated.length;
  const ext = [rotated[n - 1], ...rotated, rotated[0], rotated[1]];
  const raw = fitRun(ext, 1, n + 1, tol, 0).filter((e) => e.toIdx <= n + 1);
  if (raw.length === 0) return null;

  const anchors: Pt[] = [rotated[0]];
  const edges: FittedEdge[] = raw.map((e, i) => {
    anchors.push(e.to);
    return { ...e, toIdx: i + 1 };
  });
  return { anchors, edges };
}
