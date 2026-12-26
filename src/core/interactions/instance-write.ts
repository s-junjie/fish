import { ComponentElement, ComponentOverride, DesignDocument, DesignElement, InstanceElement, Page, TextElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { OVERRIDABLE_PROPERTIES } from "../dsl/constants";
import { effectiveStrokes } from "../dsl/paint-stack";
import { deepEqual } from "../deep-equal";
import { relayoutDocumentTree } from "../compile";
import { isContainer, mapElements } from "../geometry/tree-ops";
import { findMasterComponent } from "./component-inventory";
import { instanceSizeResolver, resolveInstanceChildren } from "./instance-resolve";
import { emptyAsUndefined, isPlainRecord } from "./override-shape";


export interface InstanceSelection {
  instanceId: string;
  masterNodeId: string;
  instance: InstanceElement;
  master: ComponentElement;
  node: DesignElement;
  overridable: boolean;
}

const OVERRIDABLE_PROPS: readonly ComponentOverride["property"][] = OVERRIDABLE_PROPERTIES;

function findResolvedPath(
  doc: DesignDocument,
  el: DesignElement,
  id: string
): DesignElement[] | null {
  if (el.id === id) return [el];
  if (el.type === "instance") {
    const master = findMasterComponent(doc, (el as InstanceElement).componentId);
    if (master) {
      for (const child of resolveInstanceChildren(el as InstanceElement, master)) {
        const found = findResolvedPath(doc, child, id);
        if (found) return [el, ...found];
      }
    }
    return null;
  }
  if (isContainer(el)) {
    for (const child of el.children || []) {
      const found = findResolvedPath(doc, child, id);
      if (found) return [el, ...found];
    }
  }
  return null;
}

export function resolveInstanceSelection(
  doc: DesignDocument,
  derivedId: string
): InstanceSelection | null {
  const instances: InstanceElement[] = [];
  const collect = (els: DesignElement[]) => {
    for (const el of els) {
      if (el.type === "instance") instances.push(el as InstanceElement);
      if (isContainer(el)) collect(el.children || []);
    }
  };
  const pages: Page[] =
    doc.pages && doc.pages.length > 0 ? doc.pages : [{ id: "", name: "", canvas: doc.canvas, children: getActivePage(doc).children || [] }];
  for (const page of pages) collect(page.children || []);

  let owner: InstanceElement | null = null;
  for (const inst of instances) {
    if (!derivedId.startsWith(`${inst.id}_`)) continue;
    if (!owner || inst.id.length > owner.id.length) owner = inst;
  }
  if (!owner) return null;

  const master = findMasterComponent(doc, owner.componentId);
  if (!master) return null;

  let path: DesignElement[] | null = null;
  for (const child of resolveInstanceChildren(owner, master)) {
    const found = findResolvedPath(doc, child, derivedId);
    if (found) {
      path = [owner as DesignElement, ...found];
      break;
    }
  }
  const node = path && path.length > 0 ? path[path.length - 1] : null;
  if (!node) return null;

  const steps: string[] = [];
  for (let i = 1; i < path!.length; i++) {
    const id = path![i].__masterNodeId || "";
    if (i > 1 && path![i - 1].type === "instance") steps.push(id);
    else if (steps.length === 0) steps.push(id);
    else steps[steps.length - 1] = id;
  }
  return {
    instanceId: owner.id,
    masterNodeId: steps.join("/"),
    instance: owner,
    master,
    node,
    overridable: steps.length > 0 && steps.every((step) => step !== "")
  };
}

const BAG_PROPERTIES: ReadonlySet<ComponentOverride["property"]> = new Set([
  "style",
  "tokenBindings"
]);

export function setInstanceOverride(
  instance: InstanceElement,
  override: ComponentOverride
): InstanceElement {
  const currentOverrides = instance.overrides ? [...instance.overrides] : [];
  const idx = currentOverrides.findIndex(
    (o) => o.targetId === override.targetId && o.property === override.property
  );
  if (idx >= 0) {
    const previous = currentOverrides[idx];
    currentOverrides[idx] =
      BAG_PROPERTIES.has(override.property) &&
      isPlainRecord(previous.value) &&
      isPlainRecord(override.value)
        ? { ...previous, value: { ...previous.value, ...override.value } }
        : override;
  } else {
    currentOverrides.push(override);
  }
  return {
    ...instance,
    overrides: currentOverrides
  };
}

function diffOverridable(before: DesignElement, after: DesignElement): ComponentOverride[] {
  const out: ComponentOverride[] = [];
  for (const prop of OVERRIDABLE_PROPS) {
    if (prop === "style" || prop === "tokenBindings") {
      const a = ((before as any)[prop] || {}) as Record<string, unknown>;
      const b = ((after as any)[prop] || {}) as Record<string, unknown>;
      const delta: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!deepEqual(a[key], b[key])) delta[key] = b[key];
      }
      if (Object.keys(delta).length > 0) out.push({ targetId: "", property: prop, value: delta });
      continue;
    }
    if (prop === "spans") {
      const a = emptyAsUndefined((before as TextElement).spans);
      const b = emptyAsUndefined((after as TextElement).spans);
      if (deepEqual(a, b)) continue;
      out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    if (prop === "visible" || prop === "fillEnabled") {
      const a = (before as any)[prop] !== false;
      const b = (after as any)[prop] !== false;
      if (a !== b) out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    if (
      prop === "fillStyleId" ||
      prop === "strokeStyleId" ||
      prop === "textStyleId" ||
      prop === "effectStyleId"
    ) {
      const a = (before as any)[prop] ?? null;
      const b = (after as any)[prop] ?? null;
      if (a !== b) out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    if (prop === "overflow" || prop === "locked") {
      const a = (before as any)[prop];
      const b = (after as any)[prop];
      if (a !== b) out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    if (
      prop === "scrollX" ||
      prop === "scrollY" ||
      prop === "scrollBehavior"
    ) {
      const a = (before as any)[prop];
      const b = (after as any)[prop];
      if (a !== b) out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    if (prop === "interactions") {
      const a = (before as any).interactions;
      const b = (after as any).interactions;
      if (!a?.length && !b?.length) continue;
      if (deepEqual(a ?? [], b ?? [])) continue;
      out.push({ targetId: "", property: prop, value: b?.length ? b : [] });
      continue;
    }
    if (prop === "opacity") {
      const a = (before as { opacity?: number }).opacity ?? 1;
      const b = (after as { opacity?: number }).opacity ?? 1;
      if (a === b) continue;
      out.push({ targetId: "", property: prop, value: b });
      continue;
    }
    const a = prop === "strokes" ? effectiveStrokes(before) : (before as any)[prop];
    const b = prop === "strokes" ? effectiveStrokes(after) : (after as any)[prop];
    if (a == null && b == null) continue;
    if (a === b || deepEqual(a, b)) continue;
    out.push({ targetId: "", property: prop, value: b });
  }
  return out;
}

export function resolvedEditChangesNode(
  node: DesignElement,
  updater: (el: DesignElement) => DesignElement
): boolean {
  return !deepEqual(node, updater({ ...node }));
}

export function instanceOverridePatch(
  selections: readonly InstanceSelection[],
  updater: (el: DesignElement) => DesignElement
): (el: DesignElement) => DesignElement {
  const patches = new Map<string, ComponentOverride[]>();

  for (const sel of selections) {
    if (!sel.overridable) continue;
    const after = updater({ ...sel.node });
    const diffs = diffOverridable(sel.node, after);
    if (diffs.length === 0) continue;
    const list = patches.get(sel.instanceId) || [];
    for (const d of diffs) list.push({ ...d, targetId: sel.masterNodeId });
    patches.set(sel.instanceId, list);
  }
  if (patches.size === 0) return (el) => el;

  return (el) => {
    const list = el.type === "instance" ? patches.get(el.id) : undefined;
    if (!list) return el;
    let inst = el as InstanceElement;
    for (const ov of list) inst = setInstanceOverride(inst, ov);
    return inst;
  };
}

export function commitInstanceOverrides(
  doc: DesignDocument,
  selections: InstanceSelection[],
  updater: (el: DesignElement) => DesignElement
): DesignDocument | null {
  const patch = instanceOverridePatch(selections, updater);
  const elements = mapElements(getActivePage(doc).children, patch);
  if (elements === getActivePage(doc).children) return null;
  const withOverrides = updateActivePageElements(doc, elements);
  const laidOut = relayoutDocumentTree(
    getActivePage(withOverrides).children,
    instanceSizeResolver(withOverrides)
  );
  return {
    ...updateActivePageElements(withOverrides, laidOut),
    updatedAt: new Date().toISOString()
  };
}

