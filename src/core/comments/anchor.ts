import { CommentTarget } from "./types";
import type { DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { findElementById } from "../geometry/tree-ops";
import { elementWorldAABB } from "../geometry/tree-hit";
import { resolvedRoute, worldOriginOf } from "../interactions/component-swap";

export interface ElementBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ActivePageElementBounds extends ElementBounds {
  name: string;
  type: DesignElement["type"];
}

export function resolveElementWorldBox(doc: DesignDocument, el: DesignElement): ElementBounds {
  const origin = worldOriginOf(doc, el);
  return elementWorldAABB(el, origin.x, origin.y);
}

export function resolveActivePageElementBounds(
  doc: DesignDocument,
  elementId: string
): ActivePageElementBounds | undefined {
  const page = getActivePage(doc);
  const stored = findElementById(page.children, elementId);
  const route = stored ? null : resolvedRoute(doc, elementId);
  const el =
    stored ??
    (route && route.length > 0 && findElementById(page.children, route[0].id)
      ? route[route.length - 1]
      : null);
  if (!el) return undefined;
  const box = resolveElementWorldBox(doc, el);
  return { ...box, name: el.name ?? el.type, type: el.type };
}

export function computeRelativeOffset(
  canvasPoint: { x: number; y: number },
  elementBounds: ElementBounds
): { u: number; v: number } {
  const w = elementBounds.width > 0 ? elementBounds.width : 1;
  const h = elementBounds.height > 0 ? elementBounds.height : 1;
  const u = Math.max(0, Math.min(1, (canvasPoint.x - elementBounds.x) / w));
  const v = Math.max(0, Math.min(1, (canvasPoint.y - elementBounds.y) / h));
  return { u, v };
}

export interface ResolvedCommentPoint {
  x: number;
  y: number;
  isOrphan: boolean;
}

export function resolveCommentCanvasPoint(
  target: CommentTarget,
  findElement: (elementId: string) => ElementBounds | undefined
): ResolvedCommentPoint {
  if (target.elementId) {
    const el = findElement(target.elementId);
    if (el) {
      if (target.relativeOffset) {
        return {
          x: el.x + target.relativeOffset.u * el.width,
          y: el.y + target.relativeOffset.v * el.height,
          isOrphan: false
        };
      }
      return { x: el.x, y: el.y, isOrphan: false };
    }
    return { x: target.canvasPoint.x, y: target.canvasPoint.y, isOrphan: true };
  }
  return { x: target.canvasPoint.x, y: target.canvasPoint.y, isOrphan: false };
}

export function canvasToViewportPoint(
  point: { x: number; y: number },
  viewport: { panX: number; panY: number; zoom: number }
): { x: number; y: number } {
  return {
    x: point.x * viewport.zoom + viewport.panX,
    y: point.y * viewport.zoom + viewport.panY
  };
}
