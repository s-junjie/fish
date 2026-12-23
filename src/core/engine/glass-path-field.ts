import { CANVAS_MASK_KEEP } from "../../ui/canvas/canvas-colors";

export type AnalyticShape =
  | { kind: "rect"; radii: [number, number, number, number]; smoothing: number }
  | { kind: "ellipse" };

export interface PackedPathField {
  data: Uint8Array;
  w: number;
  h: number;
  pad: number;
  range: number;
}

interface MaskRaster {
  inside: Uint8Array;
  coverage: Float32Array;
}

let sharedMaskCanvas: HTMLCanvasElement | null = null;

export function releasePathFieldScratch(): void {
  sharedMaskCanvas = null;
}

export function buildPackedPathField(
  width: number,
  height: number,
  pad: number,
  pathD: string,
  scale: number
): PackedPathField | null {
  const padPx = Math.round(pad * scale);
  const w = Math.max(1, Math.round(width * scale) + padPx * 2);
  const h = Math.max(1, Math.round(height * scale) + padPx * 2);
  const n = w * h;

  const mask = rasteriseMask(w, h, padPx, scale, width, height, pathD);
  if (!mask) return null;
  const signed = signedDistance(mask, w, h);
  if (!signed) return null;

  let smooth = signed;
  for (let pass = 0; pass < 6; pass++) {
    smooth = blurTexels(smooth, w, h);
  }
  const distSmooth = blurTexels(signed, w, h);

  const range = Math.max(32, Math.min(200, Math.min(width, height) * 0.5 + 16));
  const invRange = 1 / range;
  const data = new Uint8Array(n * 4);

  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = i + j * w;
      const c = mask.coverage[k];
      const d = (c > 0 && c < 1 ? signed[k] : distSmooth[k]) / scale;
      const inward = d < 0 ? -d : 0;

      const xm = i > 0 ? smooth[k - 1] : smooth[k];
      const xp = i < w - 1 ? smooth[k + 1] : smooth[k];
      const ym = j > 0 ? smooth[k - w] : smooth[k];
      const yp = j < h - 1 ? smooth[k + w] : smooth[k];
      const gx = xp - xm;
      const gy = yp - ym;
      const len = Math.hypot(gx, gy);
      const nx = len > 1e-6 ? gx / len : 0;
      const ny = len > 1e-6 ? gy / len : 0;

      const o = k * 4;
      data[o] = Math.round(Math.min(1, Math.max(0, inward * invRange)) * 255);
      data[o + 1] = Math.round(Math.min(1, Math.max(0, nx * 0.5 + 0.5)) * 255);
      data[o + 2] = Math.round(Math.min(1, Math.max(0, ny * 0.5 + 0.5)) * 255);
      data[o + 3] = Math.round(Math.min(1, Math.max(0, c)) * 255);
    }
  }

  return { data, w, h, pad, range };
}

function blurTexels(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const base = y * w;
    for (let x = 0; x < w; x++) {
      const l = x > 0 ? src[base + x - 1] : src[base + x];
      const r = x < w - 1 ? src[base + x + 1] : src[base + x];
      tmp[base + x] = 0.25 * (l + r) + 0.5 * src[base + x];
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      const t = y > 0 ? tmp[(y - 1) * w + x] : tmp[y * w + x];
      const b = y < h - 1 ? tmp[(y + 1) * w + x] : tmp[y * w + x];
      out[y * w + x] = 0.25 * (t + b) + 0.5 * tmp[y * w + x];
    }
  }
  return out;
}

function rasteriseMask(
  w: number,
  h: number,
  padPx: number,
  scale: number,
  width: number,
  height: number,
  pathD: string
): MaskRaster | null {
  if (typeof document === "undefined") return null;
  if (!sharedMaskCanvas) sharedMaskCanvas = document.createElement("canvas");
  sharedMaskCanvas.width = w;
  sharedMaskCanvas.height = h;
  const ctx = sharedMaskCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(padPx, padPx);
  ctx.scale(scale, scale);
  ctx.fillStyle = CANVAS_MASK_KEEP;
  ctx.fill(new Path2D(pathD || `M0,0 H${width} V${height} H0 Z`));
  ctx.restore();

  const data = ctx.getImageData(0, 0, w, h).data;
  const inside = new Uint8Array(w * h);
  const coverage = new Float32Array(w * h);
  for (let k = 0; k < inside.length; k++) {
    const a = data[k * 4 + 3] / 255;
    coverage[k] = a;
    inside[k] = a >= 0.5 ? 1 : 0;
  }
  return { inside, coverage };
}

function signedDistance(mask: MaskRaster, w: number, h: number): Float32Array | null {
  const n = w * h;
  let inside = 0;
  for (let k = 0; k < n; k++) inside += mask.inside[k];
  if (inside === 0 || inside === n) return null;

  const toOutside = edt(mask.inside, w, h, 0);
  const toInside = edt(mask.inside, w, h, 1);
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const c = mask.coverage[k];
    if (c > 0 && c < 1) {
      out[k] = 0.5 - c;
    } else if (mask.inside[k]) {
      out[k] = -(Math.sqrt(toOutside[k]) - 0.5);
    } else {
      out[k] = Math.sqrt(toInside[k]) - 0.5;
    }
  }
  return out;
}

function edt(binary: Uint8Array, w: number, h: number, feature: 0 | 1): Float32Array {
  const INF = 1e12;
  const grid = new Float32Array(w * h);
  const line = new Float64Array(Math.max(w, h));
  const dst = new Float64Array(Math.max(w, h));
  const v = new Int32Array(Math.max(w, h));
  const z = new Float64Array(Math.max(w, h) + 1);

  const sweep = (n: number): void => {
    let seeded = false;
    for (let q = 0; q < n; q++) if (line[q] < INF / 2) seeded = true;
    if (!seeded) {
      for (let q = 0; q < n; q++) dst[q] = INF;
      return;
    }
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (line[q] + q * q - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (line[q] + q * q - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const d = q - v[k];
      dst[q] = d * d + line[v[k]];
    }
  };

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) line[y] = binary[y * w + x] === feature ? 0 : INF;
    sweep(h);
    for (let y = 0; y < h; y++) grid[y * w + x] = dst[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) line[x] = grid[y * w + x];
    sweep(w);
    for (let x = 0; x < w; x++) grid[y * w + x] = dst[x];
  }
  return grid;
}
