import { DesignElement, Effect, LiquidGlassEffect, RectElement } from "../../core/dsl/types";
import type { CornerRadius } from "../../core/dsl/types";
import {
  GLASS_RIM_FLOOR,
  GlassDerived,
  LiquidGlassParams,
  glassDerived,
  glassProfile,
  liquidGlassParams
} from "../../core/dsl/liquid-glass";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import { cornerRadiiOf, effectiveCornerSmoothing, rectToPathData } from "../../core/geometry/shape-path";
import { isContainer } from "../../core/geometry/tree-ops";
import { BAKE_CACHE_BYTES, createBakeCache, dataUriCost } from "./glass-bake-cache";
import { AnalyticShape, evalAnalyticSdf, getWorkCanvas, samplePathField } from "./glass-field";

export interface GlassField {

  uri: string;

  pad: number;
  width: number;
  height: number;

  scaleR: number;
  scaleG: number;
  scaleB: number;
}

export interface GlassOverlay {
  uri: string;
  width: number;
  height: number;
}

export interface GlassBake {
  params: LiquidGlassParams;
  derived: GlassDerived;

  field: GlassField | null;

  light: GlassOverlay | null;

  dark: GlassOverlay | null;

  shapeD: string;
}

const OVERLAY_SCALE = 2;

const FIELD_MAX_SCALE = 4;

const GLASS_MAX_BAKE_SIDE = 1152;

function fitScale(scale: number, side: number): number {
  return Math.max(1, Math.min(scale, GLASS_MAX_BAKE_SIDE / Math.max(1, side)));
}

function bakeCost(bake: GlassBake): number {
  return dataUriCost([bake.field?.uri, bake.light?.uri, bake.dark?.uri]);
}

const bakeCache = createBakeCache<GlassBake>(BAKE_CACHE_BYTES, bakeCost);
const fieldSubCache = createBakeCache<GlassField>(
  Math.floor(BAKE_CACHE_BYTES / 2),
  (f) => dataUriCost([f.uri], 128)
);
const overlaySubCache = createBakeCache<{ light: GlassOverlay | null; dark: GlassOverlay | null }>(
  Math.floor(BAKE_CACHE_BYTES / 2),
  (o) => dataUriCost([o.light?.uri, o.dark?.uri], 128)
);

export function refractFilterId(elId: string): string {
  return `lg_refract_${elId}`;
}

export function shouldRefract(params: LiquidGlassParams): boolean {
  return params.refraction > 0.01;
}

export function glassEffectOf(effects: Effect[] | undefined): LiquidGlassEffect | undefined {
  return (effects ?? []).find(
    (ef): ef is LiquidGlassEffect => ef.enabled !== false && ef.type === "liquid-glass"
  );
}

export interface GlassBakeBox {
  width: number;
  height: number;
  borderRadius?: CornerRadius;
  borderRadiusY?: CornerRadius;
  cornerSmoothing?: number;
}

export function bakeGlass(
  el: DesignElement,
  effects: Effect[] | undefined,
  box?: GlassBakeBox,
  deviceScale = 1
): GlassBake | null {
  if (typeof document === "undefined" || el.type === "text") return null;
  const effect = glassEffectOf(effects);
  if (!effect) return null;

  const params = liquidGlassParams(effect);
  const width = Math.max(1, Math.round(box?.width ?? el.width));
  const height = Math.max(1, Math.round(box?.height ?? el.height));
  const borderRadius = box ? box.borderRadius : (el as { borderRadius?: CornerRadius }).borderRadius;
  const borderRadiusY = box ? box.borderRadiusY : el.borderRadiusY;
  const rawSmoothing = box ? box.cornerSmoothing : (el as { cornerSmoothing?: number }).cornerSmoothing;
  const smoothing = effectiveCornerSmoothing(rawSmoothing, borderRadius, width, height);
  const analytic = analyticShapeOf(el, width, height, smoothing, borderRadius, borderRadiusY);
  const resolvePathD = () => {
    if (el.type === "instance" && box) {
      return rectToPathData({
        width,
        height,
        borderRadius,
        cornerSmoothing: rawSmoothing,
        borderRadiusY
      } as RectElement);
    }
    return getShapeLocalPath(el);
  };
  const lazyPathD = analytic ? "" : resolvePathD();
  const scale = Math.max(1, deviceScale);

  const shapeKey = analytic
    ? analytic.kind === "ellipse"
      ? "ellipse"
      : `rect:${analytic.radii.join(",")}:${analytic.smoothing.toFixed(3)}`
    : `path:${smoothing}:${lazyPathD}`;

  const key = [
    width,
    height,
    shapeKey,
    scale,
    params.refraction,
    params.depth,
    params.dispersion,
    params.frost,
    params.splay,
    params.lightAngle,
    params.lightIntensity
  ].join("|");

  const hit = bakeCache.get(key);
  if (hit) return hit;

  const pathD = lazyPathD || resolvePathD();
  const dv = glassDerived(params, width, height);
  let bake: GlassBake | null = null;
  try {
    let field: GlassField | null = null;
    if (shouldRefract(params)) {
      const fieldScale = Math.min(scale, FIELD_MAX_SCALE);
      const fKey = `${width}|${height}|${shapeKey}|${fieldScale}|${dv.depth}|${dv.peakR.toFixed(4)}|${dv.peakG.toFixed(4)}|${dv.peakB.toFixed(4)}`;
      field = fieldSubCache.get(fKey) ?? null;
      if (!field) {
        field = buildField(width, height, pathD, analytic, dv, fieldScale);
        if (field) fieldSubCache.set(fKey, field);
      }
    }

    let overlays: { light: GlassOverlay | null; dark: GlassOverlay | null } = { light: null, dark: null };
    if (dv.intensity > 0.001) {
      const oKey = `${width}|${height}|${shapeKey}|${scale}|${dv.depth}|${dv.lx.toFixed(4)}|${dv.ly.toFixed(4)}|${dv.intensity.toFixed(4)}|${dv.spread.toFixed(4)}`;
      const cachedOv = overlaySubCache.get(oKey);
      if (cachedOv) {
        overlays = cachedOv;
      } else {
        overlays = buildOverlays(width, height, pathD, analytic, dv, scale);
        overlaySubCache.set(oKey, overlays);
      }
    }

    bake = {
      params,
      derived: dv,
      field,
      light: overlays.light,
      dark: overlays.dark,
      shapeD: pathD || `M0,0 H${width} V${height} H0 Z`
    };
  } catch {
    bake = null;
  }
  if (!bake) return null;

  bakeCache.set(key, bake);
  return bake;
}

export function glassBackdropCss(elId: string, bake: GlassBake, defsPrefix = ""): string {
  const parts: string[] = [];
  if (bake.derived.frostPx > 0) parts.push(`blur(${bake.derived.frostPx}px)`);
  if (bake.field) parts.push(`url(#${defsPrefix}${refractFilterId(elId)})`);
  return parts.join(" ");
}

export function analyticShapeOf(
  el: DesignElement,
  width: number,
  height: number,
  smoothing: number,
  borderRadius?: CornerRadius,
  borderRadiusY?: CornerRadius
): AnalyticShape | null {
  if (el.type === "line" || el.type === "arrow") return null;
  if (
    el.type === "ellipse" &&
    ((el as any).sweep ?? 360) >= 360 &&
    !((el as any).innerRadius) &&
    !((el as any).gap)
  ) {
    if (width === height) {
      const r = width / 2;
      return { kind: "rect", radii: [r, r, r, r], smoothing: 0 };
    }
    return { kind: "ellipse" };
  }
  if (el.type === "rect" || el.type === "text" || el.type === "instance" || isContainer(el)) {
    if (borderRadiusY !== undefined) return null;
    const radii = cornerRadiiOf(borderRadius, width, height);
    return { kind: "rect", radii, smoothing };
  }
  return null;
}

function buildField(
  width: number,
  height: number,
  pathD: string,
  analytic: AnalyticShape | null,
  dv: GlassDerived,
  deviceScale: number
): GlassField | null {
  const pad = Math.ceil(Math.max(dv.peakR, dv.peakB)) + 2;
  const scale = fitScale(Math.min(deviceScale, FIELD_MAX_SCALE), Math.max(width, height) + pad * 2);
  const padPx = Math.round(pad * scale);
  const gridW = Math.max(1, Math.round(width * scale) + padPx * 2);
  const gridH = Math.max(1, Math.round(height * scale) + padPx * 2);

  const work = getWorkCanvas(gridW, gridH);
  if (!work) return null;
  const out = work.ctx.createImageData(gridW, gridH);
  const od = out.data;

  new Uint32Array(od.buffer).fill(0xff808080);

  let ink = 0;

  if (analytic) {
    const jStart = Math.max(0, padPx - 1);
    const jEnd = Math.min(gridH - 1, Math.ceil((height + pad) * scale));
    const iStart = Math.max(0, padPx - 1);
    const iEnd = Math.min(gridW - 1, Math.ceil((width + pad) * scale));

    let skipRect = false;
    let innerX0 = 0;
    let innerX1 = 0;
    let innerY0 = 0;
    let innerY1 = 0;
    let skipEllipse = false;
    const cx = width * 0.5;
    const cy = height * 0.5;
    let ellAIn = 0;
    let ellBIn = 0;

    if (analytic.kind === "rect") {
      const maxR = Math.max(...analytic.radii);
      const band = Math.max(dv.depth, maxR) + 1;
      if (width > band * 2 && height > band * 2) {
        skipRect = true;
        innerX0 = band;
        innerX1 = width - band;
        innerY0 = band;
        innerY1 = height - band;
      }
    } else if (analytic.kind === "ellipse") {

      const band = dv.depth + 1;
      const minSemi = Math.min(cx, cy);
      if (minSemi > band + 1) {
        const k = 1 - band / minSemi;
        ellAIn = cx * k;
        ellBIn = cy * k;
        skipEllipse = ellAIn > 1 && ellBIn > 1;
      }
    }

    const invScale = 1 / scale;
    const invDepth = 1 / dv.depth;

    for (let j = jStart; j <= jEnd; j++) {
      const y = (j + 0.5) * invScale - pad;
      let rowSkip = false;
      let rowX0 = innerX0;
      let rowX1 = innerX1;
      if (skipRect && y >= innerY0 && y <= innerY1) {
        rowSkip = true;
      } else if (skipEllipse) {
        const dy = Math.abs(y - cy);
        if (dy < ellBIn) {
          const t = dy / ellBIn;
          const dx = ellAIn * Math.sqrt(1 - t * t);
          rowX0 = cx - dx;
          rowX1 = cx + dx;
          rowSkip = dx > 1;
        }
      }
      const rowBase = j * gridW;

      for (let i = iStart; i <= iEnd; i++) {
        const x = (i + 0.5) * invScale - pad;
        if (rowSkip && x > rowX0 && x < rowX1) {
          i = Math.max(i, Math.floor((rowX1 + pad) * scale) - 1);
          continue;
        }
        const sSample = evalAnalyticSdf(x, y, width, height, analytic);
        const u = -sSample.d * invDepth;
        if (u <= 0 || u >= 1) continue;
        const s = glassProfile(u);
        if (s > 0) {
          const o = (rowBase + i) * 4;

          od[o] = Math.round(255 * (0.5 - 0.5 * sSample.nx * s));
          od[o + 1] = Math.round(255 * (0.5 - 0.5 * sSample.ny * s));
          ink++;
        }
      }
    }
  } else {
    const field = samplePathField(width, height, pad, pathD, scale);
    if (!field) return null;
    const invDepth = 1 / dv.depth;
    for (let k = 0; k < field.w * field.h; k++) {
      const s = glassProfile(-field.d[k] * invDepth);
      if (s > 0) {
        const o = k * 4;
        od[o] = Math.round(255 * (0.5 - 0.5 * field.nx[k] * s));
        od[o + 1] = Math.round(255 * (0.5 - 0.5 * field.ny[k] * s));
        ink++;
      }
    }
  }

  if (ink === 0) return null;
  work.ctx.putImageData(out, 0, 0);

  return {
    uri: work.canvas.toDataURL("image/png"),
    pad,
    width,
    height,
    scaleR: 2 * dv.peakR,
    scaleG: 2 * dv.peakG,
    scaleB: 2 * dv.peakB
  };
}

function buildOverlays(
  width: number,
  height: number,
  pathD: string,
  analytic: AnalyticShape | null,
  dv: GlassDerived,
  deviceScale: number
): { light: GlassOverlay | null; dark: GlassOverlay | null } {
  const scale = fitScale(Math.max(OVERLAY_SCALE, deviceScale), Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));

  const rimReachPx = Math.max(1.5, dv.depth * dv.spread);
  const invRimReach = 1 / rimReachPx;

  const work = getWorkCanvas(w, h);
  if (!work) return { light: null, dark: null };
  const image = work.ctx.createImageData(w, h);
  const ld = image.data;
  let hasLight = false;

  if (analytic) {
    let skipRect = false;
    let innerX0 = 0;
    let innerX1 = 0;
    let innerY0 = 0;
    let innerY1 = 0;
    let skipEllipse = false;
    const cx = width * 0.5;
    const cy = height * 0.5;
    let ellAIn = 0;
    let ellBIn = 0;

    if (analytic.kind === "rect") {
      const maxR = Math.max(...analytic.radii);
      const band = Math.max(rimReachPx, maxR) + 1;
      if (width > band * 2 && height > band * 2) {
        skipRect = true;
        innerX0 = band;
        innerX1 = width - band;
        innerY0 = band;
        innerY1 = height - band;
      }
    } else if (analytic.kind === "ellipse") {
      const band = rimReachPx + 1;
      const minSemi = Math.min(cx, cy);
      if (minSemi > band + 1) {
        const k = 1 - band / minSemi;
        ellAIn = cx * k;
        ellBIn = cy * k;
        skipEllipse = ellAIn > 1 && ellBIn > 1;
      }
    }

    const invScale = 1 / scale;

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
          const t = dy / ellBIn;
          const dx = ellAIn * Math.sqrt(1 - t * t);
          rowX0 = cx - dx;
          rowX1 = cx + dx;
          rowSkip = dx > 1;
        }
      }
      const rowBase = j * w;

      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) * invScale;
        if (rowSkip && x > rowX0 && x < rowX1) {
          i = Math.max(i, Math.floor(rowX1 * scale) - 1);
          continue;
        }
        const sSample = evalAnalyticSdf(x, y, width, height, analytic);
        const cov = clamp01(0.5 - sSample.d * scale);
        if (cov <= 0) continue;

        const distIn = -sSample.d;
        const lim = distIn * invRimReach;
        if (lim >= 1) continue;

        const u = 1 - lim;
        const fall = lim <= 0 ? 1 : u * u * Math.sqrt(u);
        const dot = sSample.nx * dv.lx + sSample.ny * dv.ly;

        const dotp = dot >= 0 ? Math.pow(dot, 2.2) : 0.22 * Math.pow(-dot, 2.6);
        const env = GLASS_RIM_FLOOR + (1 - GLASS_RIM_FLOOR) * dotp;
        const alpha = Math.round(clamp01(dv.intensity * env * fall * cov) * 255);
        if (alpha > 0) {
          const o = (rowBase + i) * 4;
          ld[o] = 255;
          ld[o + 1] = 255;
          ld[o + 2] = 255;
          ld[o + 3] = alpha;
          hasLight = true;
        }
      }
    }
  } else {
    const pad = Math.max(4, Math.ceil(dv.darkW) + 2);
    const padPx = Math.round(pad * scale);
    const field = samplePathField(width, height, pad, pathD, scale);
    if (!field) return { light: null, dark: null };

    for (let j = 0; j < h; j++) {
      const sj = Math.min(field.h - 1, j + padPx);
      for (let i = 0; i < w; i++) {
        const si = Math.min(field.w - 1, i + padPx);
        const k = si + sj * field.w;
        const cov = field.cov[k];
        if (cov <= 0) continue;

        const distIn = -field.d[k];
        const lim = distIn * invRimReach;
        if (lim >= 1) continue;

        const u = 1 - lim;
        const fall = lim <= 0 ? 1 : u * u * Math.sqrt(u);
        const dot = field.nx[k] * dv.lx + field.ny[k] * dv.ly;
        const dotp = dot >= 0 ? Math.pow(dot, 2.2) : 0.22 * Math.pow(-dot, 2.6);
        const env = GLASS_RIM_FLOOR + (1 - GLASS_RIM_FLOOR) * dotp;
        const alpha = Math.round(clamp01(dv.intensity * env * fall * cov) * 255);
        if (alpha > 0) {
          const o = (i + j * w) * 4;
          ld[o] = 255;
          ld[o + 1] = 255;
          ld[o + 2] = 255;
          ld[o + 3] = alpha;
          hasLight = true;
        }
      }
    }
  }

  if (!hasLight) return { light: null, dark: null };
  work.ctx.putImageData(image, 0, 0);
  return {
    light: { uri: work.canvas.toDataURL("image/png"), width, height },
    dark: null
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
