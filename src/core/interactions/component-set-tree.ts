import { ComponentElement, ComponentSetElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import {
  computeParentOrigin,
  findComponentSetNode,
  findElementById,
  findParentById,
  isContainer
} from "../geometry/tree-ops";
import { createId } from "../id";
import { COMPONENT_SET_PADDING, fitComponentSet } from "../layout/component-set";
import { variantName } from "./variant-naming";


export interface SetAssembly {
  properties: Record<string, string[]>;
  coordinates: Record<string, Record<string, string>>;
  name?: string;
}

function absoluteOrigin(elements: DesignElement[], el: DesignElement): { x: number; y: number } {
  const parent = findParentById(elements, el.id);
  const parentAbs = parent
    ? (() => {
        const o = computeParentOrigin(elements, parent.id);
        return { x: o.x + parent.x, y: o.y + parent.y };
      })()
    : { x: 0, y: 0 };
  return { x: el.x + parentAbs.x, y: el.y + parentAbs.y };
}

function spliceOut(
  list: DesignElement[],
  anchorId: string,
  insertions: DesignElement[],
  droppedIds: ReadonlySet<string>
): DesignElement[] {
  let changed = false;
  const out: DesignElement[] = [];
  for (const el of list) {
    if (droppedIds.has(el.id)) {
      changed = true;
      continue;
    }
    if (el.id === anchorId) {
      out.push(...insertions);
      changed = true;
      continue;
    }
    if (!isContainer(el)) {
      out.push(el);
      continue;
    }
    const children = spliceOut(el.children || [], anchorId, insertions, droppedIds);
    if (children !== el.children) {
      out.push({ ...el, children });
      changed = true;
    } else {
      out.push(el);
    }
  }
  return changed ? out : list;
}

export function setNodeHolding(doc: DesignDocument, componentId: string): ComponentSetElement | null {
  const elements = getActivePage(doc).children;
  const el = findElementById(elements, componentId);
  if (!el) return null;
  const holds = (set: ComponentSetElement | null) =>
    set && (set.children ?? []).some((c) => c.id === componentId) ? set : null;
  const byField = holds(findComponentSetNode(elements, (el as ComponentElement).setId));
  if (byField) return byField;
  const parent = findParentById(elements, componentId);
  return parent && parent.type === "componentSet" ? (parent as ComponentSetElement) : null;
}

export function ensureComponentSet(
  doc: DesignDocument,
  comp: ComponentElement,
  assembly: SetAssembly
): { doc: DesignDocument; set: ComponentSetElement } | null {
  const existing = findComponentSetNode(getActivePage(doc).children, comp.setId);
  if (existing) return { doc, set: existing };

  return assembleComponentSet(doc, comp, [comp], {
    ...assembly,
    name: assembly.name ?? comp.name
  });
}

export function assembleComponentSet(
  doc: DesignDocument,
  anchor: ComponentElement,
  members: ComponentElement[],
  assembly: SetAssembly
): { doc: DesignDocument; set: ComponentSetElement } | null {
  if (members.length === 0) return null;
  const elements = getActivePage(doc).children;
  const placed = members.map((m) => ({ ...m, abs: absoluteOrigin(elements, m) }));
  const originX = Math.min(...placed.map((p) => p.abs.x)) - COMPONENT_SET_PADDING;
  const originY = Math.min(...placed.map((p) => p.abs.y)) - COMPONENT_SET_PADDING;

  const setId = createId("set");
  const set: ComponentSetElement = {
    id: setId,
    type: "componentSet",
    name: assembly.name ?? anchor.name,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    variantGroupProperties: assembly.properties,
    children: placed.map(({ abs, ...m }) => {
      const variantProperties = assembly.coordinates[m.id] ?? {};
      return {
        ...m,
        x: abs.x - originX,
        y: abs.y - originY,
        setId,
        variantProperties,
        name: variantName(variantProperties, m.name ?? "")
      };
    })
  };

  const hostParent = findParentById(elements, anchor.id);
  const hostOrigin = hostParent ? absoluteOrigin(elements, hostParent) : { x: 0, y: 0 };
  const localSet = fitComponentSet({ ...set, x: originX - hostOrigin.x, y: originY - hostOrigin.y });
  const dropped = new Set(members.map((m) => m.id));
  dropped.delete(anchor.id);
  return {
    doc: {
      ...updateActivePageElements(doc, spliceOut(elements, anchor.id, [localSet], dropped)),
      updatedAt: new Date().toISOString()
    },
    set: localSet
  };
}

export function dissolveComponentSet(doc: DesignDocument, setId: string): DesignDocument | null {
  const elements = getActivePage(doc).children;
  const set = findComponentSetNode(elements, setId);
  if (!set) return null;

  const released = (set.children || []).map((child) => {
    const lone: ComponentElement = { ...(child as ComponentElement) };
    delete lone.setId;
    delete lone.variantProperties;
    return { ...lone, x: child.x + set.x, y: child.y + set.y } as DesignElement;
  });

  return {
    ...updateActivePageElements(doc, spliceOut(elements, setId, released, new Set())),
    updatedAt: new Date().toISOString()
  };
}
