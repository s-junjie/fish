import type { GlassDerived } from "../../core/dsl/liquid-glass";
import { AnalyticShape, evalAnalyticSdf, getWorkCanvas, samplePathField } from "./glass-field";

export interface GlassOverlay {
  uri: string;
  width: number;
  height: number;
}

export interface GlassOverlayPair {
  light: GlassOverlay | null;
  dark: GlassOverlay | null;
}

const BEVEL_PER_DEPTH = 1 / 0.35;
const INNER_GAIN = 1.5;
const DEEP_GAIN = 0.8;
const RING_GAIN = 0.8;
const RIM_LINE_GAIN = 1.1;
const RIM_GLOW_GAIN = 0.22;
const CAUSTIC_GAIN = 0.07;
const GAMMA = 1 / 2.2;

function smooth01(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export interface GlassOverlayInput {
  width: number;
  height: number;
  dv: GlassDerived;
  scale: number;
  analytic: AnalyticShape | null;
  pathD: string;
}

export function bakeGlassOverlays(input: GlassOverlayInput): GlassOverlayPair {
  const { width, height, dv, scale, analytic, pathD } = input;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const work = getWorkCanvas(w, h);
  if (!work) return { light: null, dark: null };

  const darkImg = work.ctx.createImageData(w, h);
  const lightImg = work.ctx.createImageData(w, h);
  const dd = darkImg.data;
  const ld = lightImg.data;

  const si = dv.intensity;
  const depth = dv.depth;
  const bevel = depth * BEVEL_PER_DEPTH;
  const inner = 0.1 * si;
  const innerStart = 0.024 * bevel;
  const innerEnd = 0.19 * bevel;
  const deepStart = 0.13 * bevel;
  const deepEnd = 0.73 * bevel;
  const ringCenter = 0.45 * bevel;
  const ringInv = 1 / Math.max(0.26 * bevel, 1e-3);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const lx = dv.lx;
  const ly = dv.ly;
  const invScale = 1 / scale;
  const invDepth = 1 / Math.max(depth, 1e-3);
  const rimFeather = 0.1 + 3.0 * dv.spread;
  const rimInset = Math.max(0.35, rimFeather * 0.85);
  const reach = Math.max(bevel + 2, rimInset + rimFeather + 2, rimFeather * 4 + 2);

  let hasDark = false;
  let hasLight = false;

  const writePixel = (
    i: number,
    j: number,
    x: number,
    y: number,
    d: number,
    nx: number,
    ny: number,
    cov: number
  ): void => {
    if (cov <= 0) return;
    const inward = d < 0 ? -d : 0;
    const t = Math.min(1, inward * invDepth);
    const up = ny < 0 ? -ny : 0;
    const down = ny > 0 ? ny : 0;
    const left = nx < 0 ? -nx : 0;
    const right = nx > 0 ? nx : 0;

    const innerBand = 1 - smooth01(innerStart, innerEnd, inward);
    const deepBand = 1 - smooth01(deepStart, deepEnd, inward);
    const ringArg = (inward - ringCenter) * ringInv;
    const ring = Math.exp(-ringArg * ringArg);

    let lin = 1 - innerBand * (up + left * 0.6 + right * 0.3 + down * 0.15) * inner * INNER_GAIN;
    lin *= 1 - deepBand * left * inner * DEEP_GAIN;
    lin *= 1 - ring * (right * 0.9 + up * 0.5 + left * 0.4 + down * 0.3) * inner * RING_GAIN;
    const darkAlpha = (1 - Math.pow(clamp01(lin), GAMMA)) * cov;

    const dot = nx * lx + ny * ly;
    const facing = dot > 0 ? dot : 0;
    const away = dot < 0 ? -dot : 0;
    const env = 0.035 + 0.95 * facing * facing + 0.35 * away * away;
    const line = 1 - smooth01(0, rimFeather, Math.abs(inward - rimInset));
    const glow = Math.exp(-inward / Math.max(0.35, rimFeather * 1.6)) * RIM_GLOW_GAIN;
    const rim = (line * RIM_LINE_GAIN + glow) * env;
    const caustic = smooth01(0.72, 0.98, 1 - t) * down * CAUSTIC_GAIN;
    const total = (rim + caustic) * si;
    const lightAlpha = clamp01(total) * cov;

    const o = (j * w + i) * 4;
    if (darkAlpha > 0.002) {
      dd[o + 3] = Math.round(clamp01(darkAlpha) * 255);
      hasDark = true;
    }
    if (lightAlpha > 0.002) {
      const sum = rim + caustic;
      const warm = sum > 1e-6 ? caustic / sum : 0;
      ld[o] = 255;
      ld[o + 1] = Math.round(255 * (1 - 0.08 * warm));
      ld[o + 2] = Math.round(255 * (1 - 0.14 * warm));
      ld[o + 3] = Math.round(lightAlpha * 255);
      hasLight = true;
    }
  };

  if (analytic) {
    let skipRect = false;
    let innerX0 = 0;
    let innerX1 = width;
    let innerY0 = 0;
    let innerY1 = height;
    let skipEllipse = false;
    let ellAIn = 0;
    let ellBIn = 0;

    if (analytic.kind === "rect") {
      const maxR = Math.max(...analytic.radii);
      const band = Math.max(reach, maxR) + 1;
      if (width > band * 2 && height > band * 2) {
        skipRect = true;
        innerX0 = band;
        innerX1 = width - band;
        innerY0 = band;
        innerY1 = height - band;
      }
    } else if (analytic.kind === "ellipse") {
      const minSemi = Math.min(cx, cy);
      if (minSemi > reach + 1) {
        const k = 1 - reach / minSemi;
        ellAIn = cx * k;
        ellBIn = cy * k;
        skipEllipse = ellAIn > 1 && ellBIn > 1;
      }
    }

    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * invScale;
      let rowSkip = false;
      let rowX0 = innerX0;
      let rowX1 = innerX1;
      if (skipRect && y >= innerY0 && y <= innerY1) {
        rowSkip = true;
      } else if (skipEllipse) {
        const dy = Math.abs(y - cy);
        if (dy < ellBIn) {
          const tt = dy / ellBIn;
          const dx = ellAIn * Math.sqrt(1 - tt * tt);
          rowX0 = cx - dx;
          rowX1 = cx + dx;
          rowSkip = dx > 1;
        }
      }
      if (!rowSkip) {
        for (let i = 0; i < w; i++) {
          const x = (i + 0.5) * invScale;
          const sSample = evalAnalyticSdf(x, y, width, height, analytic);
          const cov = clamp01(0.5 - sSample.d * scale);
          writePixel(i, j, x, y, sSample.d, sSample.nx, sSample.ny, cov);
        }
        continue;
      }
      const i0 = Math.max(0, Math.floor(rowX0 * scale));
      const i1 = Math.min(w, Math.ceil(rowX1 * scale));
      for (let i = 0; i < i0; i++) {
        const x = (i + 0.5) * invScale;
        const sSample = evalAnalyticSdf(x, y, width, height, analytic);
        const cov = clamp01(0.5 - sSample.d * scale);
        writePixel(i, j, x, y, sSample.d, sSample.nx, sSample.ny, cov);
      }
      for (let i = i1; i < w; i++) {
        const x = (i + 0.5) * invScale;
        const sSample = evalAnalyticSdf(x, y, width, height, analytic);
        const cov = clamp01(0.5 - sSample.d * scale);
        writePixel(i, j, x, y, sSample.d, sSample.nx, sSample.ny, cov);
      }
    }
  } else {
    const pad = Math.max(4, Math.ceil(reach) + 2);
    const padPx = Math.round(pad * scale);
    const field = samplePathField(width, height, pad, pathD, scale);
    if (!field) return { light: null, dark: null };
    for (let j = 0; j < h; j++) {
      const y = (j + 0.5) * invScale;
      const sj = j + padPx;
      if (sj >= field.h) break;
      const rowBase = sj * field.w;
      for (let i = 0; i < w; i++) {
        const si = i + padPx;
        if (si >= field.w) break;
        const x = (i + 0.5) * invScale;
        const k = rowBase + si;
        const cov = field.cov[k];
        if (cov <= 0) continue;
        writePixel(i, j, x, y, field.d[k], field.nx[k], field.ny[k], cov);
      }
    }
  }

  if (!hasDark && !hasLight) return { light: null, dark: null };

  let dark: GlassOverlay | null = null;
  let light: GlassOverlay | null = null;
  if (hasDark) {
    work.ctx.putImageData(darkImg, 0, 0);
    dark = { uri: work.canvas.toDataURL("image/png"), width, height };
  }
  if (hasLight) {
    work.ctx.putImageData(lightImg, 0, 0);
    light = { uri: work.canvas.toDataURL("image/png"), width, height };
  }
  return { light, dark };
}
