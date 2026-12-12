import { ContainerElement, DesignElement, InstanceElement } from "../dsl/types";
import { elementPivot, elementTransformMatrix } from "./transforms";
import { identityMatrix, multiply, translation, type Matrix2D } from "./matrix";
import { collectDescendantIds, isContainer } from "./tree-query";
import { childScrollOffset } from "./scroll-bounds";

export function getTopLevelAncestorFrame(elements: DesignElement[], targetId: string): ContainerElement | null {
  for (const root of elements) {
    if (isContainer(root)) {
      if (root.id === targetId) return root;
      if (collectDescendantIds(root).includes(targetId)) return root;
    }
  }
  return null;
}

const parentOriginCache = new WeakMap<DesignElement[], Map<string, { x: number; y: number }>>();

function parentOriginMap(elements: DesignElement[]): Map<string, { x: number; y: number }> {
  const cached = parentOriginCache.get(elements);
  if (cached) return cached;

  const map = new Map<string, { x: number; y: number }>();
  const visit = (el: DesignElement, originX: number, originY: number) => {
    if (!map.has(el.id)) map.set(el.id, { x: originX, y: originY });
    if (!isContainer(el)) return;
    const sx = el.type === "boolean" ? 0 : el.scrollX || 0;
    const sy = el.type === "boolean" ? 0 : el.scrollY || 0;
    for (const child of el.children || []) {
      const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
      visit(child, originX + el.x + offsetX, originY + el.y + offsetY);
    }
  };
  for (const el of elements) visit(el, 0, 0);
  parentOriginCache.set(elements, map);
  return map;
}

const parentMatrixCache = new WeakMap<DesignElement[], Map<string, Matrix2D>>();

function parentMatrixMap(elements: DesignElement[]): Map<string, Matrix2D> {
  const cached = parentMatrixCache.get(elements);
  if (cached) return cached;

  const map = new Map<string, Matrix2D>();
  const visit = (el: DesignElement, parentM: Matrix2D) => {
    if (!map.has(el.id)) map.set(el.id, parentM);
    if (!isContainer(el)) return;
    const pivot = elementPivot(el);
    const own = elementTransformMatrix(el, pivot.x, pivot.y);
    const sx = el.type === "boolean" ? 0 : el.scrollX || 0;
    const sy = el.type === "boolean" ? 0 : el.scrollY || 0;
    const containerM = multiply(parentM, own);
    for (const child of el.children || []) {
      const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
      visit(child, multiply(containerM, translation(el.x + offsetX, el.y + offsetY)));
    }
  };
  const rootM = identityMatrix();
  for (const el of elements) visit(el, rootM);
  parentMatrixCache.set(elements, map);
  return map;
}

export function computeParentOrigin(
  elements: DesignElement[],
  targetId: string
): { x: number; y: number } {
  const direct = parentOriginMap(elements).get(targetId);
  if (direct) return direct;
  let best: { originX: number; originY: number; inst: InstanceElement } | null = null;
  function visitOwner(el: DesignElement, originX: number, originY: number): void {
    if (el.type === "instance" && targetId.startsWith(`${el.id}_`)) {
      if (!best || el.id.length > best.inst.id.length) {
        best = { originX, originY, inst: el as InstanceElement };
      }
    }
    if (!isContainer(el)) return;
    const sx = el.type === "boolean" ? 0 : el.scrollX || 0;
    const sy = el.type === "boolean" ? 0 : el.scrollY || 0;
    for (const child of el.children || []) {
      const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
      visitOwner(child, originX + el.x + offsetX, originY + el.y + offsetY);
    }
  }
  for (const el of elements) visitOwner(el, 0, 0);
  const instOwner = best as { originX: number; originY: number; inst: InstanceElement } | null;
  if (instOwner) {
    const sx = instOwner.inst.scrollX || 0;
    const sy = instOwner.inst.scrollY || 0;
    return {
      x: instOwner.originX + instOwner.inst.x - sx,
      y: instOwner.originY + instOwner.inst.y - sy
    };
  }

  return { x: 0, y: 0 };
}

export function computeParentWorldMatrix(elements: DesignElement[], targetId: string): Matrix2D {
  return parentMatrixMap(elements).get(targetId) ?? identityMatrix();
}
