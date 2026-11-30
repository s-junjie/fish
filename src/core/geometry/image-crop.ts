import type { ImageCrop } from "../dsl/types";
import type { ResizeHandleType } from "./snap-guides";
import { focalAnchor } from "./image-fit";

export interface CropBox {
  width: number;
  height: number;
}

export interface CropNatural {
  width: number;
  height: number;
}

export type CropCorner = "nw" | "ne" | "se" | "sw";
export type CropEdge = "n" | "e" | "s" | "w";
export type CropHandle = CropCorner | CropEdge;

export const CROP_MIN_SCALE = 0.001;
export const CROP_MAX_SCALE = 1000;
export const MAX_OFFSET = 1000;

const isPositive = (n: number): boolean => Number.isFinite(n) && n > 0;

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export function coverScale(box: CropBox, natural: CropNatural): number {
  return Math.max(box.width / natural.width, box.height / natural.height);
}

export function containScale(box: CropBox, natural: CropNatural): number {
  return Math.min(box.width / natural.width, box.height / natural.height);
}

export function canPlaceCrop(box: CropBox, natural: CropNatural | undefined | null): boolean {
  return (
    !!natural &&
    isPositive(box.width) &&
    isPositive(box.height) &&
    isPositive(natural.width) &&
    isPositive(natural.height)
  );
}

export function assetNaturalSize(
  asset: { width?: number; height?: number } | undefined | null
): CropNatural | null {
  return asset && isPositive(asset.width as number) && isPositive(asset.height as number)
    ? { width: asset.width as number, height: asset.height as number }
    : null;
}

export interface CropPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  paintScale: number;
  rotation: number;
  centerX: number;
  centerY: number;
  transform: string;
}

export function imageCropPlacement(
  box: CropBox,
  natural: CropNatural,
  crop: ImageCrop
): CropPlacement | null {
  if (!canPlaceCrop(box, natural)) return null;
  const paintScale = coverScale(box, natural) * crop.scale;
  const width = natural.width * paintScale;
  const height = natural.height * paintScale;
  const x = crop.x * box.width;
  const y = crop.y * box.height;
  const rotation = crop.rotation ?? 0;
  const rotate = rotation
    ? ` rotate(${round4(rotation)} ${round4(width / 2)} ${round4(height / 2)})`
    : "";
  return {
    x,
    y,
    width,
    height,
    paintScale,
    rotation,
    centerX: x + width / 2,
    centerY: y + height / 2,
    transform: `translate(${round4(x)} ${round4(y)})${rotate} scale(${round4(paintScale)})`
  };
}

export interface CropFromFramingInput {
  box: CropBox;
  natural: CropNatural;
  fit?: "cover" | "contain" | "fill" | "crop";
  focalPoint?: { x: number; y: number };
}

export function cropFromFraming(input: CropFromFramingInput): ImageCrop {
  const { box, natural, focalPoint } = input;
  if (!canPlaceCrop(box, natural)) return { x: 0, y: 0, scale: 1 };
  const anchor = focalAnchor(focalPoint);
  return cropAt(box, natural, anchor, input.fit);
}

export function cropFromPosition(input: {
  box: CropBox;
  natural: CropNatural;
  position: { x: number; y: number };
  fit?: "cover" | "contain";
}): ImageCrop {
  const { box, natural, position, fit } = input;
  if (!canPlaceCrop(box, natural)) return { x: 0, y: 0, scale: 1 };
  return cropAt(box, natural, position, fit);
}

function cropAt(
  box: CropBox,
  natural: CropNatural,
  anchor: { x: number; y: number },
  fit?: "cover" | "contain" | "fill" | "crop"
): ImageCrop {
  const base = coverScale(box, natural);
  const scale = fit === "contain" ? containScale(box, natural) / base : 1;
  const width = natural.width * base * scale;
  const height = natural.height * base * scale;
  return {
    x: round4(((box.width - width) * anchor.x) / box.width),
    y: round4(((box.height - height) * anchor.y) / box.height),
    scale: round4(scale)
  };
}

export function coverCrop(box: CropBox, natural: CropNatural): ImageCrop {
  return cropFromFraming({ box, natural, fit: "cover" });
}

export function clampCrop(crop: ImageCrop): ImageCrop {
  const scale = Number.isFinite(crop.scale)
    ? Math.min(CROP_MAX_SCALE, Math.max(CROP_MIN_SCALE, crop.scale))
    : 1;
  const clampOffset = (n: number) =>
    Number.isFinite(n) ? Math.min(MAX_OFFSET, Math.max(-MAX_OFFSET, n)) : 0;
  const rotation = crop.rotation
    ? ((Number.isFinite(crop.rotation) ? crop.rotation : 0) % 360 + 360) % 360
    : undefined;
  return {
    x: round4(clampOffset(crop.x)),
    y: round4(clampOffset(crop.y)),
    scale: round4(scale),
    ...(rotation ? { rotation: round4(rotation) } : {})
  };
}

const HANDLE_FROM: Record<CropHandle, { x: number; y: number }> = {
  nw: { x: 0, y: 0 },
  ne: { x: 1, y: 0 },
  se: { x: 1, y: 1 },
  sw: { x: 0, y: 1 },
  n: { x: 0.5, y: 0 },
  e: { x: 1, y: 0.5 },
  s: { x: 0.5, y: 1 },
  w: { x: 0, y: 0.5 }
};

const ALL_HANDLES: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const CORNER_BASE_ANGLE: Record<CropCorner, number> = { nw: 0, ne: 90, se: 180, sw: 270 };

function rotateVec(dx: number, dy: number, degrees: number): { x: number; y: number } {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

export function cropFramePoints(box: CropBox): { id: CropHandle; x: number; y: number }[] {
  return ALL_HANDLES.map((id) => ({
    id,
    x: HANDLE_FROM[id].x * box.width,
    y: HANDLE_FROM[id].y * box.height
  }));
}

const FRAME_RESIZE: Record<CropHandle, ResizeHandleType> = {
  nw: "tl",
  n: "tm",
  ne: "tr",
  e: "mr",
  se: "br",
  s: "bm",
  sw: "bl",
  w: "ml"
};

export function cropHandleToResize(handle: CropHandle): ResizeHandleType {
  return FRAME_RESIZE[handle];
}

export interface CropPinInput {
  crop: ImageCrop;
  natural: CropNatural;
  from: { box: CropBox; origin: { x: number; y: number } };
  to: { box: CropBox; origin: { x: number; y: number } };
  rotation?: number;
}

export function cropPinnedToBox(input: CropPinInput): ImageCrop {
  const { crop, natural, from, to } = input;
  const before = imageCropPlacement(from.box, natural, crop);
  if (!before || !canPlaceCrop(to.box, natural)) return clampCrop(crop);
  const theta = input.rotation ?? 0;
  const pivotFrom = { x: from.box.width / 2, y: from.box.height / 2 };
  const pivotTo = { x: to.box.width / 2, y: to.box.height / 2 };

  const turned = rotateVec(before.centerX - pivotFrom.x, before.centerY - pivotFrom.y, theta);
  const onCanvas = {
    x: from.origin.x + pivotFrom.x + turned.x,
    y: from.origin.y + pivotFrom.y + turned.y
  };
  const back = rotateVec(
    onCanvas.x - to.origin.x - pivotTo.x,
    onCanvas.y - to.origin.y - pivotTo.y,
    -theta
  );
  const centre = { x: pivotTo.x + back.x, y: pivotTo.y + back.y };

  const baseFrom = coverScale(from.box, natural);
  const baseTo = coverScale(to.box, natural);
  const scale = baseTo > 0 ? (crop.scale * baseFrom) / baseTo : crop.scale;
  return clampCrop({
    ...crop,
    x: (centre.x - before.width / 2) / to.box.width,
    y: (centre.y - before.height / 2) / to.box.height,
    scale
  });
}

export function cropFromMove(start: ImageCrop, box: CropBox, dx: number, dy: number): ImageCrop {
  if (!isPositive(box.width) || !isPositive(box.height)) return clampCrop(start);
  return clampCrop({ ...start, x: start.x + dx / box.width, y: start.y + dy / box.height });
}

export function cropFromRotate(
  start: ImageCrop,
  center: { x: number; y: number },
  from: { x: number; y: number },
  to: { x: number; y: number }
): ImageCrop {
  const angle = (p: { x: number; y: number }) =>
    (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
  const delta = angle(to) - angle(from);
  if (!Number.isFinite(delta)) return clampCrop(start);
  return clampCrop({ ...start, rotation: (start.rotation ?? 0) + delta });
}

function pointOn(placement: CropPlacement, fx: number, fy: number): { x: number; y: number } {
  const turned = rotateVec(
    fx * placement.width - placement.width / 2,
    fy * placement.height - placement.height / 2,
    placement.rotation
  );
  return { x: placement.centerX + turned.x, y: placement.centerY + turned.y };
}

export function cropCorners(placement: CropPlacement): { id: CropCorner; x: number; y: number }[] {
  return (["nw", "ne", "se", "sw"] as CropCorner[]).map((id) => ({
    id,
    ...pointOn(placement, HANDLE_FROM[id].x, HANDLE_FROM[id].y)
  }));
}

export function cropRotateZones(
  box: CropBox,
  distance: number
): { id: CropCorner; x: number; y: number; angle: number }[] {
  return (["nw", "ne", "se", "sw"] as CropCorner[]).map((id) => {
    const fx = HANDLE_FROM[id].x;
    const fy = HANDLE_FROM[id].y;
    return {
      id,
      x: fx * box.width + (fx === 1 ? distance : -distance),
      y: fy * box.height + (fy === 1 ? distance : -distance),
      angle: CORNER_BASE_ANGLE[id]
    };
  });
}

export function croppedPlacement(
  paint: { fit?: string; crop?: ImageCrop },
  box: CropBox,
  natural: CropNatural | undefined | null
): CropPlacement | null {
  if (paint.fit !== "crop") return null;
  if (!paint.crop || !natural) return null;
  return imageCropPlacement(box, natural, paint.crop);
}
