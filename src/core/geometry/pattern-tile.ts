import type { PatternPaint } from "../dsl/types";


export interface PatternBox {
  width: number;
  height: number;
}

const DEFAULT_WEIGHT = 2;
const DEFAULT_ANGLE = 45;
const MIN_WEIGHT = 0.1;

const positive = (value: number | undefined, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;

const mod = (value: number, period: number): number => ((value % period) + period) % period;

export const isStripeMotif = (motif: PatternPaint["motif"]): boolean =>
  motif === "diagonal-stripes" || motif === "crosshatch";

export function patternPitch(paint: PatternPaint): { x: number; y: number } {
  const scale = positive(paint.scale, 1);
  const spacingX = Math.max(0, paint.spacing?.x ?? 0);
  const spacingY = Math.max(0, paint.spacing?.y ?? 0);
  const cellX = Math.max(1, (paint.tile?.width ?? 16) * scale);
  const cellY = Math.max(1, (paint.tile?.height ?? 16) * scale);
  const stepX = cellX + spacingX;
  const stepY = cellY + spacingY;
  const factor = paint.motif === "checker" ? 2 : 1;
  return { x: Math.max(1, stepX * factor), y: Math.max(1, stepY * factor) };
}

const HEX_TILE_MOTIFS = new Set<PatternPaint["motif"]>(["dots", "grid", "checker"]);

const hexShift = (paint: PatternPaint): { x: number; y: number } | null => {
  if (!HEX_TILE_MOTIFS.has(paint.motif)) return null;
  if (paint.tileType === "horizontal-hexagonal") return { x: 0.5, y: 1 };
  if (paint.tileType === "vertical-hexagonal") return { x: 1, y: 0.5 };
  return null;
};

export function patternTileSize(paint: PatternPaint): { x: number; y: number } {
  const pitch = patternPitch(paint);
  return hexShift(paint) ? { x: pitch.x * 2, y: pitch.y * 2 } : pitch;
}

export function patternOrigin(paint: PatternPaint, box?: PatternBox): { x: number; y: number } {
  const tile = patternTileSize(paint);
  const alignment = paint.alignment ?? "start";
  if (alignment === "start" || !box) return { x: 0, y: 0 };
  const remainderX = box.width % tile.x;
  const remainderY = box.height % tile.y;
  return alignment === "center"
    ? { x: remainderX / 2, y: remainderY / 2 }
    : { x: remainderX, y: remainderY };
}

export function patternWeight(paint: PatternPaint, period: number): number {
  const raw = typeof paint.weight === "number" && Number.isFinite(paint.weight)
    ? paint.weight
    : DEFAULT_WEIGHT;
  return Math.min(Math.max(MIN_WEIGHT, raw), Math.max(MIN_WEIGHT, period / 2));
}

const resolvedAngle = (paint: PatternPaint): number =>
  typeof paint.angle === "number" && Number.isFinite(paint.angle) ? paint.angle : DEFAULT_ANGLE;

export function stripePhase(box: PatternBox, angle: number): number {
  const rad = (angle * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const lineLength = Math.abs(box.width * sin) + Math.abs(box.height * cos);
  return lineLength / 2 - (box.width / 2) * sin + (box.height / 2) * cos;
}

export function stripeStart(box: PatternBox, angle: number): { x: number; y: number } {
  const rad = (angle * Math.PI) / 180;
  const sin = Math.sin(rad);
  const cos = Math.cos(rad);
  const lineLength = Math.abs(box.width * sin) + Math.abs(box.height * cos);
  return {
    x: box.width / 2 - (lineLength / 2) * sin,
    y: box.height / 2 + (lineLength / 2) * cos
  };
}

export interface StripeBand {
  at: number;
  color: string;
}

function bandStops(bands: StripeBand[], period: number): string {
  return bands
    .map((band, i) => `${band.color} ${round(band.at)}px ${round(bands[i + 1]?.at ?? period)}px`)
    .join(", ");
}

const round = (value: number): number => Math.round(value * 1000) / 1000;

const num = (value: number): string => String(round(value));

export function stripeBands(
  phase: number,
  width: number,
  period: number,
  on: string,
  off: string
): StripeBand[] {
  const gap = Math.min(Math.max(MIN_WEIGHT, width), period);
  const cuts = new Set<number>([0, period]);
  for (let k = -2; k <= 2; k++) {
    for (const boundary of [phase + k * period, phase + gap + k * period]) {
      const value = Math.round(boundary * 1000) / 1000;
      if (value > 0.0001 && value < period - 0.0001) cuts.add(value);
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  const bands: StripeBand[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const at = sorted[i];
    const next = sorted[i + 1];
    const onBand = mod((at + next) / 2 - phase, period) < gap;
    bands.push({ at, color: onBand ? on : off });
  }
  return bands;
}

export type PatternSvgShape =
  | { kind: "rect"; x: number; y: number; width: number; height: number; fill: string; rotate?: number }
  | { kind: "circle"; cx: number; cy: number; r: number; fill: string };

export interface PatternSvgGradient {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: { offset: number; color: string }[];
}

export type PatternSvgPaint =
  | { kind: "tile"; width: number; height: number; x: number; y: number; background?: string; shapes: PatternSvgShape[] }
  | { kind: "stripes"; gradient: PatternSvgGradient };

const offColor = (paint: PatternPaint): string => paint.background ?? "transparent";

export function patternSvgPaint(paint: PatternPaint, box: PatternBox): PatternSvgPaint {
  const pitch = patternPitch(paint);
  const origin = patternOrigin(paint, box);
  const foreground = paint.foreground;

  if (paint.motif === "diagonal-stripes") {
    const angle = resolvedAngle(paint);
    const period = pitch.x;
    const width = patternWeight(paint, period);
    const phase = mod(stripePhase(box, angle), period);
    const start = stripeStart(box, angle);
    const rad = (angle * Math.PI) / 180;
    const dirX = Math.sin(rad);
    const dirY = -Math.cos(rad);
    const bands = stripeBands(phase, width, period, foreground, offColor(paint));
    const stops: { offset: number; color: string }[] = [];
    bands.forEach((band, i) => {
      stops.push({ offset: band.at / period, color: band.color });
      stops.push({ offset: (bands[i + 1]?.at ?? period) / period, color: band.color });
    });
    return {
      kind: "stripes",
      gradient: {
        x1: start.x,
        y1: start.y,
        x2: start.x + period * dirX,
        y2: start.y + period * dirY,
        stops
      }
    };
  }

  if (paint.motif === "crosshatch") return { kind: "tile", ...crosshatchTile(paint, pitch, origin) };

  return { kind: "tile", ...motifTile(paint, pitch, origin) };
}

function motifShapes(paint: PatternPaint, pitch: { x: number; y: number }): PatternSvgShape[] {
  const foreground = paint.foreground;

  if (paint.motif === "dots") {
    const radius = patternWeight(paint, Math.min(pitch.x, pitch.y) * 2) / 2;
    return [{ kind: "circle", cx: pitch.x / 2, cy: pitch.y / 2, r: radius, fill: foreground }];
  }

  if (paint.motif === "grid") {
    const width = patternWeight(paint, Math.min(pitch.x, pitch.y));
    return [
      { kind: "rect", x: 0, y: 0, width, height: pitch.y, fill: foreground },
      { kind: "rect", x: 0, y: 0, width: pitch.x, height: width, fill: foreground }
    ];
  }

  const cellX = pitch.x / 2;
  const cellY = pitch.y / 2;
  return [
    { kind: "rect", x: cellX, y: 0, width: cellX, height: cellY, fill: foreground },
    { kind: "rect", x: 0, y: cellY, width: cellX, height: cellY, fill: foreground }
  ];
}

const shiftShape = (shape: PatternSvgShape, dx: number, dy: number): PatternSvgShape =>
  shape.kind === "circle"
    ? { ...shape, cx: shape.cx + dx, cy: shape.cy + dy }
    : { ...shape, x: shape.x + dx, y: shape.y + dy };

function motifTile(
  paint: PatternPaint,
  pitch: { x: number; y: number },
  origin: { x: number; y: number }
): Omit<Extract<PatternSvgPaint, { kind: "tile" }>, "kind"> {
  const base = motifShapes(paint, pitch);
  const shift = hexShift(paint);
  if (!shift) {
    return {
      width: pitch.x,
      height: pitch.y,
      x: origin.x,
      y: origin.y,
      ...(paint.background ? { background: paint.background } : {}),
      shapes: base
    };
  }
  const dx = pitch.x * shift.x;
  const dy = pitch.y * shift.y;
  return {
    width: pitch.x * 2,
    height: pitch.y * 2,
    x: origin.x,
    y: origin.y,
    ...(paint.background ? { background: paint.background } : {}),
    shapes: [...base, ...base.map((shape) => shiftShape(shape, dx, dy))]
  };
}

function tileDataUri(tile: Omit<Extract<PatternSvgPaint, { kind: "tile" }>, "kind">): string {
  const body = tile.shapes
    .map((shape) =>
      shape.kind === "circle"
        ? `<circle cx="${num(shape.cx)}" cy="${num(shape.cy)}" r="${num(shape.r)}" fill="${shape.fill}"/>`
        : `<rect x="${num(shape.x)}" y="${num(shape.y)}" width="${num(shape.width)}" height="${num(shape.height)}" fill="${shape.fill}"${
            shape.rotate !== undefined ? ` transform="rotate(${num(shape.rotate)})"` : ""
          }/>`
    )
    .join("");
  const background = tile.background
    ? `<rect width="${num(tile.width)}" height="${num(tile.height)}" fill="${tile.background}"/>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${num(tile.width)}" height="${num(tile.height)}" viewBox="0 0 ${num(tile.width)} ${num(tile.height)}">${background}${body}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function crosshatchTile(
  paint: PatternPaint,
  pitch: { x: number; y: number },
  origin: { x: number; y: number }
): Omit<Extract<PatternSvgPaint, { kind: "tile" }>, "kind"> {
  const angle = resolvedAngle(paint);
  const rad = (angle * Math.PI) / 180;
  const sin = Math.abs(Math.sin(rad));
  const cos = Math.abs(Math.cos(rad));
  const period = pitch.x;
  const weight = patternWeight(paint, period);
  const tileWidth = Math.max(1, period / Math.max(sin, 1e-3));
  const tileHeight = Math.max(1, period / Math.max(cos, 1e-3));
  const span = Math.max(tileWidth, tileHeight) * 2;
  const shapes: PatternSvgShape[] = [];

  for (const direction of [1, -1]) {
    const dirAngle = angle * direction;
    const steps = Math.ceil((span * 2) / period) + 2;
    for (let k = -steps; k <= steps; k++) {
      shapes.push({
        kind: "rect",
        x: -span,
        y: k * period - weight,
        width: span * 2,
        height: weight,
        fill: paint.foreground,
        rotate: dirAngle
      });
    }
  }

  return {
    width: tileWidth,
    height: tileHeight,
    x: origin.x,
    y: origin.y,
    ...(paint.background ? { background: paint.background } : {}),
    shapes
  };
}

export function patternCssBackground(paint: PatternPaint, box?: PatternBox): string {
  const pitch = patternPitch(paint);
  const origin = patternOrigin(paint, box);
  const foreground = paint.foreground;
  const off = offColor(paint);

  if (paint.motif === "diagonal-stripes") {
    const angle = resolvedAngle(paint);
    const period = pitch.x;
    const width = patternWeight(paint, period);
    const bands = stripeBands(box ? mod(stripePhase(box, angle), period) : 0, width, period, foreground, off);
    return `repeating-linear-gradient(${angle}deg, ${bandStops(bands, period)})`;
  }

  if (hexShift(paint)) {
    const tile = motifTile(paint, pitch, origin);
    return `${tileDataUri(tile)} ${num(origin.x)}px ${num(origin.y)}px / ${num(tile.width)}px ${num(tile.height)}px repeat`;
  }

  if (paint.motif === "dots") {
    const radius = patternWeight(paint, Math.min(pitch.x, pitch.y) * 2) / 2;
    const layer = `radial-gradient(circle at 50% 50%, ${foreground} 0 ${radius}px, ${off} ${radius}px)`;
    return `${layer} ${origin.x}px ${origin.y}px / ${pitch.x}px ${pitch.y}px repeat`;
  }

  if (paint.motif === "grid") {
    const width = patternWeight(paint, Math.min(pitch.x, pitch.y));
    const vertical = `linear-gradient(90deg, ${foreground} 0 ${width}px, ${off} ${width}px)`;
    const horizontal = `linear-gradient(180deg, ${foreground} 0 ${width}px, ${off} ${width}px)`;
    return `${vertical} ${origin.x}px 0 / ${pitch.x}px 100% repeat-x, ${horizontal} 0 ${origin.y}px / 100% ${pitch.y}px repeat-y`;
  }

  if (paint.motif === "checker") {
    const layer = `conic-gradient(${foreground} 0 25%, ${off} 0 50%, ${foreground} 0 75%, ${off} 0)`;
    return `${layer} ${origin.x}px ${origin.y}px / ${pitch.x}px ${pitch.y}px repeat`;
  }

  const tile = crosshatchTile(paint, pitch, origin);
  return `${tileDataUri(tile)} ${num(origin.x)}px ${num(origin.y)}px / ${num(tile.width)}px ${num(tile.height)}px repeat`;
}
