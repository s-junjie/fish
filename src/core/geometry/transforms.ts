
import type { Matrix2D } from './matrix';
import {
  identityMatrix,
  invert,
  matrixToSvg,
  multiply,
  rotationAroundDeg,
  rotationDeg,
  scale,
  skew,
  transformPoint,
  translation
} from './matrix';
import type { Rect } from './bounds';
import { isLineElement } from './element-bounds';

export interface TransformableBox {
  type?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  flipX?: boolean;
  flipY?: boolean;
  skewX?: number;
  skewY?: number;
  rotateX?: number;
  rotateY?: number;
  perspective?: number;
  offsetX?: number;
  offsetY?: number;
  scaleX?: number;
  scaleY?: number;
}

export function elementPivot(
  el: TransformableBox,
  width: number = el.width,
  height: number = el.height
): { x: number; y: number } {
  if (isLineElement(el as never)) return { x: el.x, y: el.y };
  return { x: el.x + width / 2, y: el.y + height / 2 };
}

export function elementTransform(el: TransformableBox, cx: number, cy: number): string | undefined {
  const rot = el.rotation || 0;
  const flipX = !!el.flipX;
  const flipY = !!el.flipY;
  const skewX = el.skewX || 0;
  const skewY = el.skewY || 0;
  const ox = el.offsetX || 0;
  const oy = el.offsetY || 0;
  const sx = (el.scaleX ?? 1) * (flipX ? -1 : 1);
  const sy = (el.scaleY ?? 1) * (flipY ? -1 : 1);
  if (!ox && !oy && !rot && sx === 1 && sy === 1 && !skewX && !skewY) return undefined;
  if (skewX || skewY) return matrixToSvg(elementTransformMatrix(el, cx, cy));
  const ops: string[] = [];
  if (rot) ops.push(`rotate(${rot})`);
  if (sx !== 1 || sy !== 1) ops.push(`scale(${sx}, ${sy})`);
  return `translate(${cx + ox}, ${cy + oy})${ops.length ? ` ${ops.join(" ")}` : ""} translate(${-cx}, ${-cy})`;
}

export function elementTransformMatrix(el: TransformableBox, cx: number, cy: number): Matrix2D {
  const rot = el.rotation || 0;
  const flipX = !!el.flipX;
  const flipY = !!el.flipY;
  const skewX = el.skewX || 0;
  const skewY = el.skewY || 0;
  const ox = el.offsetX || 0;
  const oy = el.offsetY || 0;
  const sx = (el.scaleX ?? 1) * (flipX ? -1 : 1);
  const sy = (el.scaleY ?? 1) * (flipY ? -1 : 1);
  if (!ox && !oy && !rot && sx === 1 && sy === 1 && !skewX && !skewY) return identityMatrix();
  if (!ox && !oy && sx === 1 && sy === 1 && !skewX && !skewY) return rotationAroundDeg(rot, cx, cy);
  const linear = multiply(
    rot ? rotationDeg(rot) : identityMatrix(),
    multiply(skew(skewX, skewY), scale(sx, sy))
  );
  return multiply(translation(cx + ox, cy + oy), multiply(linear, translation(-cx, -cy)));
}

export function elementTransform3d(el: TransformableBox): string | undefined {
  const rx = el.rotateX || 0;
  const ry = el.rotateY || 0;
  if (!rx && !ry) return undefined;
  const d = el.perspective && el.perspective > 0 ? el.perspective : 800;
  return `perspective(${d}px) rotateX(${rx}deg) rotateY(${ry}deg)`;
}

export function toElementLocal(
  px: number,
  py: number,
  el: TransformableBox,
  cx: number,
  cy: number
): { x: number; y: number } {
  const inverse = invert(elementTransformMatrix(el, cx, cy));
  if (!inverse) return { x: px, y: py };
  return transformPoint(inverse, { x: px, y: py });
}

export function getRotateCursor(angleDeg: number = 0): string {
  const normAngle = Math.round(((angleDeg % 360) + 360) % 360);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">
    <defs>
      <filter id="c-sh" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="1" stdDeviation="0.8" flood-color="rgba(0,0,0,0.35)"/>
      </filter>
    </defs>
    <g filter="url(#c-sh)" transform="rotate(${normAngle} 16 16)">
      <path d="M 9.5 17 A 7.5 7.5 0 0 1 17 9.5" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round" fill="none"/>
      <path d="M 15 6.2 L 22.5 9.5 L 15 12.8 Z" fill="#ffffff" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M 6.2 15 L 9.5 22.5 L 12.8 15 Z" fill="#ffffff" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M 9.5 16 A 7.5 7.5 0 0 1 16 9.5" stroke="#111827" stroke-width="1.5" stroke-linecap="round" fill="none"/>
      <path d="M 15.5 7 L 21.5 9.5 L 15.5 12 Z" fill="#111827"/>
      <path d="M 7 15.5 L 9.5 21.5 L 12 15.5 Z" fill="#111827"/>
    </g>
  </svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, crosshair`;
}

export function getScaleCursor(orientation: "nwse" | "nesw" = "nwse"): string {
  const mirror = orientation === "nesw" ? ` transform="translate(32 0) scale(-1 1)"` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" fill="none">
    <g${mirror}>
      <path d="M 10 10 L 22 22" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/>
      <path d="M 10 10 L 22 22" stroke="#111827" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M 6 6 L 13.5 6 L 6 13.5 Z" fill="#ffffff" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M 6 6 L 13.5 6 L 6 13.5 Z" fill="#111827"/>
      <path d="M 26 26 L 18.5 26 L 26 18.5 Z" fill="#ffffff" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
      <path d="M 26 26 L 18.5 26 L 26 18.5 Z" fill="#111827"/>
    </g>
  </svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, crosshair`;
}
