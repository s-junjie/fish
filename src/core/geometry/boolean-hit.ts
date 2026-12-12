import type { BooleanElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { elementAABB } from "./element-bounds";
import { invert, transformPoint } from "./matrix";
import { computeParentWorldMatrix } from "./tree-coords";
import { findElementById, findParentById } from "./tree-query";
import { elementToRings } from "./boolean-compile";
import { elementPivot, elementTransformMatrix } from "./transforms";

export function findBooleanAncestors(elements: DesignElement[], id: string): BooleanElement[] {
  const out: BooleanElement[] = [];
  let cur = findParentById(elements, id);
  while (cur) {
    if (cur.type === "boolean") out.push(cur);
    cur = findParentById(elements, cur.id);
  }
  return out;
}

export function hasBooleanAncestor(elements: DesignElement[], id: string): boolean {
  let cur = findParentById(elements, id);
  while (cur) {
    if (cur.type === "boolean") return true;
    cur = findParentById(elements, cur.id);
  }
  return false;
}

function pointInRing(px: number, py: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInRingsEvenOdd(px: number, py: number, rings: Array<[number, number][]>): boolean {
  let count = 0;
  for (const ring of rings) {
    if (ring.length >= 3 && pointInRing(px, py, ring)) count++;
  }
  return count % 2 === 1;
}

export function pointHitsElement(
  doc: DesignDocument,
  el: DesignElement,
  worldX: number,
  worldY: number,
  eps = 2
): boolean {
  const elements = getActivePage(doc).children;
  const parentM = computeParentWorldMatrix(elements, el.id);
  const invParent = invert(parentM);
  if (!invParent) return false;
  const parentPt = transformPoint(invParent, { x: worldX, y: worldY });
  const rings = elementToRings(el);
  if (rings.length > 0) {
    return pointInRingsEvenOdd(parentPt.x, parentPt.y, rings);
  }
  const pivot = elementPivot(el);
  const worldM = elementTransformMatrix(el, pivot.x, pivot.y);
  const invLocal = invert(worldM);
  if (!invLocal) return false;
  const localPt = transformPoint(invLocal, parentPt);
  const box = elementAABB(el);
  return (
    localPt.x >= box.x - eps &&
    localPt.x <= box.x + box.width + eps &&
    localPt.y >= box.y - eps &&
    localPt.y <= box.y + box.height + eps
  );
}

export function findBooleanChildAtPoint(
  doc: DesignDocument,
  boolEl: BooleanElement,
  worldX: number,
  worldY: number,
  recursive = false
): DesignElement | null {
  const children = boolEl.children || [];
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (child.visible === false || child.locked) continue;
    if (!pointHitsElement(doc, child, worldX, worldY)) continue;
    if (recursive && child.type === "boolean") {
      return findBooleanChildAtPoint(doc, child, worldX, worldY, true) ?? child;
    }
    return child;
  }
  return null;
}

export function findActiveBooleanChildAtPoint(
  doc: DesignDocument,
  selectedIds: Set<string>,
  worldX: number,
  worldY: number,
  allowDrillIntoSelected = false
): DesignElement | null {
  const elements = getActivePage(doc).children;
  const scopes: BooleanElement[] = [];
  const seen = new Set<string>();
  for (const id of selectedIds) {
    const el = findElementById(elements, id);
    if (allowDrillIntoSelected && el?.type === "boolean" && !seen.has(el.id)) {
      seen.add(el.id);
      scopes.push(el);
    }
    for (const anc of findBooleanAncestors(elements, id)) {
      if (!seen.has(anc.id)) {
        seen.add(anc.id);
        scopes.push(anc);
      }
    }
  }
  for (const scope of scopes) {
    const hit = findBooleanChildAtPoint(doc, scope, worldX, worldY);
    if (hit) return hit;
  }
  return null;
}
