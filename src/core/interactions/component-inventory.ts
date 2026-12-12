import {
  ComponentElement,
  ComponentOverride,
  ComponentSetElement,
  DesignDocument,
  DesignElement,
  InstanceElement,
  Page,
  TextElement
} from "../dsl/types";
import { effectiveStrokes } from "../dsl/paint-stack";
import { clipsContent } from "../dsl/overflow";
import { elementAABB } from "../geometry/element-bounds";
import { identityMatrix, multiply, translation, type Matrix2D } from "../geometry/matrix";
import { tiltParamsOf } from "../geometry/projection";
import { childScrollOffset } from "../geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../geometry/transforms";
import { unprojectLocalPoint } from "../geometry/tree-hit";
import { findElementById, flattenElements, insideComponent, isContainer } from "../geometry/tree-ops";


export interface ComponentVariantOption {
  property: string;
  values: string[];
}

export interface ComponentSet {
  setId: string;
  setNodeId: string | null;
  name: string;
  members: ComponentEntry[];
  properties: ComponentVariantOption[];
  defaultMember: ComponentEntry;
}

export interface ComponentEntry {
  id: string;
  name: string;
  pageId: string;
  pageName: string;
  width: number;
  height: number;
  instanceCount: number;
  el: ComponentElement;
  setId?: string;
  variantProperties?: Record<string, string>;
}

function commonPrefix(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(0, i);
}

function componentSetNodes(doc: DesignDocument): Map<string, ComponentSetElement> {
  const nodes = new Map<string, ComponentSetElement>();
  const pages = doc.pages ?? [];
  for (const page of pages) {
    for (const el of flattenElements(page.children || [])) {
      if (el.type === "componentSet") nodes.set(el.id, el as ComponentSetElement);
    }
  }
  return nodes;
}

function inSetOrder(members: ComponentEntry[], node: ComponentSetElement | undefined): ComponentEntry[] {
  if (!node) return members;
  const rank = new Map((node.children || []).map((c, i) => [c.id, i]));
  return [...members].sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
}

function setProperties(
  members: ComponentEntry[],
  node: ComponentSetElement | undefined
): ComponentVariantOption[] {
  const properties: ComponentVariantOption[] = [];
  const declared = node?.variantGroupProperties;
  for (const [property, values] of Object.entries(declared ?? {})) {
    properties.push({ property, values: [...values] });
  }
  for (const m of members) {
    for (const [property, value] of Object.entries(m.variantProperties ?? {})) {
      let opt = properties.find((p) => p.property === property);
      if (!opt) {
        opt = { property, values: [] };
        properties.push(opt);
      }
      if (!opt.values.includes(value)) opt.values.push(value);
    }
  }
  return properties;
}

export function variantTableOf(set: ComponentSetElement): ComponentVariantOption[] {
  const properties: ComponentVariantOption[] = [];
  for (const [property, values] of Object.entries(set.variantGroupProperties ?? {})) {
    properties.push({ property, values: [...values] });
  }
  for (const child of set.children || []) {
    const own = (child as ComponentElement).variantProperties ?? {};
    for (const [property, value] of Object.entries(own)) {
      let opt = properties.find((p) => p.property === property);
      if (!opt) {
        opt = { property, values: [] };
        properties.push(opt);
      }
      if (!opt.values.includes(value)) opt.values.push(value);
    }
  }
  return properties;
}

function legacySetName(members: ComponentEntry[], properties: ComponentVariantOption[]): string {
  let name = members.reduce((acc, m) => commonPrefix(acc, m.name), members[0].name);
  name = name.replace(/[\s,/_\-=]+$/, "");
  for (const p of properties) {
    const escaped = p.property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const tail = new RegExp(`[\\s,/_-]*${escaped}\\s*(=\\s*[^,]*)?$`, "i");
    name = name.replace(tail, "").replace(/[\s,/_\-=]+$/, "");
  }
  return name || members[0].name;
}

export function groupComponentSets(
  doc: DesignDocument,
  entries: ComponentEntry[] = collectComponents(doc)
): {
  sets: ComponentSet[];
  singles: ComponentEntry[];
} {
  const nodes = componentSetNodes(doc);

  const bySet = new Map<string, ComponentEntry[]>();
  const singles: ComponentEntry[] = [];
  for (const entry of entries) {
    if (!entry.setId) {
      singles.push(entry);
      continue;
    }
    const list = bySet.get(entry.setId) || [];
    list.push(entry);
    bySet.set(entry.setId, list);
  }

  const sets: ComponentSet[] = [];
  for (const [setId, found] of bySet) {
    const members = inSetOrder(found, nodes.get(setId));
    const properties = setProperties(members, nodes.get(setId));
    const node = nodes.get(setId);
    const name = node?.name ?? legacySetName(members, properties);
    sets.push({
      setId,
      setNodeId: node ? node.id : null,
      name,
      members,
      properties,
      defaultMember: defaultVariantOf(members)
    });
  }

  sets.sort((a, b) => a.name.localeCompare(b.name));
  return { sets, singles };
}

function defaultVariantOf(members: ComponentEntry[]): ComponentEntry {
  return members.reduce((best, m) =>
    m.el.y < best.el.y || (m.el.y === best.el.y && m.el.x < best.el.x) ? m : best
  );
}

export function findVariantMember(
  set: ComponentSet,
  values: Record<string, string>
): ComponentEntry | undefined {
  return set.members.find((m) => {
    const own = m.variantProperties ?? {};
    return Object.entries(values).every(([k, val]) => (own[k] || "") === val);
  });
}

export function findComponentSet(
  doc: DesignDocument,
  componentId: string
): ComponentSet | null {
  const { sets } = groupComponentSets(doc);
  return sets.find((s) => s.members.some((m) => m.id === componentId)) || null;
}

export function variantOptionsFor(
  set: ComponentSet,
  property: string,
  current: Record<string, string>
): string[] {
  const declared = set.properties.find((p) => p.property === property)?.values ?? [];
  const out = [...declared];
  const own = current[property];
  if (own && !out.includes(own)) out.push(own);
  return out;
}

export function variantHoles(
  set: ComponentSet,
  property: string,
  current: Record<string, string>
): string[] {
  return variantOptionsFor(set, property, current).filter(
    (value) => !findVariantMember(set, { ...current, [property]: value })
  );
}

export function propertyValue(el: DesignElement, property: ComponentOverride["property"]): unknown {
  if (property === "strokes") return effectiveStrokes(el);
  if (property === "style") return (el as TextElement).style;
  return (el as unknown as Record<string, unknown>)[property];
}

const masterIndexCache = new WeakMap<DesignDocument, Map<string, DesignElement>[]>();

function masterPageIndex(doc: DesignDocument): Map<string, DesignElement>[] {
  const cached = masterIndexCache.get(doc);
  if (cached) return cached;

  const pageIndex = (els: DesignElement[] | undefined): Map<string, DesignElement> => {
    const map = new Map<string, DesignElement>();
    for (const el of flattenElements(els || [])) {
      if (!map.has(el.id)) map.set(el.id, el);
    }
    return map;
  };

  const pages = (doc.pages ?? []).map((page) => pageIndex(page.children));

  masterIndexCache.set(doc, pages);
  return pages;
}

export function findMasterComponent(doc: DesignDocument, componentId: string): ComponentElement | null {
  for (const page of masterPageIndex(doc)) {
    const found = page.get(componentId);
    if (found && found.type === "component") return found as ComponentElement;
  }
  return null;
}

interface PageComponentScan {
  entries: Array<Omit<ComponentEntry, "instanceCount">>;
  instanceCounts: Map<string, number>;
}

const pageScanCache = new WeakMap<Page, PageComponentScan>();

function scanPage(page: Page): PageComponentScan {
  const hit = pageScanCache.get(page);
  if (hit) return hit;
  const entries: Array<Omit<ComponentEntry, "instanceCount">> = [];
  const instanceCounts = new Map<string, number>();
  for (const el of flattenElements(page.children || [])) {
    if (el.type === "instance") {
      const cid = (el as InstanceElement).componentId;
      if (cid) instanceCounts.set(cid, (instanceCounts.get(cid) || 0) + 1);
    } else if (el.type === "component") {
      const comp = el as ComponentElement;
      entries.push({
        id: comp.id,
        name: comp.name || comp.id,
        pageId: page.id,
        pageName: page.name,
        width: comp.width,
        height: comp.height,
        el: comp,
        setId: comp.setId,
        variantProperties: comp.variantProperties
      });
    }
  }
  const scan = { entries, instanceCounts };
  pageScanCache.set(page, scan);
  return scan;
}

export function collectComponents(doc: DesignDocument): ComponentEntry[] {
  const pages: Page[] = doc.pages ?? [];
  const scans = pages.map(scanPage);

  const counts = new Map<string, number>();
  for (const scan of scans) {
    for (const [cid, n] of scan.instanceCounts) counts.set(cid, (counts.get(cid) || 0) + n);
  }

  const entries: ComponentEntry[] = [];
  for (const scan of scans) {
    for (const base of scan.entries) {
      entries.push({ ...base, instanceCount: counts.get(base.id) || 0 });
    }
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return reuseComponentsIfEqual(entries);
}

let lastComponents: ComponentEntry[] = [];

function reuseComponentsIfEqual(next: ComponentEntry[]): ComponentEntry[] {
  const prev = lastComponents;
  if (prev.length !== next.length) {
    lastComponents = next;
    return next;
  }
  for (let i = 0; i < next.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.pageId !== b.pageId ||
      a.pageName !== b.pageName ||
      a.width !== b.width ||
      a.height !== b.height ||
      a.instanceCount !== b.instanceCount ||
      a.el !== b.el ||
      a.setId !== b.setId ||
      a.variantProperties !== b.variantProperties
    ) {
      lastComponents = next;
      return next;
    }
  }
  lastComponents = prev;
  return prev;
}

export function findInstanceAtPoint(
  elements: DesignElement[],
  x: number,
  y: number
): InstanceElement | null {
  function search(list: DesignElement[], parentM: Matrix2D, px: number, py: number): InstanceElement | null {
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i];
      if (el.visible === false) continue;
      if (el.type === "component" || el.type === "componentSet") continue;
      const pivot = elementPivot(el);
      const worldM = multiply(parentM, elementTransformMatrix(el, pivot.x, pivot.y));
      const p = unprojectLocalPoint(el, worldM, px, py);
      const b = elementAABB(el);
      const inside = Boolean(p && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
      if (el.type === "instance" && inside) return el as InstanceElement;
      if (isContainer(el) && el.children && el.children.length > 0) {
        if (el.type !== "boolean" && clipsContent(el) && !inside) continue;
        const tilted = Boolean(tiltParamsOf(el));
        const sx = el.type === "boolean" ? 0 : el.scrollX || 0;
        const sy = el.type === "boolean" ? 0 : el.scrollY || 0;
        for (let j = el.children.length - 1; j >= 0; j--) {
          const child = el.children[j];
          const { offsetX, offsetY } = childScrollOffset(child, el, sx, sy);
          const hit = tilted
            ? p
              ? search([child], identityMatrix(), p.x - (el.x + offsetX), p.y - (el.y + offsetY))
              : null
            : search([child], multiply(worldM, translation(el.x + offsetX, el.y + offsetY)), px, py);
          if (hit) return hit;
        }
      }
    }
    return null;
  }
  return search(elements, identityMatrix(), x, y);
}

export function isDerivedNode(el: DesignElement | null | undefined): boolean {
  return Boolean(el && (el as { __instanceId?: string }).__instanceId);
}

export function isDerivedFrom(instanceId: string, id: string): boolean {
  return id === instanceId || id.startsWith(`${instanceId}_`);
}

export function findComponentOwnerPageId(
  doc: DesignDocument,
  componentId: string
): string | null {
  for (const page of doc.pages || []) {
    const found = findElementById(page.children || [], componentId);
    if (found && found.type === "component") return page.id;
  }
  return null;
}

export function canBecomeComponent(el: DesignElement | null | undefined): boolean {
  return Boolean(
    el && el.type !== "component" && el.type !== "componentSet" && !isDerivedNode(el)
  );
}

export function canCreateComponentHere(
  elements: DesignElement[],
  el: DesignElement | null | undefined
): boolean {
  return canBecomeComponent(el) && !insideComponent(elements, el!.id);
}
