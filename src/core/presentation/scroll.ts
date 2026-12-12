import type { DesignDocument, DesignElement } from "../dsl/types";
import {
  canContainerScroll,
  clampScrollOffset,
  hasScrollableOverflow,
  scrollableAncestors
} from "../geometry/scroll-bounds";
import { findElementAtPoint } from "../geometry/tree-hit";

export type PresentWheelPlan =
  | { kind: "container"; id: string; x: number; y: number }
  | { kind: "slide"; y: number }
  | { kind: "none" };

export interface PresentWheelRequest {
  elements: DesignElement[];
  doc?: DesignDocument;
  point: { x: number; y: number };
  delta: { x: number; y: number };
  offsets: Readonly<Record<string, { x: number; y: number }>>;
  slideY: number;
  maxSlideY: number;
}

export function planPresentWheel(request: PresentWheelRequest): PresentWheelPlan {
  const { elements, doc, point, delta, offsets } = request;
  const hit = findElementAtPoint(elements, point.x, point.y, { includeLocked: true });
  if (!hit || hit.type === "html") return { kind: "none" };

  const candidates = scrollableAncestors(elements, hit, doc);
  for (const candidate of candidates) {
    const current = offsets[candidate.id] ?? { x: candidate.scrollX ?? 0, y: candidate.scrollY ?? 0 };
    const withScroll = { ...candidate, scrollX: current.x, scrollY: current.y };
    if (!canContainerScroll(withScroll, delta.x, delta.y, doc)) continue;
    const next = clampScrollOffset(
      withScroll as never,
      current.x + delta.x,
      current.y + delta.y,
      undefined,
      doc
    );
    if (next.scrollX !== current.x || next.scrollY !== current.y) {
      return { kind: "container", id: candidate.id, x: next.scrollX, y: next.scrollY };
    }
  }

  if (candidates.some((candidate) => hasScrollableOverflow(candidate, doc))) return { kind: "none" };

  if (request.maxSlideY > 0) {
    const y = Math.min(request.maxSlideY, Math.max(0, request.slideY + delta.y));
    if (y !== request.slideY) return { kind: "slide", y };
  }
  return { kind: "none" };
}

export type ScrollToPlan =
  | { kind: "container"; id: string; x: number; y: number }
  | { kind: "slide"; y: number }
  | { kind: "noop" };

export interface ScrollToRequest {
  elements: DesignElement[];
  doc?: DesignDocument;
  targetId: string;
  offset?: { x?: number; y?: number };
  slideBounds: { x: number; y: number; width: number; height: number };
  zoom: number;
  maxSlideY: number;
}

function findElementChain(
  list: readonly DesignElement[],
  targetId: string,
  acc: DesignElement[] = []
): DesignElement[] | null {
  for (const el of list) {
    const next = [...acc, el];
    if (el.id === targetId) return next;
    if ("children" in el && Array.isArray(el.children)) {
      const found = findElementChain(el.children, targetId, next);
      if (found) return found;
    }
  }
  return null;
}

export function planScrollTo(request: ScrollToRequest): ScrollToPlan | null {
  const chain = findElementChain(request.elements, request.targetId);
  if (!chain) return null;

  for (let i = chain.length - 2; i >= 0; i--) {
    const ancestor = chain[i];
    if (ancestor.type === "boolean") continue;
    if (!("children" in ancestor) && ancestor.type !== "instance") continue;
    if (!hasScrollableOverflow(ancestor, request.doc)) continue;
    let relX = 0;
    let relY = 0;
    for (let j = i + 1; j < chain.length; j++) {
      relX += chain[j].x;
      relY += chain[j].y;
    }
    const desiredX = relX + (request.offset?.x ?? 0);
    const desiredY = relY + (request.offset?.y ?? 0);
    const clamped = clampScrollOffset(ancestor as never, desiredX, desiredY, undefined, request.doc);
    return { kind: "container", id: ancestor.id, x: clamped.scrollX, y: clamped.scrollY };
  }

  if (request.maxSlideY > 0) {
    let worldY = 0;
    for (const node of chain) worldY += node.y;
    const relSlideY = worldY - request.slideBounds.y;
    const desiredY = (relSlideY + (request.offset?.y ?? 0)) * request.zoom;
    const y = Math.min(request.maxSlideY, Math.max(0, desiredY));
    return { kind: "slide", y };
  }

  return { kind: "noop" };
}
