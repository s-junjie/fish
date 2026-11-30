import type { Matrix2D } from "./matrix";

export interface AffineFields {
  rotation: number;
  skewX: number;
  skewY: number;
}

const EPS = 1e-3;

const deg = (radians: number): number => Math.round(((radians * 180) / Math.PI) * 1000) / 1000;

export function readAffine(m: Matrix2D): AffineFields | undefined {
  const { a, b, c, d } = m;
  if (![a, b, c, d].every(Number.isFinite)) return undefined;
  if (a * d - b * c <= EPS) return undefined;

  if (Math.abs(a - 1) <= EPS && Math.abs(d - 1) <= EPS) {
    return { rotation: 0, skewX: deg(Math.atan2(c, d)), skewY: deg(Math.atan2(b, a)) };
  }

  const length = Math.hypot(a, b);
  if (Math.abs(length - 1) > EPS) return undefined;
  const rotation = Math.atan2(b, a);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const shear = cos * c + sin * d;
  const scale = -sin * c + cos * d;
  if (Math.abs(scale - 1) > EPS) return undefined;
  return { rotation: deg(rotation), skewX: deg(Math.atan2(shear, scale)), skewY: 0 };
}
