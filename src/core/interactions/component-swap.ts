import { ComponentElement, ComponentOverride, ContainerElement, DesignDocument, DesignElement, ElementSizing, InstanceElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import {
  childrenOf,
  computeParentOrigin,
  computeParentWorldMatrix,
  findElementById,
  findParentById,
  flattenElements,
  isContainer,
  mapElements
} from "../geometry/tree-ops";
import { identityMatrix, multiply, translation, type Matrix2D } from "../geometry/matrix";
import { instanceScaleOf } from "../geometry/scale-geometry";
import { childScrollOffset } from "../geometry/scroll-bounds";

const round2 = (n: number): number => Math.round(n * 100) / 100;
import { elementPivot, elementTransformMatrix } from "../geometry/transforms";
import { deepEqual } from "../deep-equal";
import { collectComponents, findMasterComponent, findVariantMember, groupComponentSets, isDerivedNode, propertyValue, type ComponentEntry } from "./component-inventory";
import { commitInstanceOverrides, resolveInstanceChildren, resolveInstanceSelection } from "./instance-resolve";



export function resolvedChildren(doc: DesignDocument | null | undefined, el: DesignElement): DesignElement[] {
  const own = childrenOf(el);
  if (own.length > 0 || el.type !== "instance" || !doc) return own;
  const instance = el as InstanceElement;
  const master = findMasterComponent(doc, instance.componentId);
  return master ? resolveInstanceChildren(instance, master) : [];
}

export function findNodeById(doc: DesignDocument, id: string): DesignElement | null {
  const stored = findElementById(getActivePage(doc).children, id);
  if (stored) return stored;
  return resolveInstanceSelection(doc, id)?.node ?? null;
}

export function worldOriginOf(doc: DesignDocument, el: DesignElement): { x: number; y: number } {
  const elements = getActivePage(doc).children;
  if (findElementById(elements, el.id)) return computeParentOrigin(elements, el.id);
  const route = resolvedRoute(doc, el.id);
  if (!route || route.length === 0) return { x: 0, y: 0 };
  const base = computeParentOrigin(elements, route[0].id);
  let x = base.x;
  let y = base.y;
  for (let i = 0; i < route.length - 1; i++) {
    const shift = shiftInto(doc, route[i], route[i + 1]);
    x += shift.x;
    y += shift.y;
  }
  return { x, y };
}

function shiftInto(
  doc: DesignDocument,
  container: DesignElement,
  child: DesignElement
): { x: number; y: number } {
  const { scrollX = 0, scrollY = 0 } = container as { scrollX?: number; scrollY?: number };
  const { offsetX, offsetY } = childScrollOffset(
    child,
    container as ContainerElement | InstanceElement,
    scrollX,
    scrollY,
    layoutHostOf(doc, container)
  );
  return { x: container.x + offsetX, y: container.y + offsetY };
}

function layoutHostOf(doc: DesignDocument, container: DesignElement): ComponentElement | null {
  return container.type === "instance"
    ? findMasterComponent(doc, (container as InstanceElement).componentId)
    : null;
}

export function worldMatrixOf(doc: DesignDocument, el: DesignElement): Matrix2D {
  const elements = getActivePage(doc).children;
  const own = () => {
    const pivot = elementPivot(el);
    return elementTransformMatrix(el, pivot.x, pivot.y);
  };

  if (findElementById(elements, el.id)) {
    return multiply(computeParentWorldMatrix(elements, el.id), own());
  }

  const route = resolvedRoute(doc, el.id);
  if (!route) return identityMatrix();

  let m = multiply(computeParentWorldMatrix(elements, route[0].id), stepMatrix(doc, route[0], route[1]));
  for (let i = 1; i < route.length - 1; i++) {
    m = multiply(m, stepMatrix(doc, route[i], route[i + 1]));
  }
  return multiply(m, own());
}

export function worldShapeMatrixOf(doc: DesignDocument, el: DesignElement): Matrix2D {
  return multiply(worldMatrixOf(doc, el), translation(el.x, el.y));
}

function stepMatrix(doc: DesignDocument, container: DesignElement, child: DesignElement): Matrix2D {
  const pivot = elementPivot(container);
  const shift = shiftInto(doc, container, child);
  return multiply(
    elementTransformMatrix(container, pivot.x, pivot.y),
    translation(shift.x, shift.y)
  );
}

export function owningInstanceId(
  doc: DesignDocument,
  el: DesignElement
): string | null {
  const own = (el as { __instanceId?: string }).__instanceId;
  if (!own) return null;
  if (findElementById(getActivePage(doc).children, own)) return own;
  return resolveInstanceSelection(doc, el.id)?.instanceId ?? null;
}

export function resolvedRoute(doc: DesignDocument, id: string): DesignElement[] | null {
  const owner = resolveInstanceSelection(doc, id);
  if (!owner) return null;
  const deeper = rowRoute(doc, resolvedChildren(doc, owner.instance), id);
  return deeper ? [owner.instance, ...deeper] : null;
}

function rowRoute(doc: DesignDocument, rows: DesignElement[], id: string): DesignElement[] | null {
  for (const row of rows) {
    if (row.id === id) return [row];
    const deeper = rowRoute(doc, resolvedChildren(doc, row), id);
    if (deeper) return [row, ...deeper];
  }
  return null;
}

export function ancestorChain(doc: DesignDocument, id: string): DesignElement[] {
  const elements = getActivePage(doc).children;
  if (findElementById(elements, id)) return ancestorsUp(elements, id);
  const route = resolvedRoute(doc, id);
  if (!route || route.length === 0) return [];
  const above = findParentById(elements, route[0].id);
  return [...(above ? ancestorsUp(elements, above.id) : []), ...route];
}

function ancestorsUp(elements: DesignElement[], id: string): DesignElement[] {
  const chain: DesignElement[] = [];
  let node = id ? findElementById(elements, id) : null;
  while (node) {
    chain.unshift(node);
    node = findParentById(elements, node.id);
  }
  return chain;
}

export function componentAncestors(doc: DesignDocument, nodeId: string): Set<string> {
  const out = new Set<string>();
  const route = resolvedRoute(doc, nodeId);

  let head: DesignElement | null;
  if (route) {
    for (const step of route.slice(0, -1)) {
      if (step.type === "instance") out.add((step as InstanceElement).componentId);
    }
    head = route[0];
  } else {
    head = findElementById(getActivePage(doc).children, nodeId);
  }

  let parent = head ? findParentById(getActivePage(doc).children, head.id) : null;
  while (parent) {
    if (parent.type === "component") out.add(parent.id);
    parent = findParentById(getActivePage(doc).children, parent.id);
  }
  return out;
}

export function componentDescendants(doc: DesignDocument, nodeId: string): Set<string> {
  const out = new Set<string>();
  const node = findNodeById(doc, nodeId);
  if (!node || node.type !== "instance") return out;

  const walk = (children: DesignElement[]) => {
    for (const child of children) {
      if (child.type === "instance") {
        const cid = (child as InstanceElement).componentId;
        if (!cid || out.has(cid)) continue;
        out.add(cid);
        const master = findMasterComponent(doc, cid);
        if (master) walk(resolveInstanceChildren(child as InstanceElement, master));
        continue;
      }
      if (isContainer(child)) walk(childrenOf(child));
    }
  };

  const master = findMasterComponent(doc, (node as InstanceElement).componentId);
  if (master) walk(resolveInstanceChildren(node as InstanceElement, master));
  return out;
}

export type SwapRefusal =
  | "same-component"
  | "contains-instance"
  | "inside-instance";

export function swapRefusal(
  doc: DesignDocument,
  nodeId: string,
  candidateId: string
): SwapRefusal | null {
  const node = findNodeById(doc, nodeId);
  if (!node || node.type !== "instance") return null;
  if (candidateId === (node as InstanceElement).componentId) return "same-component";
  if (componentAncestors(doc, nodeId).has(candidateId)) return "contains-instance";
  if (componentDescendants(doc, nodeId).has(candidateId)) return "inside-instance";
  return null;
}


function remapOverridesByName(
  overrides: ComponentOverride[],
  previous: ComponentElement,
  next: ComponentElement
): ComponentOverride[] {
  const byName = namesByOccurrence(next.children || []);
  const occurrence = occurrencesByName(previous.children || []);

  const out: ComponentOverride[] = [];
  for (const ov of overrides) {
    const oldNode = findElementById(previous.children || [], ov.targetId);
    if (!oldNode) continue;
    const nextNode = oldNode.name ? counterpart(oldNode, byName, occurrence) : undefined;
    if (!nextNode) continue;
    if (!deepEqual(propertyValue(oldNode, ov.property), propertyValue(nextNode, ov.property))) continue;
    out.push({ ...ov, targetId: nextNode.id });
  }
  return out;
}

function namesByOccurrence(children: DesignElement[]): Map<string, DesignElement[]> {
  const byName = new Map<string, DesignElement[]>();
  for (const el of flattenElements(children)) {
    if (!el.name) continue;
    const list = byName.get(el.name);
    if (list) list.push(el);
    else byName.set(el.name, [el]);
  }
  return byName;
}

function occurrencesByName(children: DesignElement[]): Map<string, number> {
  const seen = new Map<string, number>();
  const out = new Map<string, number>();
  for (const el of flattenElements(children)) {
    if (!el.name) continue;
    const index = seen.get(el.name) ?? 0;
    out.set(el.id, index);
    seen.set(el.name, index + 1);
  }
  return out;
}

function counterpart(
  old: DesignElement,
  byName: Map<string, DesignElement[]>,
  occurrence: Map<string, number>
): DesignElement | undefined {
  const candidates = old.name ? byName.get(old.name) : undefined;
  if (!candidates) return undefined;
  return candidates[occurrence.get(old.id) ?? 0];
}

function swappedSizing(
  inst: InstanceElement,
  previous: ComponentElement | null,
  next: ComponentElement
): ElementSizing | undefined {
  if (inst.sizeOverride) return inst.sizing;
  const before = previous?.sizing;
  const after = next.sizing;
  const out: Record<string, unknown> = {};
  for (const key of SIZING_KEYS) {
    const mine = inst.sizing?.[key];
    if (mine !== undefined && mine !== before?.[key]) {
      out[key] = mine;
      continue;
    }
    const inherited = after?.[key];
    if (inherited !== undefined) out[key] = inherited;
  }
  return Object.keys(out).length > 0 ? (out as ElementSizing) : undefined;
}

const SIZING_KEYS = ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight"] as const;

export function swapInstanceComponent(
  doc: DesignDocument,
  instanceId: string,
  nextComponentId: string
): DesignDocument | null {
  const page = getActivePage(doc);
  const target = findElementById(page.children, instanceId);
  if (!target || target.type !== "instance") return null;
  if (swapRefusal(doc, instanceId, nextComponentId)) return null;
  const master = findMasterComponent(doc, nextComponentId);
  if (!master) return null;

  const inst = target as InstanceElement;
  const previous = findMasterComponent(doc, inst.componentId);
  const overrides = previous
    ? remapOverridesByName(inst.overrides || [], previous, master)
    : (inst.overrides || []).filter((o) =>
        flattenElements(master.children || []).some((el) => el.id === o.targetId)
      );

  const scale = instanceScaleOf(inst);
  const scaled = scale.x !== 1 || scale.y !== 1;
  const nextInst: InstanceElement = {
    ...inst,
    componentId: master.id,
    overrides,
    width: inst.sizeOverride ? inst.width : scaled ? round2(master.width * scale.x) : master.width,
    height: inst.sizeOverride ? inst.height : scaled ? round2(master.height * scale.y) : master.height
  };
  const sizing = swappedSizing(inst, previous, master);
  if (sizing) nextInst.sizing = sizing;
  else delete nextInst.sizing;

  const nextDoc = updateActivePageElements(
    doc,
    mapElements(page.children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...nextDoc, updatedAt: new Date().toISOString() };
}

export interface ComponentSwapOption {
  id: string;
  label: string;
  kind: "set" | "component";
  setId?: string;
  disabled?: boolean;
  refusal?: SwapRefusal;
}

function coordinatesOf(
  sets: ReturnType<typeof groupComponentSets>["sets"],
  componentId: string
): Record<string, string> {
  for (const set of sets) {
    const member = set.members.find((m) => m.id === componentId);
    if (member) return member.variantProperties ?? {};
  }
  return {};
}

export function componentSwapOptions(
  doc: DesignDocument,
  swapNodeId?: string,
  entries?: ComponentEntry[]
): ComponentSwapOption[] {
  const { sets, singles } = groupComponentSets(doc, entries ?? collectComponents(doc));
  const node = swapNodeId ? findNodeById(doc, swapNodeId) : null;
  const currentComponentId = node && node.type === "instance" ? (node as InstanceElement).componentId : null;
  const current = currentComponentId ? coordinatesOf(sets, currentComponentId) : {};

  const options: ComponentSwapOption[] = [
    ...sets.map((set) => {
      if (currentComponentId && set.members.some((m) => m.id === currentComponentId)) {
        return { id: currentComponentId, label: set.name, kind: "set" as const, setId: set.setId };
      }
      const shared: Record<string, string> = {};
      for (const property of set.properties) {
        if (property.property in current) shared[property.property] = current[property.property];
      }
      const member = findVariantMember(set, shared) ?? set.defaultMember;
      return { id: member.id, label: set.name, kind: "set" as const, setId: set.setId };
    }),
    ...singles.map((entry) => ({ id: entry.id, label: entry.name, kind: "component" as const }))
  ];
  if (!swapNodeId || !node || node.type !== "instance") return options;
  const ancestors = componentAncestors(doc, swapNodeId);
  const descendants = componentDescendants(doc, swapNodeId);
  return options.map((option) => {
    const refusal: SwapRefusal | null =
      option.id === currentComponentId
        ? "same-component"
        : ancestors.has(option.id)
        ? "contains-instance"
        : descendants.has(option.id)
        ? "inside-instance"
        : null;
    return refusal ? { ...option, disabled: true, refusal } : option;
  });
}

export interface SwapTarget {
  kind: "instance" | "nested";
  id: string;
}

export function findSwapTargetAtPoint(
  doc: DesignDocument,
  x: number,
  y: number
): SwapTarget | null {
  const enter = (el: DesignElement, ox: number, oy: number): SwapTarget | null => {
    if (el.type === "instance") {
      const inst = el as InstanceElement;
      const master = findMasterComponent(doc, inst.componentId);
      if (master) {
        const deeper = findIn(resolveInstanceChildren(inst, master), ox + inst.x, oy + inst.y);
        if (deeper) return deeper;
      }
      return { kind: isDerivedNode(el) ? "nested" : "instance", id: el.id };
    }
    return isContainer(el) && el.children?.length ? findIn(el.children, ox + el.x, oy + el.y) : null;
  };
  const findIn = (elements: DesignElement[], ox: number, oy: number): SwapTarget | null => {
    for (let i = elements.length - 1; i >= 0; i--) {
      const el = elements[i];
      if (el.type === "component") continue;
      const inside = x >= ox + el.x && x <= ox + el.x + el.width && y >= oy + el.y && y <= oy + el.y + el.height;
      if (!inside) continue;
      const target = enter(el, ox, oy);
      if (target) return target;
    }
    return null;
  };
  return findIn(getActivePage(doc).children || [], 0, 0);
}

function remapPathTail(
  doc: DesignDocument,
  tail: string,
  property: ComponentOverride["property"],
  previous: ComponentElement,
  next: ComponentElement
): string | null {
  const cut = tail.indexOf("/");
  const head = cut > 0 ? tail.slice(0, cut) : tail;
  const rest = cut > 0 ? tail.slice(cut + 1) : "";

  const oldNode = findElementById(previous.children || [], head);
  if (!oldNode) return null;
  const nextNode = counterpartIn(previous, next, oldNode);
  if (!nextNode) return null;
  if (!deepEqual(propertyValue(oldNode, property), propertyValue(nextNode, property))) return null;

  if (!rest) return nextNode.id;
  if (oldNode.type !== "instance" || nextNode.type !== "instance") return null;
  const oldMaster = findMasterComponent(doc, (oldNode as InstanceElement).componentId);
  const nextMaster = findMasterComponent(doc, (nextNode as InstanceElement).componentId);
  if (!oldMaster || !nextMaster) return null;
  const deeper = remapPathTail(doc, rest, property, oldMaster, nextMaster);
  return deeper === null ? null : `${nextNode.id}/${deeper}`;
}

function counterpartIn(
  previous: ComponentElement,
  next: ComponentElement,
  old: DesignElement
): DesignElement | undefined {
  return counterpart(old, namesByOccurrence(next.children || []), occurrencesByName(previous.children || []));
}

export function swapNestedInstance(
  doc: DesignDocument,
  nestedNodeId: string,
  nextComponentId: string
): DesignDocument | null {
  const selection = resolveInstanceSelection(doc, nestedNodeId);
  if (!selection || !selection.overridable || selection.node.type !== "instance") return null;
  if (swapRefusal(doc, nestedNodeId, nextComponentId)) return null;
  const nextMaster = findMasterComponent(doc, nextComponentId);
  if (!nextMaster) return null;

  const previousMaster = findMasterComponent(doc, (selection.node as InstanceElement).componentId);
  const withRemapped = previousMaster
    ? remapIntoNestedInstance(doc, selection.instance, selection.masterNodeId, previousMaster, nextMaster)
    : doc;

  return commitInstanceOverrides(withRemapped, [selection], (el) => ({
    ...el,
    componentId: nextComponentId
  }));
}

function remapIntoNestedInstance(
  doc: DesignDocument,
  instance: InstanceElement,
  nestedPath: string,
  previous: ComponentElement,
  next: ComponentElement
): DesignDocument {
  const prefix = `${nestedPath}/`;
  const overrides = instance.overrides || [];
  let changed = false;
  const remapped: ComponentOverride[] = [];
  for (const ov of overrides) {
    if (!ov.targetId.startsWith(prefix)) {
      remapped.push(ov);
      continue;
    }
    const tail = remapPathTail(doc, ov.targetId.slice(prefix.length), ov.property, previous, next);
    if (tail !== null) {
      remapped.push({ ...ov, targetId: `${prefix}${tail}` });
      if (`${prefix}${tail}` !== ov.targetId) changed = true;
    } else {
      changed = true;
    }
  }
  if (!changed) return doc;
  const nextDoc = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) =>
      el.id === instance.id ? { ...(el as InstanceElement), overrides: remapped } : el
    )
  );
  return nextDoc;
}
