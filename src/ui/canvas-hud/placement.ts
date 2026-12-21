import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { elementAABB } from "../../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { worldMatrixOf } from "../../core/interactions/component-swap";

export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const CTX_CARD_WIDTH = 232;
export const CTX_CARD_EST_HEIGHT = 230;
const EDGE_GAP = 16;
const TOP_SAFE = 64;
const BOTTOM_SAFE = 72;

export function selectionScreenBox(
  doc: DesignDocument,
  primary: DesignElement | null,
  multiBounds: { minX: number; minY: number; width: number; height: number } | null,
  zoom: number,
  pan: { x: number; y: number }
): ScreenBox | null {
  if (!multiBounds && !primary) return null;
  const world = multiBounds
    ? { x: multiBounds.minX, y: multiBounds.minY, width: multiBounds.width, height: multiBounds.height }
    : transformBoundsToAABB(elementAABB(primary!), worldMatrixOf(doc, primary!))!;
  return {
    left: world.x * zoom + pan.x,
    top: world.y * zoom + pan.y,
    width: world.width * zoom,
    height: world.height * zoom
  };
}

export function placeContextualCard(
  selection: ScreenBox,
  viewport: { width: number; height: number },
  insets: { left: number; right: number }
): { x: number; y: number } {
  const rightLimit = viewport.width - insets.right - EDGE_GAP;
  const leftLimit = insets.left + EDGE_GAP;
  const maxTop = Math.max(TOP_SAFE, viewport.height - BOTTOM_SAFE - CTX_CARD_EST_HEIGHT);
  const clampY = (top: number) => Math.max(TOP_SAFE, Math.min(maxTop, top));
  const besideX = Math.max(leftLimit, Math.min(rightLimit - CTX_CARD_WIDTH, selection.left));

  const rightX = selection.left + selection.width + EDGE_GAP;
  if (rightX + CTX_CARD_WIDTH <= rightLimit) {
    return { x: Math.round(rightX), y: Math.round(clampY(selection.top)) };
  }
  const leftX = selection.left - CTX_CARD_WIDTH - EDGE_GAP;
  if (leftX >= leftLimit) {
    return { x: Math.round(leftX), y: Math.round(clampY(selection.top)) };
  }
  const belowY = selection.top + selection.height + EDGE_GAP;
  if (belowY + CTX_CARD_EST_HEIGHT <= viewport.height - BOTTOM_SAFE) {
    return { x: Math.round(besideX), y: Math.round(belowY) };
  }
  const aboveY = selection.top - EDGE_GAP - CTX_CARD_EST_HEIGHT;
  if (aboveY >= TOP_SAFE) {
    return { x: Math.round(besideX), y: Math.round(aboveY) };
  }
  return {
    x: Math.round(Math.max(EDGE_GAP, rightLimit - CTX_CARD_WIDTH)),
    y: Math.round(clampY(selection.top))
  };
}
