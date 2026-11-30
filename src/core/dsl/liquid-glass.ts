import type { LiquidGlassEffect } from "./types";


export interface LiquidGlassParams {
  frost: number;
  refraction: number;
  depth: number;
  dispersion: number;
  lightAngle: number;
  lightIntensity: number;
  splay: number;
}

export interface GlassParamSpec {
  key: keyof LiquidGlassParams;
  label: string;
  labelKey: string;
  min: number;
  max: number;
  def: number;
  unit: string;
  step: number;
}

export const LIQUID_GLASS_PARAMS: readonly GlassParamSpec[] = [
  { key: "refraction", label: "Refraction", labelKey: "effects.glassRefraction", min: 0, max: 100, def: 80, unit: "%", step: 1 },
  { key: "depth", label: "Depth", labelKey: "effects.glassDepth", min: 1, max: 100, def: 10, unit: "px", step: 1 },
  { key: "dispersion", label: "Dispersion", labelKey: "effects.glassDispersion", min: 0, max: 100, def: 30, unit: "%", step: 1 },
  { key: "frost", label: "Frost", labelKey: "effects.glassFrost", min: 0, max: 100, def: 4, unit: "px", step: 1 },
  { key: "splay", label: "Splay", labelKey: "effects.glassSplay", min: 0, max: 100, def: 20, unit: "%", step: 1 },
  { key: "lightAngle", label: "Light angle", labelKey: "effects.glassLightAngle", min: -180, max: 180, def: -35, unit: "°", step: 1 },
  { key: "lightIntensity", label: "Light intensity", labelKey: "effects.glassLightIntensity", min: 0, max: 100, def: 85, unit: "%", step: 1 }
];

export const LIQUID_GLASS_DEFAULTS: LiquidGlassParams = LIQUID_GLASS_PARAMS.reduce(
  (acc, p) => {
    acc[p.key] = p.def;
    return acc;
  },
  {} as LiquidGlassParams
);

export const GLASS_PEAK_RATIO = 0.55;

export const GLASS_DISP_SPREAD = 0.5;

export const GLASS_DARK_EDGE_RATIO = 0.1;

const FACE_BLEND = 2.5;

export const GLASS_MAX_DEPTH_FRACTION = 0.5;

export const GLASS_RIM_FLOOR = 0.04;

export function clampGlassParam(key: keyof LiquidGlassParams, value: number): number {
  const spec = LIQUID_GLASS_PARAMS.find((p) => p.key === key);
  if (!spec) return (LIQUID_GLASS_DEFAULTS as any)[key] ?? 0;
  if (!Number.isFinite(value)) return spec.def;
  return Math.min(spec.max, Math.max(spec.min, value));
}

export function liquidGlassParams(effect: LiquidGlassEffect | undefined): LiquidGlassParams {
  const out = { ...LIQUID_GLASS_DEFAULTS };
  if (!effect) return out;
  for (const spec of LIQUID_GLASS_PARAMS) {
    const raw = (effect as unknown as Record<string, unknown>)[spec.key];
    const n = typeof raw === "number" && Number.isFinite(raw) ? raw : spec.def;
    out[spec.key] = Math.min(spec.max, Math.max(spec.min, n));
  }
  return out;
}

export interface GlassDerived {
  depth: number;
  peak: number;
  peakR: number;
  peakG: number;
  peakB: number;
  fringe: number;
  frostPx: number;
  lx: number;
  ly: number;
  intensity: number;
  spread: number;
  darkW: number;
}

export function glassDerived(p: LiquidGlassParams, width: number, height: number): GlassDerived {
  const short = Math.max(1, Math.min(width, height));
  const depth = Math.min(p.depth, Math.max(1, short * GLASS_MAX_DEPTH_FRACTION));
  const peak = (p.refraction / 100) * depth * GLASS_PEAK_RATIO;
  const k = (p.dispersion / 100) * GLASS_DISP_SPREAD;
  const th = (p.lightAngle * Math.PI) / 180;
  return {
    depth,
    peak,
    peakR: peak * (1 + k),
    peakG: peak,
    peakB: peak * (1 - k),
    fringe: peak * k,
    frostPx: p.frost / 2,
    lx: Math.sin(th),
    ly: -Math.cos(th),
    intensity: p.lightIntensity / 100,
    spread: 0.1 + 0.9 * (p.splay / 100),
    darkW: Math.max(1.5, depth * GLASS_DARK_EDGE_RATIO)
  };
}


const PROFILE_A = 0.12;
const PROFILE_B = 1.8;
const PROFILE_PEAK_U = PROFILE_A / (PROFILE_A + PROFILE_B);
const PROFILE_NORM = Math.pow(PROFILE_PEAK_U, PROFILE_A) * Math.pow(1 - PROFILE_PEAK_U, PROFILE_B);

export function glassProfile(u: number): number {
  if (!(u > 0) || u >= 1) return 0;
  return (Math.pow(u, PROFILE_A) * Math.pow(1 - u, PROFILE_B)) / PROFILE_NORM;
}


export interface GlassSdfSample {
  d: number;
  nx: number;
  ny: number;
}

function softPositive(q: number, w: number): number {
  if (w <= 0 || q >= w) return q > 0 ? q : 0;
  if (q <= -w) return 0;
  const t = q + w;
  return (t * t) / (4 * w);
}

export function glassRoundedRectSdf(
  x: number,
  y: number,
  w: number,
  h: number,
  radii: readonly [number, number, number, number],
  smoothing = 0
): GlassSdfSample {
  const hw = w / 2;
  const hh = h / 2;
  const cx = x - hw;
  const cy = y - hh;
  const [tl, tr, br, bl] = radii;
  const r = cx < 0 ? (cy < 0 ? tl : bl) : cy < 0 ? tr : br;

  const qx = Math.abs(cx) - (hw - r);
  const qy = Math.abs(cy) - (hh - r);
  const ax = qx > 0 ? qx : 0;
  const ay = qy > 0 ? qy : 0;

  const dx = hw - Math.abs(cx);
  const dy = hh - Math.abs(cy);
  const dMin = Math.min(dx, dy);

  let d: number;
  if (ax > 0 || ay > 0) {
    if (smoothing > 0 && ax > 0 && ay > 0) {
      const p = 2 + 1.5 * Math.min(1, smoothing);
      d = Math.pow(Math.pow(ax, p) + Math.pow(ay, p), 1 / p) - r;
    } else {
      d = Math.hypot(ax, ay) - r;
    }
  } else {
    d = Math.max(qx, qy) - r;
    if (d < 0 && dMin > r) {
      const wDist = Math.min(dMin * 0.75, Math.max(FACE_BLEND, (dMin - r) * 0.7));
      const diff = wDist - Math.abs(dx - dy);
      if (diff > 0 && wDist > 0) {
        d += (diff * diff) / (4 * wDist);
      }
    }
  }

  if (d < 0) {
    const cornerSpan = dx + dy + softPositive(r - (dx + dy), Math.max(FACE_BLEND * 2, r * 0.35));
    const maxCap = Math.min(hw, hh) * 0.9;
    const rn = Math.min(maxCap, Math.max(r, cornerSpan));
    const qxn = Math.abs(cx) - (hw - rn);
    const qyn = Math.abs(cy) - (hh - rn);
    const filletW = dMin > 1 ? Math.min(rn * 0.3, dMin * 0.5) : 0;
    const axn = softPositive(qxn, filletW);
    const ayn = softPositive(qyn, filletW);
    if (axn > 0 || ayn > 0) {
      let gx = axn;
      let gy = ayn;
      if (smoothing > 0 && axn > 0 && ayn > 0) {
        const p = 2 + 1.5 * Math.min(1, smoothing);
        gx = Math.pow(axn, p - 1);
        gy = Math.pow(ayn, p - 1);
      } else if (dx + dy > r && axn > 0 && ayn > 0) {
        const fanBlend = Math.min(1, (dx + dy - r) / Math.max(8, r + 8));
        const pFan = 1 + 0.5 * fanBlend;
        gx = Math.pow(axn, pFan);
        gy = Math.pow(ayn, pFan);
      }
      const sx = Math.abs(cx) < FACE_BLEND ? cx / FACE_BLEND : cx < 0 ? -1 : 1;
      const sy = Math.abs(cy) < FACE_BLEND ? cy / FACE_BLEND : cy < 0 ? -1 : 1;
      const nxRaw = sx * gx;
      const nyRaw = sy * gy;
      const len = Math.hypot(nxRaw, nyRaw) || 1;
      return { d, nx: nxRaw / len, ny: nyRaw / len };
    }
  } else if (ax > 0 || ay > 0) {
    let gx = ax;
    let gy = ay;
    if (smoothing > 0 && ax > 0 && ay > 0) {
      const p = 2 + 1.5 * Math.min(1, smoothing);
      gx = Math.pow(ax, p - 1);
      gy = Math.pow(ay, p - 1);
    }
    const len = Math.hypot(gx, gy) || 1;
    return {
      d,
      nx: (cx < 0 ? -gx : gx) / len,
      ny: (cy < 0 ? -gy : gy) / len
    };
  }

  const m = qx - qy;
  const t = Math.min(1, Math.max(0, 0.5 + m / (2 * FACE_BLEND)));
  const sx = Math.abs(cx) < FACE_BLEND ? cx / FACE_BLEND : cx < 0 ? -1 : 1;
  const sy = Math.abs(cy) < FACE_BLEND ? cy / FACE_BLEND : cy < 0 ? -1 : 1;
  const bx = sx * t;
  const by = sy * (1 - t);
  const blen = Math.hypot(bx, by) || 1;
  return {
    d,
    nx: bx / blen,
    ny: by / blen
  };
}

export function glassEllipseSdf(
  x: number,
  y: number,
  w: number,
  h: number
): GlassSdfSample {
  const a = Math.max(0.5, w / 2);
  const b = Math.max(0.5, h / 2);
  const cx = x - a;
  const cy = y - b;
  let px = Math.abs(cx);
  let py = Math.abs(cy);

  let swapped = false;
  let semiA = a;
  let semiB = b;
  if (px > py) {
    const tmpP = px; px = py; py = tmpP;
    const tmpS = semiA; semiA = semiB; semiB = tmpS;
    swapped = true;
  }

  const l = semiB * semiB - semiA * semiA;
  let closestX: number;
  let closestY: number;
  let d: number;

  if (Math.abs(l) < 1e-7) {
    const r = semiA;
    const hyp = Math.hypot(px, py);
    d = hyp - r;
    closestX = hyp > 1e-6 ? (px / hyp) * r : r;
    closestY = hyp > 1e-6 ? (py / hyp) * r : 0;
  } else {
    const m = (semiA * px) / l;
    const m2 = m * m;
    const n = (semiB * py) / l;
    const n2 = n * n;
    const c = (m2 + n2 - 1.0) / 3.0;
    const c3 = c * c * c;
    const q = c3 + m2 * n2 * 2.0;
    const disc = c3 + m2 * n2;
    const g = m + m * n2;
    let co: number;
    if (disc < 0.0) {
      const h = Math.acos(Math.max(-1, Math.min(1, q / c3))) / 3.0;
      const s = Math.cos(h);
      const t = Math.sin(h) * Math.sqrt(3.0);
      const rx = Math.sqrt(Math.max(0, -c * (s + t + 2.0) + m2));
      const ry = Math.sqrt(Math.max(0, -c * (s - t + 2.0) + m2));
      co = (ry + Math.sign(l) * rx + Math.abs(g) / (rx * ry || 1) - m) / 2.0;
    } else {
      const h = 2.0 * m * n * Math.sqrt(Math.max(0, disc));
      const s = Math.sign(q + h) * Math.pow(Math.abs(q + h), 1.0 / 3.0);
      const u = Math.sign(q - h) * Math.pow(Math.abs(q - h), 1.0 / 3.0);
      const rx = -s - u - c * 4.0 + 2.0 * m2;
      const ry = (s - u) * Math.sqrt(3.0);
      const rm = Math.hypot(rx, ry);
      co = (ry / (Math.sqrt(Math.max(0, rm - rx)) || 1) + (2.0 * g) / (rm || 1) - m) / 2.0;
    }
    co = Math.max(0, Math.min(1, co));
    const si = Math.sqrt(Math.max(0, 1.0 - co * co));
    closestX = semiA * co;
    closestY = semiB * si;
    const inside = (px * px) / (semiA * semiA) + (py * py) / (semiB * semiB) <= 1.0;
    d = Math.hypot(px - closestX, py - closestY) * (inside ? -1 : 1);
  }

  if (swapped) {
    const tmp = closestX;
    closestX = closestY;
    closestY = tmp;
  }

  const sx = cx < 0 ? -1 : cx > 0 ? 1 : 0;
  const sy = cy < 0 ? -1 : cy > 0 ? 1 : 0;
  let nx = (closestX / (a * a)) * (sx || 1);
  let ny = (closestY / (b * b)) * (sy || 0);
  if (sx === 0 && sy === 0) {
    nx = 1;
    ny = 0;
  }
  const nLen = Math.hypot(nx, ny) || 1;
  return {
    d,
    nx: nx / nLen,
    ny: ny / nLen
  };
}
