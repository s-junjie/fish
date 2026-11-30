import { ComponentElement, ComponentOverride, DesignDocument, DesignElement, FrameElement, InstanceElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { deepEqual } from "../deep-equal";
import { resolveInstanceBox, resolveInstanceNumberMode, resolveInstanceTheme } from "./instance-inherit";
import {
  findElementById,
  insideComponent,
  mapElements,
  reparentSelectionIntoFrame
} from "../geometry/tree-ops";
import { placeHoistedMasters, stripInnerMasters } from "./component-hoist";
import { createId } from "../id";
import { findMasterComponent } from "./component-inventory";
import { resolveInstanceContent, stripDerivedMarkers } from "./instance-resolve";
import { instanceScaleOf, scaleLayout } from "../geometry/scale-geometry";
import { getActiveNumberMode, getActiveTheme } from "./mode-ops";
import { styleTables } from "./style-tables";
import { layoutOf, withLayout } from "../dsl/layout-flat";

const round2 = (n: number): number => Math.round(n * 100) / 100;


function buildComponentWrapper(el: DesignElement): FrameElement {
  return {
    id: createId("frame"),
    type: "frame",
    name: el.name || el.type,
    x: el.x,
    y: el.y,
    width: el.width,
    height: el.height,
    children: []
  };
}

export function createComponentFromElement(
  doc: DesignDocument,
  elementId: string
): { doc: DesignDocument; component: ComponentElement | null; hoisted: ComponentElement[] } {
  const activePage = getActivePage(doc);
  const target = findElementById(activePage.children, elementId);
  if (!target || insideComponent(activePage.children, target.id)) {
    return { doc, component: null, hoisted: [] };
  }

  const container: FrameElement =
    target.type === "frame" ? (target as FrameElement) : buildComponentWrapper(target);
  const tree =
    target.type === "frame"
      ? activePage.children
      : reparentSelectionIntoFrame(activePage.children, [target], container);

  const node = findElementById(tree, container.id) as FrameElement | null;
  if (!node) return { doc, component: null, hoisted: [] };

  const { children, hoisted } = stripInnerMasters(node.children || []);
  const component: ComponentElement = {
    ...node,
    children,
    type: "component",
    name: node.name ? node.name : `Component ${node.id}`
  };

  let updatedElements = mapElements(tree, (el) => (el.id === component.id ? component : el));
  if (hoisted.length > 0) {
    updatedElements = placeHoistedMasters(updatedElements, component, hoisted);
  }
  return {
    doc: {
      ...updateActivePageElements(doc, updatedElements),
      updatedAt: new Date().toISOString()
    },
    component,
    hoisted
  };
}

export function createInstanceFromComponent(
  doc: DesignDocument,
  componentId: string,
  position?: { x: number; y: number }
): { doc: DesignDocument; instance: InstanceElement | null } {
  const master = findMasterComponent(doc, componentId);
  if (!master) {
    return { doc, instance: null };
  }

  const instance: InstanceElement = {
    id: createId("inst"),
    type: "instance",
    name: master.name,
    componentId: master.id,
    x: position ? position.x : master.x + 40,
    y: position ? position.y : master.y + 40,
    width: master.width,
    height: master.height,
    sizing: master.sizing,
    rotation: master.rotation ?? 0,
    opacity: master.opacity ?? 1,
    visible: master.visible ?? true,
    overrides: []
  };

  const activePage = getActivePage(doc);
  return {
    doc: {
      ...updateActivePageElements(doc, [...activePage.children, instance]),
      updatedAt: new Date().toISOString()
    },
    instance
  };
}

const RESET_KEYS = [
  "fills",
  "strokes",
  "stroke",
  "effects",
  "overflow",
  "scrollX",
  "scrollY",
  "borderRadius",
  "fillEnabled",
  "fillStyleId",
  "strokeStyleId",
  "textStyleId",
  "effectStyleId",
  "sizing",
  "themeMode",
  "numberMode",
  "instanceScale"
] as const;

export function resetInstanceOverrides(
  instance: InstanceElement,
  master?: ComponentElement
): InstanceElement {
  const next: InstanceElement = { ...instance, overrides: [] };
  delete next.sizeOverride;
  if (master) {
    next.width = master.width;
    next.height = master.height;
  }
  for (const key of RESET_KEYS) {
    delete (next as unknown as Record<string, unknown>)[key];
  }
  return next;
}

export function removeInstanceOverrides(
  doc: DesignDocument,
  instanceId: string,
  masterNodeId: string
): DesignDocument | null {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return null;
  const inst = target as InstanceElement;
  const remaining = (inst.overrides || []).filter((o) => o.targetId !== masterNodeId);
  if (remaining.length === (inst.overrides || []).length) return null;
  const nextInst: InstanceElement = { ...inst, overrides: remaining };
  const next = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...next, updatedAt: new Date().toISOString() };
}

export function removeInstanceOverrideProperty(
  doc: DesignDocument,
  instanceId: string,
  masterNodeId: string,
  property: ComponentOverride["property"]
): DesignDocument | null {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return null;
  const inst = target as InstanceElement;
  const overrides = inst.overrides || [];
  const remaining = overrides.filter((o) => !(o.targetId === masterNodeId && o.property === property));
  if (remaining.length === overrides.length) return null;
  const nextInst: InstanceElement = { ...inst, overrides: remaining };
  const next = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...next, updatedAt: new Date().toISOString() };
}

export function resetInstance(doc: DesignDocument, instanceId: string): DesignDocument | null {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return null;
  const inst = target as InstanceElement;
  const master = findMasterComponent(doc, inst.componentId) ?? undefined;
  if (!hasAnythingToReset(inst, master)) return null;
  const nextInst = resetInstanceOverrides(inst, master);
  const next = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...next, updatedAt: new Date().toISOString() };
}

export function hasAnythingToReset(inst: InstanceElement, master?: ComponentElement): boolean {
  if ((inst.overrides?.length ?? 0) > 0) return true;
  if (inst.sizeOverride === true) return true;
  for (const key of RESET_KEYS) {
    if (key === "sizing") continue;
    if (ownFieldValue(inst, key) !== undefined) return true;
  }
  return inst.sizing !== undefined && !deepEqual(inst.sizing, master?.sizing);
}

function ownFieldValue(inst: InstanceElement, key: string): unknown {
  if (key === "overflow") return inst.overflow ?? inst.overflowX ?? inst.overflowY;
  return (inst as unknown as Record<string, unknown>)[key];
}

export type InstanceOwnField = "size" | "instanceScale" | (typeof RESET_KEYS)[number];

export function instanceOwnFields(inst: InstanceElement, master?: ComponentElement): InstanceOwnField[] {
  const out: InstanceOwnField[] = [];
  if (inst.sizeOverride === true) out.push("size");
  for (const key of RESET_KEYS) {
    if (key === "sizing") continue;
    if (ownFieldValue(inst, key) !== undefined) out.push(key);
  }
  if (inst.sizing !== undefined && !deepEqual(inst.sizing, master?.sizing)) out.push("sizing");
  return out;
}

export function resetInstanceField(
  doc: DesignDocument,
  instanceId: string,
  field: InstanceOwnField
): DesignDocument | null {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return null;
  const inst = target as InstanceElement;
  const master = findMasterComponent(doc, inst.componentId) ?? undefined;
  if (!instanceOwnFields(inst, master).includes(field)) return null;

  const nextInst: InstanceElement = { ...inst };
  if (field === "size") {
    delete nextInst.sizeOverride;
    if (master) {
      const scale = instanceScaleOf(inst);
      nextInst.width = round2(master.width * scale.x);
      nextInst.height = round2(master.height * scale.y);
    }
  } else if (field === "instanceScale") {
    delete (nextInst as { instanceScale?: unknown }).instanceScale;
    if (master && nextInst.sizeOverride !== true) {
      nextInst.width = master.width;
      nextInst.height = master.height;
    }
  } else {
    delete (nextInst as unknown as Record<string, unknown>)[field];
    if (field === "overflow") {
      delete nextInst.overflow;
      delete nextInst.overflowX;
      delete nextInst.overflowY;
    }
  }

  const next = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...next, updatedAt: new Date().toISOString() };
}

export function unlinkInstanceOverride(
  doc: DesignDocument,
  instanceId: string,
  masterNodeId: string,
  property: ComponentOverride["property"],
  value: unknown
): DesignDocument | null {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return null;
  const inst = target as InstanceElement;
  const overrides = inst.overrides || [];
  if (overrides.some((o) => o.targetId === masterNodeId && o.property === property)) return null;
  const nextInst: InstanceElement = {
    ...inst,
    overrides: [...overrides, { targetId: masterNodeId, property, value }]
  };
  const next = updateActivePageElements(
    doc,
    mapElements(getActivePage(doc).children, (el) => (el.id === instanceId ? nextInst : el))
  );
  return { ...next, updatedAt: new Date().toISOString() };
}

export function isInstancePropertyLinked(
  doc: DesignDocument,
  instanceId: string,
  masterNodeId: string,
  property: ComponentOverride["property"]
): boolean {
  const target = findElementById(getActivePage(doc).children, instanceId);
  if (!target || target.type !== "instance") return false;
  return (target as InstanceElement).overrides?.some(
    (o) => o.targetId === masterNodeId && o.property === property
  ) === true;
}

export function detachInstance(
  doc: DesignDocument,
  instanceId: string,
  masterComp?: ComponentElement
): { doc: DesignDocument; frame: FrameElement | null } {
  const activePage = getActivePage(doc);
  const target = findElementById(activePage.children, instanceId);
  if (!target || target.type !== "instance") {
    return { doc, frame: null };
  }

  const instance = target as InstanceElement;
  const master = masterComp || findMasterComponent(doc, instance.componentId);
  if (!master) {
    return { doc, frame: null };
  }

  const tables = styleTables(doc);
  const theme = resolveInstanceTheme(instance, master, getActiveTheme(doc));
  const resolvedNumberMode = resolveInstanceNumberMode(instance, master, getActiveNumberMode(doc));

  const clonedChildren = resolveInstanceContent(instance, master, {
    theme,
    numberMode: resolvedNumberMode,
    tables
  }).children.map(stripDerivedMarkers);
  const box = resolveInstanceBox(instance, master, undefined, {
    theme,
    numberMode: resolvedNumberMode,
    tables
  });
  const scale = instanceScaleOf(instance);
  const scaled = scale.x !== 1 || scale.y !== 1;
  const layout = layoutOf(master);
  const frameLayout =
    layout && scaled ? scaleLayout(layout, scale.x, scale.y, Math.min(scale.x, scale.y)) : layout;
  const themeMode = instance.themeMode ?? master.themeMode;
  const numberMode = instance.numberMode ?? master.numberMode;


  const frame: FrameElement = withLayout(
    {
      id: instance.id,
      type: "frame",
      name: instance.name || master.name,
      x: instance.x,
      y: instance.y,
      width: box.width,
      height: box.height,
      rotation: instance.rotation,
      opacity: instance.opacity,
      visible: instance.visible,
      fills: box.fills,
      strokes: box.strokes,
      ...(box.overflow ? { overflow: box.overflow } : {}),
      ...(box.overflowX ? { overflowX: box.overflowX } : {}),
      ...(box.overflowY ? { overflowY: box.overflowY } : {}),
      borderRadius: box.borderRadius,
      effects: box.effects,
      ...(themeMode ? { themeMode } : {}),
      ...(numberMode ? { numberMode } : {}),
      ...(instance.scrollX ? { scrollX: instance.scrollX } : {}),
      ...(instance.scrollY ? { scrollY: instance.scrollY } : {}),
      ...(instance.scrollBehavior ? { scrollBehavior: instance.scrollBehavior } : {}),
      ...(box.cornerSmoothing !== undefined ? { cornerSmoothing: box.cornerSmoothing } : {}),
      children: clonedChildren
    } as FrameElement,
    frameLayout
  );

  const updatedElements = mapElements(activePage.children, (el) => (el.id === instanceId ? frame : el));

  return {
    doc: {
      ...updateActivePageElements(doc, updatedElements),
      updatedAt: new Date().toISOString()
    },
    frame
  };
}
