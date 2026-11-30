import { ContainerElement, ComponentElement, DesignDocument, DesignElement } from "../../../core/dsl/types";
import { findElementById, findParentById, isContainer } from "../../../core/geometry/tree-ops";
import { owningInstanceId } from "../../../core/interactions/component-swap";

export function collectFrameAncestry(elements: DesignElement[], id: string): ContainerElement[] {
  const out: ContainerElement[] = [];
  let cur = findParentById(elements, id);
  while (cur) {
    out.unshift(cur);
    cur = findParentById(elements, cur.id);
  }
  return out;
}

export function activeScopeFrameIds(
  elements: DesignElement[],
  selectedIds: Set<string>
): Set<string> {
  const ids = new Set<string>();
  for (const sid of selectedIds) {
    const sp = findParentById(elements, sid);
    if (sp && isContainer(sp)) ids.add(sp.id);
  }
  return ids;
}

export function findLockedFrame(
  ancestry: ContainerElement[],
  selectedIds: Set<string>
): ContainerElement | null {
  let locked: ContainerElement | null = null;
  for (const f of ancestry) {
    if (selectedIds.has(f.id)) locked = f;
  }
  return locked;
}

export function enclosingMasterComponent(
  elements: DesignElement[],
  el: DesignElement
): ComponentElement | null {
  let cur = findParentById(elements, el.id);
  while (cur) {
    if (cur.type === "component") return cur;
    cur = findParentById(elements, cur.id);
  }
  return null;
}

export function hasSelectedDescendant(
  elements: DesignElement[],
  selectedIds: Set<string>,
  containerId: string
): boolean {
  for (const sid of selectedIds) {
    if (sid === containerId) continue;
    let cur = findParentById(elements, sid);
    while (cur) {
      if (cur.id === containerId) return true;
      cur = findParentById(elements, cur.id);
    }
  }
  return false;
}

export function resolveSingleClickTarget(
  doc: DesignDocument,
  elements: DesignElement[],
  el: DesignElement,
  selectedIds: Set<string>
): string {
  const ownerId = owningInstanceId(doc, el);
  const instanceEl = ownerId ? findElementById(elements, ownerId) : null;
  if (instanceEl && ownerId && !selectedIds.has(ownerId)) {
    el = instanceEl;
  }

  const masterComponent = enclosingMasterComponent(elements, el);
  if (masterComponent && !hasSelectedDescendant(elements, selectedIds, masterComponent.id)) {
    return masterComponent.id;
  }

  const scopeFrameIds = activeScopeFrameIds(elements, selectedIds);
  const elParentFrame = findParentById(elements, el.id);
  const elParentIsFrame = elParentFrame && isContainer(elParentFrame);
  if ((elParentIsFrame && scopeFrameIds.has(elParentFrame.id)) || scopeFrameIds.has(el.id)) {
    return el.id;
  }

  let target = el;
  if (!isContainer(el)) {
    const parent = findParentById(elements, el.id);
    if (parent && isContainer(parent)) target = parent;
  }

  const isFrameEl = isContainer(target);
  const frameAncestry = collectFrameAncestry(elements, target.id);
  const targetDepth = isFrameEl ? frameAncestry.length + 1 : 0;

  if (isFrameEl && targetDepth === 1) return target.id;

  let lockedFrame = findLockedFrame(frameAncestry, selectedIds);
  if (isFrameEl && targetDepth >= 2 && selectedIds.has(target.id)) lockedFrame = target as ContainerElement;
  if (lockedFrame) return lockedFrame.id;

  if (!isFrameEl) return target.id;

  if (targetDepth === 2) return target.id;

  const parent = findParentById(elements, target.id);
  if (parent && isContainer(parent)) return parent.id;

  return target.id;
}
