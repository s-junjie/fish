import type { Rect } from "./bounds";

export interface TiltParams {
  ax: number;
  ay: number;
  d: number;
}

export interface TiltableBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotateX?: number;
  rotateY?: number;
  perspective?: number;
}

export function tiltParamsOf(el: Pick<TiltableBox, "rotateX" | "rotateY" | "perspective">): TiltParams | null {
  const rx = el.rotateX || 0;
  const ry = el.rotateY || 0;
  if (!rx && !ry) return null;
  return {
    ax: (rx * Math.PI) / 180,
    ay: (ry * Math.PI) / 180,
    d: el.perspective && el.perspective > 0 ? el.perspective : 800
  };
}

export function tiltProjectedCorners(el: TiltableBox, box?: Rect): [number, number][] | null {
  const t = tiltParamsOf(el);
  if (!t) return null;
  const w = Math.max(1, el.width);
  const h = Math.max(1, el.height);
  const project = makeProjector(el.x, el.y, w, h, t);
  const bx = box ? box.x : el.x;
  const by = box ? box.y : el.y;
  const bw = box ? box.width : w;
  const bh = box ? box.height : h;
  const corners: [number, number][] = [
    project(bx, by),
    project(bx + bw, by),
    project(bx + bw, by + bh),
    project(bx, by + bh)
  ];
  if (corners.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return null;
  return corners;
}

export function tiltOutlinePoints(el: TiltableBox): string | null {
  const corners = tiltProjectedCorners(el);
  if (!corners) return null;
  return corners.map(([x, y]) => `${x},${y}`).join(" ");
}

export function tiltProjectedAABB(el: TiltableBox, box?: Rect): Rect | null {
  const corners = tiltProjectedCorners(el, box);
  if (!corners) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function makeProjector(bx: number, by: number, bw: number, bh: number, t: TiltParams) {
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  const cosY = Math.cos(t.ay);
  const sinY = Math.sin(t.ay);
  const cosX = Math.cos(t.ax);
  const sinX = Math.sin(t.ax);
  return (x: number, y: number): [number, number] => {
    const lx = x - cx;
    const ly = y - cy;
    const x1 = lx * cosY;
    const z1 = -lx * sinY;
    const y1 = ly * cosX - z1 * sinX;
    const z2 = ly * sinX + z1 * cosX;
    const denom = t.d - z2;
    if (denom < 1) return [NaN, NaN];
    const s = t.d / denom;
    return [cx + x1 * s, cy + y1 * s];
  };
}

export function makeInverseProjector(bx: number, by: number, bw: number, bh: number, t: TiltParams) {
  const cx = bx + bw / 2;
  const cy = by + bh / 2;
  const cosY = Math.cos(t.ay);
  const sinY = Math.sin(t.ay);
  const cosX = Math.cos(t.ax);
  const sinX = Math.sin(t.ax);
  const det = cosX * cosY;
  if (Math.abs(det) < 1e-9) return (): [number, number] => [NaN, NaN];
  const pu = cosX / det;
  const qu = (-sinY * sinX) / det;
  const qv = cosY / det;
  const wu = -sinY / (t.d * det);
  const wv = (cosY * sinX) / (t.d * det);
  const minW = 1 / t.d;
  return (xp: number, yp: number): [number, number] => {
    const u = xp - cx;
    const v = yp - cy;
    const w = 1 + wu * u + wv * v;
    if (w < minW) return [NaN, NaN];
    const invW = 1 / w;
    return [cx + pu * u * invW, cy + (qu * u + qv * v) * invW];
  };
}
