import { parsePathData, serializePathData } from "../../../core/geometry/path-data";
import {
  parseIconBodyWith,
  readSvgAttrs,
  type IconGeometry,
  type IconLineCap,
  type IconLineJoin,
  type IconMode
} from "./svg-body-core";

export type { IconGeometry, IconLineCap, IconLineJoin, IconMode };

export interface ParsedSvgIcon extends IconGeometry {
  width: number;
  height: number;
}

const num = (v: string | undefined, fallback = 0): number => {
  const n = v === undefined ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function parseIconBody(body: string): IconGeometry | null {
  return parseIconBodyWith(body, {
    parsePathData,
    serializePathData: serializePathData as (net: never) => string
  });
}

export function scaleSvgPathData(
  d: string,
  from: { x: number; y: number; width: number; height: number },
  toWidth: number,
  toHeight: number
): string | null {
  const parsed = parsePathData(d);
  if (!parsed || !(from.width > 0) || !(from.height > 0)) return null;
  const sx = toWidth / from.width;
  const sy = toHeight / from.height;
  const map = (p: { x: number; y: number }) => ({
    x: round2((p.x - from.x) * sx),
    y: round2((p.y - from.y) * sy)
  });
  return serializePathData({
    closed: parsed.closed,
    anchors: parsed.anchors.map((a) => ({ ...map(a), ...(a.m ? { m: true as const } : {}) })),
    segments: parsed.segments.map((s) =>
      s.kind === "line" ? s : s.kind === "quad" ? { ...s, c: map(s.c) } : { ...s, ca: map(s.ca), cb: map(s.cb) }
    )
  });
}

export function parseSvgIconDocument(
  svgMarkup: string,
  opts: { size?: number; strokeWidth?: number } = {}
): ParsedSvgIcon | null {
  const geom = parseIconBody(svgMarkup);
  if (!geom) return null;

  const svgTagMatch = /<svg\b([^>]*)>/i.exec(svgMarkup);
  const svgAttrs = svgTagMatch ? readSvgAttrs(svgTagMatch[1]) : {};
  const vbParts = (svgAttrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  const hasVb = vbParts.length === 4 && vbParts.every(Number.isFinite) && vbParts[2] > 0 && vbParts[3] > 0;
  const vb = hasVb
    ? { x: vbParts[0], y: vbParts[1], width: vbParts[2], height: vbParts[3] }
    : { x: 0, y: 0, width: num(svgAttrs.width, 24) || 24, height: num(svgAttrs.height, 24) || 24 };

  const targetW = opts.size && opts.size > 0 ? round2(opts.size) : round2(vb.width);
  const targetH =
    opts.size && opts.size > 0 ? round2((opts.size * vb.height) / vb.width) : round2(vb.height);
  const needsBake = vb.x !== 0 || vb.y !== 0 || Math.abs(targetW - vb.width) > 1e-6 || Math.abs(targetH - vb.height) > 1e-6;
  const d = needsBake ? scaleSvgPathData(geom.d, vb, targetW, targetH) : geom.d;
  if (!d) return null;

  const baseStroke = geom.strokeWidth ?? 2;
  const scaledStroke =
    geom.mode === "stroke"
      ? opts.strokeWidth && opts.strokeWidth > 0
        ? round2(opts.strokeWidth)
        : round2(baseStroke * (targetW / vb.width))
      : undefined;

  return { ...geom, d, width: targetW, height: targetH, strokeWidth: scaledStroke };
}
