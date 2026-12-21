
import type { ImageCrop } from "../../../core/dsl/types";
import type { CropBox as FillSize } from "../../../core/geometry/image-crop";
import { coverScale } from "../../_host";
import type { FigmaPaint } from "./figma-types";

type QuarterTurn = 0 | 90 | 180 | 270;

function quarterTurn(paint: FigmaPaint): QuarterTurn {
  if (paint.scaleMode === "CROP" || paint.scaleMode === "TILE") return 0;
  const raw = paint.rotation;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 0;
  const snapped = (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
  return snapped as QuarterTurn;
}

export function figmaFillIsTurned(paint: FigmaPaint): boolean {
  return quarterTurn(paint) !== 0;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const isSize = (size: FillSize | null | undefined): size is FillSize =>
  !!size && size.width > 0 && size.height > 0;
const isNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

const UNEVEN_TOLERANCE = 0.1;

function cropFromImageTransform(
  paint: FigmaPaint,
  box: FillSize,
  natural: FillSize
): ImageCrop | null {
  const m = paint.imageTransform;
  if (!Array.isArray(m) || m.length < 2) return null;
  const [a, b, tx] = m[0] ?? [];
  const [c, d, ty] = m[1] ?? [];
  if (![a, b, tx, c, d, ty].every(isNumber)) return null;
  const det = a * d - b * c;
  if (!(Math.abs(det) > 1e-9)) return null;
  if (det < 0) return null;

  const toLayerX = { x: d / det, y: -c / det };
  const toLayerY = { x: -b / det, y: a / det };
  const axisX = { x: toLayerX.x * box.width, y: toLayerX.y * box.height };
  const axisY = { x: toLayerY.x * box.width, y: toLayerY.y * box.height };
  const scaleX = Math.hypot(axisX.x, axisX.y) / natural.width;
  const scaleY = Math.hypot(axisY.x, axisY.y) / natural.height;
  if (!(scaleX > 0) || !(scaleY > 0)) return null;
  if (Math.abs(scaleX - scaleY) > UNEVEN_TOLERANCE * Math.max(scaleX, scaleY)) return null;

  const paintScale = (scaleX + scaleY) / 2;
  const width = natural.width * paintScale;
  const height = natural.height * paintScale;
  const originX = -(toLayerX.x * tx + toLayerY.x * ty) * box.width;
  const originY = -(toLayerX.y * tx + toLayerY.y * ty) * box.height;
  const centerX = originX + (axisX.x + axisY.x) / 2;
  const centerY = originY + (axisX.y + axisY.y) / 2;
  const rotation = round4((((Math.atan2(axisX.y, axisX.x) * 180) / Math.PI) % 360 + 360) % 360);

  return {
    x: round4((centerX - width / 2) / box.width),
    y: round4((centerY - height / 2) / box.height),
    scale: round4(paintScale / coverScale(box, natural)),
    ...(rotation !== 0 ? { rotation } : {})
  };
}

export function figmaFillCrop(
  paint: FigmaPaint,
  box: FillSize | null | undefined,
  natural: FillSize | null | undefined
): ImageCrop | null {
  if (paint.scaleMode === "CROP") {
    return isSize(box) && isSize(natural) ? cropFromImageTransform(paint, box, natural) : null;
  }
  const turn = quarterTurn(paint);
  if (turn === 0) return null;
  if (!isSize(box) || !isSize(natural)) return null;

  const rotation = (360 - turn) % 360;
  const swapped = turn === 90 || turn === 270;
  const cover = coverScale(box, natural);
  const paintScale = swapped
    ? Math.max(box.width / natural.height, box.height / natural.width)
    : cover;
  const width = natural.width * paintScale;
  const height = natural.height * paintScale;

  return {
    x: round4((box.width - width) / (2 * box.width)),
    y: round4((box.height - height) / (2 * box.height)),
    scale: round4(paintScale / cover),
    rotation
  };
}
