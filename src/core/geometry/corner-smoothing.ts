
export function circularHandleFactor(theta: number): number {
  const half = theta / 2;
  const quarterArc = (Math.PI - theta) / 4;
  if (!(half > 0) || !(quarterArc > 0)) return 0;
  return (4 / 3) * Math.tan(quarterArc) * Math.tan(half);
}

const FULLNESS_MAX = 1.8;
export function handleFullness(smoothing: number): number {
  return 1 + Math.min(1, Math.max(0, smoothing)) * (FULLNESS_MAX - 1);
}

export interface OutlinePoint {
  x: number;
  y: number;
}

export interface CornerCurve {
  a: OutlinePoint;
  c1: OutlinePoint;
  c2: OutlinePoint;
  b: OutlinePoint;
}

const sub = (p: OutlinePoint, q: OutlinePoint): OutlinePoint => ({ x: p.x - q.x, y: p.y - q.y });
const dist = (p: OutlinePoint, q: OutlinePoint): number => Math.hypot(p.x - q.x, p.y - q.y);

export function cornerCurve(vertex: OutlinePoint, prev: OutlinePoint, next: OutlinePoint, radius: number): CornerCurve {
  const d1 = dist(prev, vertex);
  const d2 = dist(next, vertex);
  const t1 = d1 > 0 ? Math.min(radius, d1 * 0.5) : 0;
  const t2 = d2 > 0 ? Math.min(radius, d2 * 0.5) : 0;
  if (t1 <= 0 || t2 <= 0) return { a: vertex, c1: vertex, c2: vertex, b: vertex };

  const a = { x: vertex.x + ((prev.x - vertex.x) / d1) * t1, y: vertex.y + ((prev.y - vertex.y) / d1) * t1 };
  const b = { x: vertex.x + ((next.x - vertex.x) / d2) * t2, y: vertex.y + ((next.y - vertex.y) / d2) * t2 };

  const across = dist(prev, next);
  const cosTheta = Math.min(1, Math.max(-1, (d1 * d1 + d2 * d2 - across * across) / (2 * d1 * d2)));
  const theta = Math.acos(cosTheta);
  const factor = circularHandleFactor(theta);

  return {
    a,
    c1: { x: a.x + (vertex.x - a.x) * factor, y: a.y + (vertex.y - a.y) * factor },
    c2: { x: b.x + (vertex.x - b.x) * factor, y: b.y + (vertex.y - b.y) * factor },
    b
  };
}

export function cornerCurveWithFullness(
  vertex: OutlinePoint,
  prev: OutlinePoint,
  next: OutlinePoint,
  radius: number,
  fullness: number
): CornerCurve {
  const base = cornerCurve(vertex, prev, next, radius);
  if (fullness === 1) return base;
  const scale = (from: OutlinePoint, handle: OutlinePoint): OutlinePoint => ({
    x: from.x + (handle.x - from.x) * fullness,
    y: from.y + (handle.y - from.y) * fullness
  });
  return {
    a: base.a,
    c1: scale(base.a, base.c1),
    c2: scale(base.b, base.c2),
    b: base.b
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function closedOutlineToPathData(verts: OutlinePoint[], radius: number, smoothing: number): string {
  const n = verts.length;
  if (n < 3) return "";
  const cut = Math.max(0, radius);
  if (!(cut > 0)) {
    const parts = verts.map((v, i) => `${i === 0 ? "M" : "L"} ${round2(v.x)} ${round2(v.y)}`);
    return `${parts.join(" ")} Z`;
  }

  const fullness = handleFullness(smoothing);
  const curves: CornerCurve[] = verts.map((v, i) =>
    cornerCurveWithFullness(v, verts[(i - 1 + n) % n], verts[(i + 1) % n], cut, fullness)
  );

  const start = curves[0].a;
  const parts: string[] = [`M ${round2(start.x)} ${round2(start.y)}`];
  for (let i = 0; i < n; i++) {
    const c = curves[i];
    parts.push(
      `C ${round2(c.c1.x)} ${round2(c.c1.y)} ${round2(c.c2.x)} ${round2(c.c2.y)} ${round2(c.b.x)} ${round2(c.b.y)}`
    );
    const next = curves[(i + 1) % n].a;
    parts.push(`L ${round2(next.x)} ${round2(next.y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}