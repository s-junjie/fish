import type { TransformableBox } from "../../core/geometry/transforms";
import { elementTransformMatrix } from "../../core/geometry/transforms";
import { matrixToSvg, multiply, scale, translation } from "../../core/geometry/matrix";

export const MIN_TILT_SCREEN_PX = 24;
export const MIN_TILT_ZOOM = 0.08;
const OVERVIEW_ZOOM = 0.25;
const OVERVIEW_SHORT_EDGE_PX = 80;

export function paintsTilt3d(w: number, h: number, zoom: number): boolean {
  if (!(zoom >= MIN_TILT_ZOOM)) return false;
  const short = Math.min(w, h) * zoom;
  if (short < MIN_TILT_SCREEN_PX) return false;
  return !(zoom < OVERVIEW_ZOOM && short < OVERVIEW_SHORT_EDGE_PX);
}

export function tiltFlatTransform(el: TransformableBox, cx: number, cy: number): string | undefined {
  const rx = el.rotateX || 0;
  const ry = el.rotateY || 0;
  if (!rx && !ry) return undefined;
  const rad = Math.PI / 180;
  const flat = multiply(
    translation(cx, cy),
    multiply(scale(Math.cos(ry * rad), Math.cos(rx * rad)), translation(-cx, -cy))
  );
  return matrixToSvg(multiply(elementTransformMatrix(el, cx, cy), flat));
}
