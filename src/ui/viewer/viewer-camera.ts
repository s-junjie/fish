import type { Rect } from "../../core/geometry/bounds";
import { fitRect } from "../../core/geometry/fit";
import { calculateVisibleViewport, type ViewportBox } from "../../core/geometry/cull";
import { EMPTY_CANVAS_FALLBACK, hasExplicitCanvasSize } from "../../core/geometry/page-bounds";
import { clampZoom, MIN_ZOOM } from "../../core/geometry/viewport";


export interface ViewerCamera {
  zoom: number;
  pan: { x: number; y: number };
}

export interface ViewerSize {
  width: number;
  height: number;
}

export const VIEWER_FIT_MARGIN = 14;

export const VIEWER_KEEP_VISIBLE = 56;

const FIT_MAX_ZOOM = 1;

export function boardBounds(
  canvas: { width?: number; height?: number } | undefined,
  content: Rect | null
): Rect {
  if (!hasExplicitCanvasSize(canvas)) {
    return content ?? { x: 0, y: 0, width: EMPTY_CANVAS_FALLBACK.width, height: EMPTY_CANVAS_FALLBACK.height };
  }
  const board: Rect = {
    x: 0,
    y: 0,
    width: Math.max(1, canvas.width),
    height: Math.max(1, canvas.height)
  };
  if (!content) return board;
  const minX = Math.min(board.x, content.x);
  const minY = Math.min(board.y, content.y);
  const maxX = Math.max(board.x + board.width, content.x + content.width);
  const maxY = Math.max(board.y + board.height, content.y + content.height);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

const IDENTITY: ViewerCamera = { zoom: 1, pan: { x: 0, y: 0 } };

export function fitCamera(bounds: Rect | null, size: ViewerSize): ViewerCamera {
  if (size.width <= 0 || size.height <= 0) return IDENTITY;
  const fit = fitRect(
    bounds,
    { x: 0, y: 0, width: size.width, height: size.height },
    { margin: VIEWER_FIT_MARGIN, minZoom: MIN_ZOOM, maxZoom: FIT_MAX_ZOOM }
  );
  return fit ?? IDENTITY;
}

export function zoomCameraAt(
  camera: ViewerCamera,
  screenX: number,
  screenY: number,
  factor: number
): ViewerCamera {
  const zoom = clampZoom(camera.zoom * factor);
  if (zoom === camera.zoom) return camera;
  const worldX = (screenX - camera.pan.x) / camera.zoom;
  const worldY = (screenY - camera.pan.y) / camera.zoom;
  return { zoom, pan: { x: screenX - worldX * zoom, y: screenY - worldY * zoom } };
}

export function panCamera(camera: ViewerCamera, dx: number, dy: number): ViewerCamera {
  return { zoom: camera.zoom, pan: { x: camera.pan.x + dx, y: camera.pan.y + dy } };
}

export function clampCameraPan(
  camera: ViewerCamera,
  bounds: Rect | null,
  size: ViewerSize
): ViewerCamera {
  if (!bounds || size.width <= 0 || size.height <= 0) return camera;
  const keep = Math.min(VIEWER_KEEP_VISIBLE, size.width, size.height);
  const minX = keep - (bounds.x + bounds.width) * camera.zoom;
  const maxX = size.width - keep - bounds.x * camera.zoom;
  const minY = keep - (bounds.y + bounds.height) * camera.zoom;
  const maxY = size.height - keep - bounds.y * camera.zoom;
  const x = Math.min(Math.max(camera.pan.x, minX), maxX);
  const y = Math.min(Math.max(camera.pan.y, minY), maxY);
  if (x === camera.pan.x && y === camera.pan.y) return camera;
  return { zoom: camera.zoom, pan: { x, y } };
}

export function cameraViewportBox(camera: ViewerCamera, size: ViewerSize): ViewportBox | null {
  if (size.width <= 0 || size.height <= 0) return null;
  return calculateVisibleViewport(camera.pan, camera.zoom, size.width, size.height);
}
