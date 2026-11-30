import { ComponentElement, ContainerElement, DesignElement, ElementSizing, InstanceElement } from "../dsl/types";
import { applySizingDefaults } from "../dsl/sizing-defaults";
import { layoutOf, type FlatAutoLayout } from "../dsl/layout-flat";
import {
  collectDescendantIds,
  findComponentSetNode,
  findElementById,
  findParentById,
  isContainer
} from "./tree-query";
import { computeParentOrigin } from "./tree-coords";
import { mapElements } from "./tree-edit";

export function ownMasterId(el: DesignElement | null | undefined): string | null {
  if (!el || el.type !== "instance") return null;
  return (el as InstanceElement).componentId || null;
}

export function insideComponent(elements: DesignElement[], id: string): boolean {
  let cur = findElementById(elements, id);
  while (cur) {
    if (cur.type === "component" || cur.type === "componentSet") return true;
    cur = findParentById(elements, cur.id);
  }
  return false;
}

export function nestsComponentInComponent(
  elements: DesignElement[],
  sourceId: string,
  parentId: string | null | undefined
): boolean {
  if (!parentId) return false;
  const source = findElementById(elements, sourceId);
  if (!source) return false;
  if (source.type === "component" && parentId === (source as ComponentElement).setId) return false;
  const isDefinition = source.type === "component" || source.type === "componentSet";
  return isDefinition && insideComponent(elements, parentId);
}

const layoutModeOf = (container: ContainerElement | null | undefined): boolean => {
  const mode = container ? layoutOf(container as FlatAutoLayout)?.mode : undefined;
  return mode === "flex" || mode === "grid";
};

export function reconcileSizingAfterReparent(
  elements: DesignElement[],
  movedId: string,
  previousParent: ContainerElement | null
): DesignElement[] {
  const moved = findElementById(elements, movedId);
  if (!moved || moved.type !== "text") return elements;

  const nextParent = findParentById(elements, movedId);
  const enteredLayout = layoutModeOf(nextParent) && !layoutModeOf(previousParent);
  const leftLayout = layoutModeOf(previousParent) && !layoutModeOf(nextParent);
  if (!enteredLayout && !leftLayout) return elements;

  const sizing: ElementSizing = { ...(moved.sizing ?? {}) };

  if (enteredLayout) {
    applySizingDefaults(sizing, {
      type: moved.type,
      ownLayout: undefined,
      parentLayout: nextParent ? layoutOf(nextParent as FlatAutoLayout) ?? null : null,
      parentSizing: nextParent?.sizing ?? null,
      authoredWidth: undefined,
      authoredHeight: undefined,
      isAbsolute: moved.position === "absolute"
    });
  } else {
    if (sizing.width === "fit-content") delete sizing.width;
    if (sizing.height === "fit-content") delete sizing.height;
  }

  const nextSizing = Object.keys(sizing).length > 0 ? sizing : undefined;
  return mapElements(elements, (el) =>
    el.id === movedId ? ({ ...el, sizing: nextSizing } as DesignElement) : el
  );
}

export function preserveCanvasPositionsAfterReparent(
  elements: DesignElement[],
  originsBefore: Map<string, { x: number; y: number }>
): DesignElement[] {
  if (originsBefore.size === 0) return elements;
  return mapElements(elements, (el) => {
    const before = originsBefore.get(el.id);
    if (!before) return el;
    const after = computeParentOrigin(elements, el.id);
    const dx = before.x - after.x;
    const dy = before.y - after.y;
    if (dx === 0 && dy === 0) return el;
    return { ...el, x: el.x + dx, y: el.y + dy } as DesignElement;
  });
}

export type ReparentRefusal =  | "instance-in-own-master"
  | "component-in-component"
  | "variant-out-of-set"
  | "section-in-frame";

export function nestsSectionInFrame(
  elements: DesignElement[],
  sourceId: string,
  parentId: string | null | undefined
): boolean {
  if (!parentId) return false;
  const source = findElementById(elements, sourceId);
  return source?.type === "frame" && source.section === true;
}

export function nestsInstanceInOwnMaster(
  elements: DesignElement[],
  sourceId: string,
  parentId: string | null | undefined
): boolean {
  if (!parentId) return false;
  const masterId = ownMasterId(findElementById(elements, sourceId));
  if (!masterId) return false;
  let cur = findElementById(elements, parentId);
  while (cur) {
    if (cur.id === masterId) return true;
    cur = findParentById(elements, cur.id);
  }
  return false;
}

export function escapesItsVariantSet(
  elements: DesignElement[],
  sourceId: string,
  parentId: string | null | undefined
): boolean {
  const source = findElementById(elements, sourceId);
  if (!source) return false;
  const set = findComponentSetNode(elements, parentId);
  if (set) return source.type !== "component" || source.setId !== set.id;
  if (source.type !== "component" || !source.setId) return false;
  return parentId !== source.setId;
}

export function reparentRefusal(
  elements: DesignElement[],
  sourceId: string,
  parentId: string | null | undefined
): ReparentRefusal | null {
  if (nestsInstanceInOwnMaster(elements, sourceId, parentId)) return "instance-in-own-master";
  if (nestsComponentInComponent(elements, sourceId, parentId)) return "component-in-component";
  if (escapesItsVariantSet(elements, sourceId, parentId)) return "variant-out-of-set";
  if (nestsSectionInFrame(elements, sourceId, parentId)) return "section-in-frame";
  return null;
}

function takeElementsFromTree(
  elements: DesignElement[],
  ids: Set<string>,
  taken: DesignElement[]
): DesignElement[] {
  let changed = false;

  const walk = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    for (const el of list) {
      if (ids.has(el.id)) {
        changed = true;
        taken.push(el);
        continue;
      }
      if (isContainer(el) && el.children) {
        const children = walk(el.children);
        if (children !== el.children) out.push({ ...el, children });
        else out.push(el);
      } else {
        out.push(el);
      }
    }
    return out;
  };

  const next = walk(elements);
  return changed ? next : elements;
}

export function moveElementsInTree(
  elements: DesignElement[],
  sourceIds: string[],
  targetId: string,
  position: "before" | "after" | "inside"
): DesignElement[] {
  const wanted = new Set(sourceIds);
  if (wanted.has(targetId)) return elements;

  const moving: DesignElement[] = [];
  const withoutSources = takeElementsFromTree(elements, wanted, moving);
  if (moving.length === 0) return elements;

  for (const el of moving) {
    if (collectDescendantIds(el).includes(targetId)) return elements;
  }

  const landingParentId =
    position === "inside" ? targetId : findParentById(elements, targetId)?.id ?? null;
  for (const el of moving) {
    if (reparentRefusal(elements, el.id, landingParentId)) return elements;
  }

  const insert = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    for (const el of list) {
      if (el.id === targetId) {
        if (position === "before") {
          out.push(...moving, el);
          continue;
        }
        if (position === "after") {
          out.push(el, ...moving);
          continue;
        }
        if (position === "inside" && isContainer(el)) {
          out.push({
            ...el,
            children: [...(el.children || []), ...moving]
          });
          continue;
        }
        out.push(el);
        continue;
      }
      if (isContainer(el) && el.children) {
        out.push({ ...el, children: insert(el.children) });
      } else {
        out.push(el);
      }
    }
    return out;
  };

  return insert(withoutSources);
}

export function moveElementInTree(
  elements: DesignElement[],
  sourceId: string,
  targetId: string,
  position: "before" | "after" | "inside"
): DesignElement[] {
  return moveElementsInTree(elements, [sourceId], targetId, position);
}
