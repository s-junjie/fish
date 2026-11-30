import { ComponentElement, ComponentSetElement, DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { layoutOf } from "../dsl/layout-flat";
import {
  findComponentSetNode,
  flattenElements,
  isContainer,
  mapElements,
  removeElementFromTree
} from "../geometry/tree-ops";
import { createId } from "../id";
import { applyAutoLayout } from "../layout/auto-layout";
import { fitComponentSet, nextVariantOrigin } from "../layout/component-set";

function layoutComponentSet(set: ComponentSetElement): ComponentSetElement {
  return layoutOf(set) ? applyAutoLayout(set) : fitComponentSet(set);
}
import { assembleComponentSet, dissolveComponentSet, ensureComponentSet, setNodeHolding } from "./component-set-tree";
import { nextVariantPropertyName, nextVariantValueName, parseSlashNaming, variantName } from "./variant-naming";

export interface VariantLabels {
  property: (n: number) => string;
  firstValue: string;
  nthValue: (n: number) => string;
}

const valueLabels = (labels: VariantLabels) => ({
  first: labels.firstValue,
  nth: labels.nthValue
});

const activePageDoc = (doc: DesignDocument): DesignDocument => {
  const page = getActivePage(doc);
  return { ...doc, pages: [page], activePageId: page.id };
};

function locate(doc: DesignDocument, componentId: string): ComponentElement | null {
  const found = flattenElements(getActivePage(doc).children || []).find(
    (el) => el.id === componentId && el.type === "component"
  );
  return (found as ComponentElement | undefined) ?? null;
}

function locateSet(doc: DesignDocument, setId: string | undefined): ComponentSetElement | null {
  return findComponentSetNode(getActivePage(doc).children, setId);
}

function withElementReplaced(
  doc: DesignDocument,
  id: string,
  replace: (el: DesignElement) => DesignElement
): DesignDocument {
  return {
    ...updateActivePageElements(
      doc,
      mapElements(getActivePage(doc).children, (el) => (el.id === id ? replace(el) : el))
    ),
    updatedAt: new Date().toISOString()
  };
}

function cloneMaster(comp: ComponentElement, name: string): ComponentElement {
  const remap = new Map<string, string>();
  const reid = (el: DesignElement): DesignElement => {
    const next: DesignElement = { ...el, id: createId(el.type) };
    remap.set(el.id, next.id);
    return isContainer(next)
      ? ({ ...next, children: (next.children || []).map(reid) } as DesignElement)
      : next;
  };
  const children = (comp.children || []).map(reid);
  return { ...comp, id: createId("cmp"), name, children };
}

function writeSet(
  doc: DesignDocument,
  set: ComponentSetElement,
  mutate: (state: {
    properties: Record<string, string[]>;
    members: Map<string, Record<string, string>>;
    append?: (copy: ComponentElement) => void;
  }) => void,
  append?: ComponentElement
): DesignDocument {
  const members = new Map<string, Record<string, string>>();
  for (const child of set.children || []) {
    members.set(child.id, { ...((child as ComponentElement).variantProperties ?? {}) });
  }
  const properties: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(set.variantGroupProperties ?? {})) properties[k] = [...v];

  let addCopy: ((copy: ComponentElement) => void) | undefined;
  if (append) {
    members.set(append.id, { ...(append.variantProperties ?? {}) });
    addCopy = (copy) => members.set(copy.id, { ...(copy.variantProperties ?? {}) });
  }
  mutate({ properties, members, append: addCopy });

  const nextChildren = (set.children || []).map((child) => {
    const coords = members.get(child.id);
    if (!coords) return child;
    return {
      ...(child as ComponentElement),
      variantProperties: coords,
      name: variantName(coords, child.name ?? "")
    } as DesignElement;
  });
  if (append) nextChildren.push(append);

  return withElementReplaced(doc, set.id, () =>
    layoutComponentSet({ ...set, variantGroupProperties: properties, children: nextChildren })
  );
}

export function addVariantProperty(
  doc: DesignDocument,
  componentId: string,
  labels: VariantLabels,
  name?: string
): { doc: DesignDocument; set: ComponentSetElement | null; property: string | null } {
  const comp = locate(doc, componentId);
  if (!comp) return { doc, set: null, property: null };
  const existing = setNodeHolding(doc, comp.id);
  if (existing) return { doc, set: existing, property: null };

  const property = name?.trim() || nextVariantPropertyName([], labels.property);
  const value = labels.firstValue;
  const ensured = ensureComponentSet(doc, comp, {
    properties: { [property]: [value] },
    coordinates: { [comp.id]: { [property]: value } }
  });
  return {
    doc: ensured ? ensured.doc : doc,
    set: ensured?.set ?? null,
    property: ensured ? property : null
  };
}

export function addVariantPropertyToSet(
  doc: DesignDocument,
  setId: string,
  labels: VariantLabels,
  name?: string
): { doc: DesignDocument; property: string | null } {
  const set = locateSet(doc, setId);
  if (!set) return { doc, property: null };
  const property =
    name?.trim() || nextVariantPropertyName(Object.keys(set.variantGroupProperties ?? {}), labels.property);
  const value = nextVariantValueName([], valueLabels(labels));
  const next = writeSet(doc, set, ({ properties, members }) => {
    properties[property] = [value];
    for (const coords of members.values()) {
      if (!(property in coords)) coords[property] = value;
    }
  });
  return { doc: next, property };
}

export function addVariant(
  doc: DesignDocument,
  componentId: string,
  labels: VariantLabels,
  property?: string
): { doc: DesignDocument; variant: ComponentElement | null } {
  const comp = locate(doc, componentId);
  if (!comp) return { doc, variant: null };
  const set = setNodeHolding(doc, comp.id);
  if (!set) return { doc, variant: null };

  const source = (set.children || []).find((c) => c.id === comp.id) as ComponentElement | undefined;
  if (!source) return { doc, variant: null };

  const table: Record<string, string[]> = { ...(set.variantGroupProperties ?? {}) };
  for (const [key, value] of Object.entries(source.variantProperties ?? {})) {
    if (!table[key]) table[key] = [value];
  }
  const column = property && property in table ? property : Object.keys(table)[0];
  if (!column) return { doc, variant: null };

  const value = nextVariantValueName(table[column] ?? [], valueLabels(labels));
  const coordinates = { ...(source.variantProperties ?? {}), [column]: value };
  const at = nextVariantOrigin(set);
  const copy: ComponentElement = {
    ...cloneMaster(source, variantName(coordinates, source.name ?? "")),
    x: at.x,
    y: at.y,
    setId: set.id,
    variantProperties: coordinates
  };

  const next = writeSet(
    doc,
    set,
    ({ properties }) => {
      properties[column] = [...(table[column] ?? []), value];
    },
    copy
  );
  return { doc: next, variant: copy };
}

export function setVariantValue(
  doc: DesignDocument,
  setId: string,
  componentId: string,
  property: string,
  value: string
): DesignDocument | null {
  const target = value.trim();
  if (!target) return null;
  const set = locateSet(doc, setId);
  if (!set) return null;
  return writeSet(doc, set, ({ properties, members }) => {
    const list = properties[property] ?? [];
    if (!list.includes(target)) properties[property] = [...list, target];
    const coords = members.get(componentId);
    if (coords) coords[property] = target;
  });
}

export function renameVariantProperty(
  doc: DesignDocument,
  setId: string,
  from: string,
  to: string
): DesignDocument | null {
  const target = to.trim();
  if (!target || from === target) return null;
  const set = locateSet(doc, setId);
  if (!set) return null;
  return writeSet(doc, set, ({ properties, members }) => {
    const renamed: Record<string, string[]> = {};
    for (const [key, valueList] of Object.entries(properties)) {
      renamed[key === from ? target : key] = valueList;
    }
    for (const key of Object.keys(properties)) delete properties[key];
    Object.assign(properties, renamed);
    for (const coords of members.values()) {
      if (!(from in coords)) continue;
      const seated: Record<string, string> = {};
      for (const key of Object.keys(properties)) {
        seated[key] = key === target ? coords[from] : (coords[key] ?? "");
      }
      for (const key of Object.keys(coords)) delete coords[key];
      Object.assign(coords, seated);
    }
  });
}

export function renameVariantValue(
  doc: DesignDocument,
  setId: string,
  property: string,
  from: string,
  to: string
): DesignDocument | null {
  const target = to.trim();
  if (!target || from === target) return null;
  const set = locateSet(doc, setId);
  if (!set) return null;
  return writeSet(doc, set, ({ properties, members }) => {
    const list = properties[property] ?? [];
    const updated: string[] = [];
    for (const v of list) {
      const next = v === from ? target : v;
      if (!updated.includes(next)) {
        updated.push(next);
      }
    }
    if (!updated.includes(target)) {
      updated.push(target);
    }
    properties[property] = updated;
    for (const coords of members.values()) {
      if (coords[property] === from) coords[property] = target;
    }
  });
}

export function removeVariantValue(
  doc: DesignDocument,
  setId: string,
  property: string,
  value: string
): DesignDocument | null {
  const set = locateSet(doc, setId);
  if (!set) return null;
  const values = set.variantGroupProperties?.[property];
  if (!values?.includes(value) || values.length <= 1) return null;
  const used = (set.children ?? []).some(
    (child) => (child as ComponentElement).variantProperties?.[property] === value
  );
  if (used) return null;
  return writeSet(doc, set, ({ properties }) => {
    properties[property] = (properties[property] ?? []).filter((v) => v !== value);
  });
}

export function removeVariantProperty(
  doc: DesignDocument,
  setId: string,
  property: string
): DesignDocument | null {
  const set = locateSet(doc, setId);
  if (!set || !(property in (set.variantGroupProperties ?? {}))) return null;
  return writeSet(doc, set, ({ properties, members }) => {
    delete properties[property];
    for (const coords of members.values()) delete coords[property];
  });
}

export function removeVariant(doc: DesignDocument, componentId: string): DesignDocument | null {
  const comp = locate(doc, componentId);
  if (!comp) return null;
  const set = setNodeHolding(doc, comp.id);
  if (!set) return null;
  const setId = set.id;
  const remaining = (set.children || []).map((c) => c.id).filter((id) => id !== componentId);

  const [elements, removed] = removeElementFromTree(getActivePage(doc).children, componentId);
  if (!removed) return null;

  const next: DesignDocument = {
    ...updateActivePageElements(doc, elements),
    updatedAt: new Date().toISOString()
  };

  return remaining.length === 1
    ? dissolveComponentSet(next, setId) ?? next
    : withElementReplaced(next, setId, () =>
        layoutComponentSet({ ...set, children: (set.children || []).filter((c) => c.id !== componentId) })
      );
}

export function combineAsVariants(
  doc: DesignDocument,
  componentIds: string[],
  labels: VariantLabels
): { doc: DesignDocument; setId: string; name: string } | null {
  if (componentIds.length < 2) return null;
  const found = componentIds.map((id) => locate(doc, id));
  if (found.some((c) => !c)) return null;
  const members = found as ComponentElement[];

  const parsed = members.map((m) => parseSlashNaming([m.name ?? ""]).propertyValues);
  const depth = Math.min(...parsed.map((p) => p.length));

  const table: Record<string, string[]> = {};
  const coordinates: Record<string, Record<string, string>> = {};
  if (depth > 0) {
    for (let column = 0; column < depth; column++) {
      const property = nextVariantPropertyName(Object.keys(table), labels.property);
      const values: string[] = [];
      for (const p of parsed) {
        const v = p[column]?.[0];
        if (v && !values.includes(v)) values.push(v);
      }
      table[property] = values.length > 0 ? values : [labels.firstValue];
    }
    for (const [index, m] of members.entries()) {
      const coords: Record<string, string> = {};
      for (let column = 0; column < depth; column++) {
        const property = Object.keys(table)[column]!;
        coords[property] = parsed[index][column]?.[0] ?? table[property][0];
      }
      coordinates[m.id] = coords;
    }
  } else {
    const property = labels.property(1);
    table[property] = [labels.firstValue];
    for (const m of members) coordinates[m.id] = { [property]: labels.firstValue };
  }

  const setName = parseSlashNaming(members.map((m) => m.name ?? "")).setName;
  const assembled = assembleComponentSet(doc, members[0], members, {
    properties: table,
    coordinates,
    name: setName || members[0].name
  });
  if (!assembled) return null;
  return { doc: assembled.doc, setId: assembled.set.id, name: assembled.set.name ?? "" };
}

export function renameComponentSet(
  doc: DesignDocument,
  setId: string,
  name: string
): DesignDocument | null {
  const target = name.trim();
  if (!target) return null;
  const set = locateSet(doc, setId);
  if (!set || set.name === target) return null;
  return withElementReplaced(doc, setId, () => ({ ...set, name: target }));
}

export function setComponentSetCollapsed(
  doc: DesignDocument,
  setId: string,
  collapsed: boolean
): DesignDocument | null {
  const set = locateSet(doc, setId);
  if (!set || Boolean(set.collapsed) === collapsed) return null;
  return withElementReplaced(doc, setId, () => {
    const next: ComponentSetElement = { ...set };
    if (collapsed) next.collapsed = true;
    else delete next.collapsed;
    return next;
  });
}

export { dissolveComponentSet };
