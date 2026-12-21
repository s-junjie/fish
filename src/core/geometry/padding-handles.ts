import type { AutoLayout } from "../dsl/types";
import { resolvePadding } from "../layout/box";
import type { Rect } from "./bounds";

export type PaddingSide = 0 | 1 | 2 | 3;
export type PaddingSideName = "top" | "right" | "bottom" | "left";
export type PaddingAxis = "x" | "y";

export interface PaddingHandleGeometry {
  side: PaddingSide;
  name: PaddingSideName;
  axis: PaddingAxis;
  cx: number;
  cy: number;
  value: number;
}

const SIDE_NAMES: readonly PaddingSideName[] = ["top", "right", "bottom", "left"];
const SIDE_AXES: readonly PaddingAxis[] = ["y", "x", "y", "x"];

export function paddingHandles(
  box: Rect,
  padding: AutoLayout["padding"],
  minInset = 0
): PaddingHandleGeometry[] {
  const [pt, pr, pb, pl] = resolvePadding(padding);
  const midX = box.x + box.width / 2;
  const midY = box.y + box.height / 2;
  const inset = (value: number) => Math.max(value / 2, minInset);
  const coords: Array<{ cx: number; cy: number; value: number }> = [
    { cx: midX, cy: box.y + inset(pt), value: pt },
    { cx: box.x + box.width - inset(pr), cy: midY, value: pr },
    { cx: midX, cy: box.y + box.height - inset(pb), value: pb },
    { cx: box.x + inset(pl), cy: midY, value: pl }
  ];
  return coords.map((item, index) => ({
    side: index as PaddingSide,
    name: SIDE_NAMES[index],
    axis: SIDE_AXES[index],
    cx: item.cx,
    cy: item.cy,
    value: item.value
  }));
}

export function paddingDragDelta(side: PaddingSide, dx: number, dy: number): number {
  if (side === 0) return dy;
  if (side === 1) return -dx;
  if (side === 2) return -dy;
  return dx;
}

export function paddingPair(side: PaddingSide): [PaddingSide, PaddingSide] {
  return side === 0 || side === 2 ? [0, 2] : [1, 3];
}

export function addPaddingDelta(
  padding: AutoLayout["padding"],
  side: PaddingSide,
  delta: number,
  symmetric = false
): [number, number, number, number] {
  const base = resolvePadding(padding);
  const next: [number, number, number, number] = [base[0], base[1], base[2], base[3]];
  const value = Math.max(0, Math.round((base[side] + delta) * 100) / 100);
  next[side] = value;
  if (symmetric) {
    const partner = paddingPair(side).find((item) => item !== side)!;
    next[partner] = value;
  }
  return next;
}
