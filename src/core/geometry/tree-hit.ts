import { ContainerElement, DesignElement } from "../dsl/types";
import { clipsContent } from "../dsl/overflow";
import { elementAABB, elementRotatedAABB, paintedSubtreeBounds } from "./element-bounds";
import { Rect, transformBoundsToAABB } from "./bounds";
import { identityMatrix, invert, multiply, transformPoint, translation, type Matrix2D } from "./matrix";
import { elementPivot, elementTransformMatrix } from "./transforms";
import { makeInverseProjector, tiltParamsOf, tiltProjectedAABB } from "./projection";
import { collectDescendantIds, findElementById, findParentById, isContainer } from "./tree-query";
import { insertElementIntoContainer, removeElementFromTree } from "./tree-edit";
import { reconcileSizingAfterReparent, reparentRefusal, type ReparentRefusal } from "./tree-reparent";
import { computeParentOrigin } from "./tree-coords";
import { childScrollOffset } from "./scroll-bounds";

export function elementWorldAABB(
  el: DesignElement,
  parentOriginX: number,
  parentOriginY: number
): Rect {
  const local = elementAABB(el);
  return {
    x: local.x + parentOriginX,
    y: local.y + parentOriginY,
    width: local.width,
    height: local.height
  };
}

function reaches(worldM: Matrix2D, el: DesignElement, x: number, y: number): boolean {
  if (tiltParamsOf(el) && !tiltProjectedAABB(el)) return true;
  const box = transformBoundsToAABB(paintedSubtreeBounds(el), worldM);
  if (!box) return true;
  const eps = 0.5;
  return (
    x >= box.x - eps &&
    x <= box.x + box.width + eps &&
    y >= box.y - eps &&
    y <= box.y + box.height + eps
  );
}

function pointInBox(p: { x: number; y: number }, el: DesignElement, eps = 0): boolean {
  const b = elementAABB(el);
  return p.x >= b.x - eps && p.x <= b.x + b.width + eps && p.y >= b.y - eps && p.y <= b.y + b.height + eps;
}

export function unprojectLocalPoint(
  el: DesignElement,
  worldM: Matrix2D,
  x: number,
  y: number
): { x: number; y: number } | null {
  const local = invert(worldM);
  if (!local) return null;
  const p = transformPoint(local, { x, y });
  const tilt = tiltParamsOf(el);
  if (!tilt) return p;
  const inv = makeInverseProjector(el.x, el.y, Math.max(1, el.width), Math.max(1, el.height), tilt);
  const [ux, uy] = inv(p.x, p.y);
  if (!Number.isFinite(ux) || !Number.isFinite(uy)) return null;
  return { x: ux, y: uy };
}

function searchScrolledChildren<T>(
  el: ContainerElement,
  worldM: Matrix2D,
  px: number,
  py: number,
  localP: { x: number; y: number } | null,
  tilted: boolean,
  eps: number,
  visit: (child: DesignElement, childParentM: Matrix2D, cx: number, cy: number) => T | null
): T | null {
  if (el.type !== "boolean" && clipsContent(el) && (!localP || !pointInBox(localP, el, eps))) return null;
  const sx = el.type === "boolean" ? 0 : el.scrollX || 0;
  const sy = el.type === "boolean" ? 0 : el.scrollY || 0;
  const children = el.children || [];
  for (let j = children.length - 1; j >= 0; j--) {
    const child = children[j];
    const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
    const hit = tilted
      ? localP
        ? visit(child, identityMatrix(), localP.x - (el.x + offsetX), localP.y - (el.y + offsetY))
        : null
      : visit(child, multiply(worldM, translation(el.x + offsetX, el.y + offsetY)), px, py);
    if (hit) return hit;
  }
  return null;
}

export function findFrameAtPoint(
  elements: DesignElement[],
  x: number,
  y: number,
  excludeIds?: string | string[]
): ContainerElement | null {
  const excluded = new Set<string>();
  const roots = excludeIds === undefined ? [] : Array.isArray(excludeIds) ? excludeIds : [excludeIds];
  for (const id of roots) {
    if (!id) continue;
    excluded.add(id);
    const target = findElementById(elements, id);
    if (target) {
      for (const descendantId of collectDescendantIds(target)) {
        excluded.add(descendantId);
      }
    }
  }

  function search(list: DesignElement[], parentM: Matrix2D, px: number, py: number): ContainerElement | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i];
      if (excluded.has(el.id)) continue;
      if (el.visible === false || el.locked) continue;
      if (isContainer(el) && el.type !== "boolean") {
        const pivot = elementPivot(el);
        const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
        if (!reaches(worldM, el, px, py)) continue;
        const tilted = Boolean(tiltParamsOf(el));
        const p = unprojectLocalPoint(el, worldM, px, py);
        const childMatch = searchScrolledChildren(el, worldM, px, py, p, tilted, 0, (child, cm, cx, cy) =>
          search([child], cm, cx, cy)
        );
        if (childMatch) return childMatch;
        if (p && pointInBox(p, el, 0)) return el;
      }
    }
    return null;
  }

  return search(elements, identityMatrix(), x, y);
}

export function findParentFrameForBox(
  elements: DesignElement[],
  box: Rect
): ContainerElement | null {
  let best: ContainerElement | null = null;
  let bestArea = Infinity;

  const walk = (list: DesignElement[], parentM: Matrix2D) => {
    for (const el of list) {
      if (isContainer(el) && el.type !== "boolean" && el.visible !== false && !el.locked) {
        const pivot = elementPivot(el);
        const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
        const own = transformBoundsToAABB(elementAABB(el), worldM);
        if (!own) continue;
        const contains =
          own.x <= box.x &&
          own.y <= box.y &&
          own.x + own.width >= box.x + box.width &&
          own.y + own.height >= box.y + box.height;
        if (contains) {
          const area = el.width * el.height;
          if (area < bestArea) {
            best = el;
            bestArea = area;
          }
          const sx = el.scrollX || 0;
          const sy = el.scrollY || 0;
          for (const child of el.children || []) {
            const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
            walk([child], multiply(worldM, translation(el.x + offsetX, el.y + offsetY)));
          }
        }
      }
    }
  };
  walk(elements, identityMatrix());
  return best;
}

export function reparentOnCanvasDrop(
  elements: DesignElement[],
  draggedId: string
): {
  elements: DesignElement[];
  reparented: boolean;
  refused: ReparentRefusal | null;
  affectedFrameIds: string[];
} {
  const dragged = findElementById(elements, draggedId);
  if (!dragged) return { elements, reparented: false, refused: null, affectedFrameIds: [] };

  const currentParent = findParentById(elements, draggedId);
  const draggedOrigin = computeParentOrigin(elements, draggedId);
  const draggedBox = elementRotatedAABB({
    ...dragged,
    x: dragged.x + draggedOrigin.x,
    y: dragged.y + draggedOrigin.y
  });
  const cx = draggedBox.x + draggedBox.width / 2;
  const cy = draggedBox.y + draggedBox.height / 2;
  const targetFrame = findFrameAtPoint(elements, cx, cy, draggedId);

  const affectedFrameIds: string[] = [];

  const refusal = targetFrame ? reparentRefusal(elements, draggedId, targetFrame.id) : null;
  if (refusal) {
    return { elements, reparented: false, refused: refusal, affectedFrameIds: [] };
  }

  if (targetFrame && targetFrame.id !== currentParent?.id) {
    const targetOrigin = computeParentOrigin(elements, targetFrame.id);
    const targetAbsX = targetOrigin.x + targetFrame.x;
    const targetAbsY = targetOrigin.y + targetFrame.y;

    const absDragX = dragged.x + draggedOrigin.x;
    const absDragY = dragged.y + draggedOrigin.y;

    const sx = targetFrame.type === "boolean" ? 0 : targetFrame.scrollX || 0;
    const sy = targetFrame.type === "boolean" ? 0 : targetFrame.scrollY || 0;
    const { offsetX, offsetY } = childScrollOffset(
      { ...dragged, x: absDragX - targetAbsX + sx, y: absDragY - targetAbsY + sy },
      targetFrame,
      sx,
      sy
    );
    const newLocalX = absDragX - targetAbsX - offsetX;
    const newLocalY = absDragY - targetAbsY - offsetY;

    const adjustedDragged: DesignElement = { ...dragged, x: newLocalX, y: newLocalY };
    const [withoutEl] = removeElementFromTree(elements, draggedId);
    const nextElements = reconcileSizingAfterReparent(
      insertElementIntoContainer(withoutEl, adjustedDragged, targetFrame.id),
      draggedId,
      currentParent
    );

    affectedFrameIds.push(targetFrame.id);
    if (currentParent) affectedFrameIds.push(currentParent.id);
    return { elements: nextElements, reparented: true, refused: null, affectedFrameIds };
  }

  if (!targetFrame && currentParent && currentParent.type !== "boolean") {
    const [withoutEl, extractedEl] = removeElementFromTree(elements, draggedId);
    if (!extractedEl) return { elements, reparented: false, refused: null, affectedFrameIds: [] };

    const absEl: DesignElement = {
      ...extractedEl,
      x: extractedEl.x + draggedOrigin.x,
      y: extractedEl.y + draggedOrigin.y
    };
    const nextElements = reconcileSizingAfterReparent([...withoutEl, absEl], draggedId, currentParent);
    affectedFrameIds.push(currentParent.id);
    return { elements: nextElements, reparented: true, refused: null, affectedFrameIds };
  }

  return { elements, reparented: false, refused: null, affectedFrameIds: [] };
}

export function findElementAtPoint(
  elements: DesignElement[],
  x: number,
  y: number,
  opts: { excludeId?: string; excludeIds?: ReadonlySet<string>; includeLocked?: boolean } = {}
): DesignElement | null {
  const { excludeId, excludeIds, includeLocked = false } = opts;
  function searchOne(el: DesignElement, parentM: Matrix2D, px: number, py: number): DesignElement | null {
    if (el.id === excludeId || excludeIds?.has(el.id)) return null;
    if (el.visible === false || (el.locked && !includeLocked)) return null;
    const pivot = elementPivot(el);
    const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
    if (!reaches(worldM, el, px, py)) return null;
    const tilted = Boolean(tiltParamsOf(el));
    const p = unprojectLocalPoint(el, worldM, px, py);
    const eps = 0.5;
    if (isContainer(el) && el.children && el.children.length > 0) {
      const childMatch = searchScrolledChildren(el, worldM, px, py, p, tilted, eps, searchOne);
      if (childMatch) return childMatch;
    }
    return p && pointInBox(p, el, eps) ? el : null;
  }
  function search(list: DesignElement[], parentM: Matrix2D, px: number, py: number): DesignElement | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const match = searchOne(list[i], parentM, px, py);
      if (match) return match;
    }
    return null;
  }
  return search(elements, identityMatrix(), x, y);
}

function hasNonTranslationTransform(el: DesignElement): boolean {
  return Boolean(
    el.rotation ||
      el.flipX ||
      el.flipY ||
      el.skewX ||
      el.skewY ||
      el.offsetX ||
      el.offsetY ||
      (el.scaleX !== undefined && el.scaleX !== 1) ||
      (el.scaleY !== undefined && el.scaleY !== 1)
  );
}

function releaseChildToParent(el: ContainerElement, child: DesignElement): DesignElement {
  if (!hasNonTranslationTransform(el)) {
    return { ...child, x: child.x + el.x, y: child.y + el.y };
  }
  const parentPivot = elementPivot(el);
  const parentWorldM = multiply(
    elementTransformMatrix(el, parentPivot.x, parentPivot.y),
    translation(el.x, el.y)
  );
  const cp = elementPivot(child);
  const cpRelX = cp.x - child.x;
  const cpRelY = cp.y - child.y;
  const childLocalM = elementTransformMatrix(child, cp.x, cp.y);
  const combined = multiply(parentWorldM, childLocalM);
  const nextCenter = transformPoint(parentWorldM, cp);
  let col1x = combined.a;
  let col1y = combined.b;
  const det = col1x * combined.d - col1y * combined.c;
  const flipX = det < 0;
  if (flipX) {
    col1x = -col1x;
    col1y = -col1y;
  }
  const rawRot = (Math.atan2(col1y, col1x) * 180) / Math.PI;
  const rotation = Math.abs(rawRot) < 1e-6 ? 0 : Math.round(rawRot * 1e4) / 1e4;
  const released: Record<string, unknown> = {
    ...child,
    x: nextCenter.x - cpRelX,
    y: nextCenter.y - cpRelY
  };
  if (rotation) released.rotation = rotation;
  else delete released.rotation;
  if (flipX) released.flipX = true;
  else delete released.flipX;
  delete released.flipY;
  return released as unknown as DesignElement;
}

export function dissolveFrame(
  elements: DesignElement[],
  frameId: string
): { elements: DesignElement[]; releasedIds: string[] } {
  let releasedIds: string[] = [];

  const walk = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    for (const el of list) {
      if (el.id === frameId && isContainer(el)) {
        const children = el.children || [];
        releasedIds = children.map((c) => c.id);
        out.push(...children.map((child) => releaseChildToParent(el, child)));
      } else if (isContainer(el) && el.children) {
        out.push({ ...el, children: walk(el.children) });
      } else {
        out.push(el);
      }
    }
    return out;
  };

  return { elements: walk(elements), releasedIds };
}
