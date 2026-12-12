import { ComponentSetElement, ContainerElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";

export function isContainer(el: DesignElement): el is ContainerElement {
  return (
    el.type === "frame" ||
    el.type === "component" ||
    el.type === "componentSet" ||
    el.type === "boolean"
  );
}

export function isSectionElement(el: DesignElement): boolean {
  return el.type === "frame" && el.section === true;
}

export function findComponentSetNode(
  elements: DesignElement[],
  id: string | undefined | null
): ComponentSetElement | null {
  if (!id) return null;
  const found = findElementById(elements, id);
  return found && found.type === "componentSet" ? (found as ComponentSetElement) : null;
}

export function childrenOf(el: DesignElement): DesignElement[] {
  return isContainer(el) ? el.children || [] : [];
}

interface TreeIndex {
  byId: Map<string, DesignElement>;
  parentById: Map<string, ContainerElement>;
}

const indexCache = new WeakMap<DesignElement[], TreeIndex>();
const asked = new WeakSet<DesignElement[]>();

function indexOf(elements: DesignElement[]): TreeIndex | null {
  const cached = indexCache.get(elements);
  if (cached) return cached;
  if (!asked.has(elements)) {
    asked.add(elements);
    return null;
  }
  const byId = new Map<string, DesignElement>();
  const parentById = new Map<string, ContainerElement>();
  const walk = (list: DesignElement[], parent: ContainerElement | null) => {
    for (const el of list) {
      if (!byId.has(el.id)) byId.set(el.id, el);
      if (parent && !parentById.has(el.id)) parentById.set(el.id, parent);
      if (isContainer(el)) walk(el.children || [], el);
    }
  };
  walk(elements, null);
  const index = { byId, parentById };
  indexCache.set(elements, index);
  return index;
}

function scanById(elements: DesignElement[], id: string): DesignElement | null {
  for (const el of elements) {
    if (el.id === id) return el;
    const found = scanById(childrenOf(el), id);
    if (found) return found;
  }
  return null;
}

function scanParentById(elements: DesignElement[], id: string): ContainerElement | null {
  for (const el of elements) {
    if (!isContainer(el)) continue;
    if ((el.children || []).some((child) => child.id === id)) return el;
    const found = scanParentById(el.children || [], id);
    if (found) return found;
  }
  return null;
}

export function findElementById(elements: DesignElement[], id: string): DesignElement | null {
  const index = indexOf(elements);
  return index ? (index.byId.get(id) ?? null) : scanById(elements, id);
}

export function findParentById(elements: DesignElement[], id: string): ContainerElement | null {
  const index = indexOf(elements);
  return index ? (index.parentById.get(id) ?? null) : scanParentById(elements, id);
}

export function collectDescendantIds(element: DesignElement): string[] {
  const ids: string[] = [];
  const walk = (children: DesignElement[]) => {
    for (const child of children) {
      ids.push(child.id);
      walk(childrenOf(child));
    }
  };
  walk(childrenOf(element));
  return ids;
}

function siblingScope(
  elements: DesignElement[],
  selectedIds: Set<string>
): ContainerElement | null {
  let scope: ContainerElement | null = null;
  for (const id of selectedIds) {
    const parent = findParentById(elements, id);
    if (!parent) return null;
    if (scope && scope.id !== parent.id) return null;
    scope = parent;
  }
  return scope;
}

export function selectableSiblingIds(elements: DesignElement[], selectedIds: Set<string>): string[] {
  const scope = siblingScope(elements, selectedIds);
  if (scope?.visible === false) return [];
  const level = scope ? scope.children ?? [] : elements;
  return level.filter((el) => el.visible !== false && !el.locked).map((el) => el.id);
}

export function countElements(doc: DesignDocument): number {
  const walk = (els: DesignElement[] | undefined): number =>
    (els ?? []).reduce(
      (sum, el) => sum + 1 + walk((el as { children?: DesignElement[] }).children),
      0
    );
  return walk(getActivePage(doc).children);
}
