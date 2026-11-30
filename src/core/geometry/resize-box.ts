import { ResizeHandleType } from "./snap-guides";

export interface ResizeBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResolveResizeBoxInput {
  start: ResizeBox;
  localDx: number;
  localDy: number;
  handle: ResizeHandleType;
  rotation: number;
  lockW: boolean;
  lockH: boolean;
  aspectLocked: boolean;
  shiftKey: boolean;
  fromCenter: boolean;
  scaleMode: boolean;
}

const MIN_SIZE = 10;

const CORNERS: ResizeHandleType[] = ["tl", "tr", "br", "bl"];
const EAST: ResizeHandleType[] = ["mr", "tr", "br"];
const WEST: ResizeHandleType[] = ["ml", "tl", "bl"];
const SOUTH: ResizeHandleType[] = ["bm", "bl", "br"];
const NORTH: ResizeHandleType[] = ["tm", "tl", "tr"];

export function resolveResizeBox(input: ResolveResizeBoxInput): ResizeBox & { aspectActive: boolean } {
  const { start, handle, rotation, lockW, lockH, aspectLocked, shiftKey, scaleMode } = input;
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const fromCenter = input.fromCenter && !scaleMode;
  const grow = fromCenter ? 2 : 1;

  let width = start.width;
  let height = start.height;

  if (!lockW) {
    if (EAST.includes(handle)) {
      width = Math.max(MIN_SIZE, Math.round(start.width + input.localDx * grow));
    } else if (WEST.includes(handle)) {
      width = Math.max(MIN_SIZE, Math.round(start.width - input.localDx * grow));
    }
  }

  if (!lockH) {
    if (SOUTH.includes(handle)) {
      height = Math.max(MIN_SIZE, Math.round(start.height + input.localDy * grow));
    } else if (NORTH.includes(handle)) {
      height = Math.max(MIN_SIZE, Math.round(start.height - input.localDy * grow));
    }
  }

  const aspect = start.width / Math.max(1, start.height);
  const aspectActive =
    (aspectLocked || shiftKey || scaleMode) && !lockW && !lockH && CORNERS.includes(handle);
  if (aspectActive) {
    height = Math.max(MIN_SIZE, Math.round(width / aspect));
  }

  let x = start.x;
  let y = start.y;
  if (scaleMode) {
  } else if (fromCenter) {
    const localDx = (start.width - width) / 2;
    const localDy = (start.height - height) / 2;
    x = Math.round(start.x + localDx * cos - localDy * sin);
    y = Math.round(start.y + localDx * sin + localDy * cos);
  } else {
    if (!lockW && WEST.includes(handle)) {
      const deltaW = start.width - width;
      x = Math.round(start.x + deltaW * cos);
      y = Math.round(start.y + deltaW * sin);
    }
    if (!lockH && NORTH.includes(handle)) {
      const deltaH = start.height - height;
      x = Math.round(x - deltaH * sin);
      y = Math.round(y + deltaH * cos);
    }
  }

  return { x, y, width, height, aspectActive };
}
