import { DesignDocument, DesignElement, ImagePaint, Paint } from "../../core/dsl/types";
import { elementPivot, elementTransform, getRotateCursor } from "../../core/geometry/transforms";
import { worldOriginOf } from "../../core/interactions/component-swap";
import {
  CropCorner,
  CropHandle,
  CropPlacement,
  assetNaturalSize,
  cropCorners,
  cropFramePoints,
  cropRotateZones,
  imageCropPlacement
} from "../../core/geometry/image-crop";
import { ImagePaintImage, imagePaintImage } from "./image-paint-attrs";
import {
  CANVAS_CROP_DIM,
  CANVAS_GUIDE,
  CANVAS_ON_SELECT,
  CANVAS_SELECT,
  withAlpha
} from "./canvas-colors";

export interface ImageCropOverlayProps {
  doc: DesignDocument;
  el: DesignElement;
  paintIndex: number;
  zoom: number;
  onMovePointerDown: (e: PointerEvent, el: DesignElement, paintIndex: number) => void;
  onHandlePointerDown: (e: PointerEvent, el: DesignElement, paintIndex: number, handle: CropHandle) => void;
  onRotatePointerDown?: (
    e: PointerEvent,
    el: DesignElement,
    paintIndex: number,
    corner: CropCorner,
    baseAngle: number
  ) => void;
}

const HANDLE_CURSOR: Record<CropHandle, string> = {
  nw: "nwse-resize",
  ne: "nesw-resize",
  se: "nwse-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  w: "ew-resize",
  e: "ew-resize"
};

const HANDLE_DIR: Record<CropHandle, { x: 0 | 1 | -1; y: 0 | 1 | -1 }> = {
  nw: { x: 1, y: 1 },
  ne: { x: -1, y: 1 },
  se: { x: -1, y: -1 },
  sw: { x: 1, y: -1 },
  n: { x: 1, y: 0 },
  s: { x: 1, y: 0 },
  e: { x: 0, y: 1 },
  w: { x: 0, y: 1 }
};

const HANDLE_RIM = 1.5;

const HANDLE_THICK = 4;
const CORNER_ARM = 14;
const EDGE_BAR = 10;

const GRAB_R = 12;

const ROTATE_ZONE_R = 10;
const ROTATE_ZONE_GAP = 18;

const CROP_DIM_ALPHA = 0.4;

export function cropPlacementOf(
  doc: DesignDocument,
  el: DesignElement,
  paintIndex: number
): { paint: ImagePaint; placement: CropPlacement; image: ImagePaintImage } | null {
  const paint = (el.fills ?? [])[paintIndex] as Paint | undefined;
  if (!paint || paint.type !== "image") return null;
  if (paint.fit !== "crop" || !paint.crop) return null;
  const asset = (doc.assets ?? []).find((a) => a.id === paint.assetId);
  const natural = assetNaturalSize(asset);
  if (!asset || !natural) return null;
  const box = { width: el.width, height: el.height };
  const placement = imageCropPlacement(box, natural, paint.crop);
  const image = imagePaintImage(paint, box, asset);
  if (!placement || !image) return null;
  return { paint: paint as ImagePaint, placement, image };
}

export function ImageCropOverlay({
  doc,
  el,
  paintIndex,
  zoom,
  onMovePointerDown,
  onHandlePointerDown,
  onRotatePointerDown
}: ImageCropOverlayProps) {
  const resolved = cropPlacementOf(doc, el, paintIndex);
  if (!resolved) return null;
  const { placement, image } = resolved;

  const origin = worldOriginOf(doc, el);
  const worldX = origin.x + el.x;
  const worldY = origin.y + el.y;
  const pivot = elementPivot(el);
  const cx = worldX + pivot.x - el.x;
  const cy = worldY + pivot.y - el.y;
  const rot = el.rotation || 0;

  const box = { width: el.width, height: el.height };
  const rim = HANDLE_RIM / zoom;
  const handles = cropFramePoints(box).map((h) => ({
    id: h.id,
    x: h.x + worldX,
    y: h.y + worldY,
    cursor: HANDLE_CURSOR[h.id]
  }));
  const zones = cropRotateZones(box, ROTATE_ZONE_GAP / zoom).map((z) => ({
    id: z.id,
    angle: z.angle,
    x: z.x + worldX,
    y: z.y + worldY
  }));

  const bitmap = cropCorners(placement).map((c) => ({ id: c.id, x: c.x + worldX, y: c.y + worldY }));
  const bitmapCenter = { x: placement.centerX + worldX, y: placement.centerY + worldY };

  const quadPath = bitmap.map((c, i) => `${i === 0 ? "M" : "L"}${c.x} ${c.y}`).join("") + "Z";
  const framePath = `M${worldX} ${worldY}H${worldX + el.width}V${worldY + el.height}H${worldX}Z`;
  const outsidePath = `${quadPath}${framePath}`;
  const outsideClipId = `image_crop_outside_${el.id}`;

  return (
    <g data-overlay="true" data-image-crop-overlay="1" transform={elementTransform(el, cx, cy)}>
      <clipPath id={outsideClipId} clipPathUnits="userSpaceOnUse">
        <path d={outsidePath} clipRule="evenodd" />
      </clipPath>

      {}
      <g data-image-crop-outside="1" clipPath={`url(#${outsideClipId})`} pointerEvents="none">
        <g transform={`translate(${worldX} ${worldY})`}>
          <image {...image} />
        </g>
      </g>

      {}
      <path
        data-image-crop-dim="1"
        d={outsidePath}
        fillRule="evenodd"
        fill={withAlpha(CANVAS_CROP_DIM, CROP_DIM_ALPHA)}
        clipPath={`url(#${outsideClipId})`}
        style={{ cursor: "move" }}
        onPointerDown={(e) => onMovePointerDown(e as any, el, paintIndex)}
      />

      <rect
        data-image-crop-bitmap="1"
        x={bitmapCenter.x - placement.width / 2}
        y={bitmapCenter.y - placement.height / 2}
        width={placement.width}
        height={placement.height}
        fill="none"
        stroke={CANVAS_SELECT}
        strokeWidth={1 / zoom}
        opacity={0.5}
        pointerEvents="none"
        transform={
          placement.rotation ? `rotate(${placement.rotation} ${bitmapCenter.x} ${bitmapCenter.y})` : undefined
        }
      />

      <rect
        data-image-crop-frame="1"
        x={worldX}
        y={worldY}
        width={el.width}
        height={el.height}
        fill="none"
        stroke={CANVAS_GUIDE}
        strokeWidth={rim}
        strokeDasharray={`${4 / zoom} ${3 / zoom}`}
        pointerEvents="none"
      />

      <rect
        data-image-crop-move="1"
        x={worldX}
        y={worldY}
        width={el.width}
        height={el.height}
        fill="transparent"
        style={{ cursor: "move" }}
        onPointerDown={(e) => onMovePointerDown(e as any, el, paintIndex)}
      />

      {}
      {handles.map(({ id, x, y, cursor }) => {
        const dir = HANDLE_DIR[id];
        const corner = dir.x !== 0 && dir.y !== 0;
        const reach = (corner ? CORNER_ARM : EDGE_BAR) / zoom;
        const d = corner
          ? `M${dir.x * reach} 0H0V${dir.y * reach}`
          : dir.x
            ? `M${-reach} 0H${reach}`
            : `M0 ${-reach}V${reach}`;
        const thick = HANDLE_THICK / zoom;
        return (
          <g
            key={id}
            data-image-crop-handle={id}
            transform={`translate(${x} ${y})`}
            style={{ cursor }}
            onPointerDown={(e) => onHandlePointerDown(e as any, el, paintIndex, id)}
          >
            <circle r={GRAB_R / zoom} fill="transparent" />
            <path
              d={d}
              fill="none"
              stroke={CANVAS_SELECT}
              strokeWidth={thick + 2 * rim}
              strokeLinecap="square"
              strokeLinejoin="miter"
              pointerEvents="none"
            />
            <path
              d={d}
              fill="none"
              stroke={CANVAS_ON_SELECT}
              strokeWidth={thick}
              strokeLinecap="square"
              strokeLinejoin="miter"
              pointerEvents="none"
            />
          </g>
        );
      })}

      {}
      {onRotatePointerDown &&
        zones.map(({ id, x, y, angle }) => (
          <circle
            key={`rotate_${id}`}
            data-image-crop-rotate={id}
            cx={x}
            cy={y}
            r={ROTATE_ZONE_R / zoom}
            fill="transparent"
            style={{ cursor: getRotateCursor(rot + angle) }}
            onPointerDown={(e) => onRotatePointerDown(e as any, el, paintIndex, id, angle)}
          />
        ))}
    </g>
  );
}
