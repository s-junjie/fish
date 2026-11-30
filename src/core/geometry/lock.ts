import type { ContainerElement, DesignElement } from "../dsl/types";
import { flattenElements, isContainer } from "./tree-ops";


export function isLocked(el: DesignElement | null | undefined): boolean {
  return el?.locked === true;
}

function withoutLock<T extends DesignElement>(el: T): T {
  if (el.locked === undefined) return el;
  const copy: Record<string, unknown> = { ...el };
  delete copy.locked;
  return copy as unknown as T;
}

export function withLockDeep<T extends DesignElement>(el: T, locked: boolean): T {
  const next = (locked ? { ...el, locked: true } : withoutLock(el)) as T;
  if (!isContainer(next)) return next;
  const children = (next as ContainerElement).children;
  if (!children || children.length === 0) return next;
  return { ...next, children: children.map((child) => withLockDeep(child, locked)) } as T;
}

export function setElementLocked(
  elements: DesignElement[],
  id: string,
  locked: boolean
): DesignElement[] {
  const walk = (list: DesignElement[]): DesignElement[] => {
    let changed = false;
    const out = list.map((el) => {
      if (el.id === id) {
        const next = withLockDeep(el, locked);
        if (next !== el) changed = true;
        return next;
      }
      if (!isContainer(el)) return el;
      const children = (el as ContainerElement).children;
      if (!children || children.length === 0) return el;
      const nextChildren = walk(children);
      if (nextChildren === children) return el;
      changed = true;
      return { ...el, children: nextChildren } as DesignElement;
    });
    return changed ? out : list;
  };
  return walk(elements);
}

export function setElementsLocked(
  elements: DesignElement[],
  ids: Set<string>,
  locked: boolean
): DesignElement[] {
  let next = elements;
  for (const id of ids) next = setElementLocked(next, id, locked);
  return next;
}

export function editableIds(elements: DesignElement[], ids: Set<string>): Set<string> {
  const out = new Set(ids);
  if (ids.size === 0) return out;
  for (const el of flattenElements(elements)) {
    if (ids.has(el.id) && isLocked(el)) out.delete(el.id);
  }
  return out;
}
