import { ComponentElement, ComponentOverride, ContainerElement, DesignDocument, DesignElement, FrameElement, InstanceElement, Interaction, type Overflow, Paint, Stroke, TextElement, TextSpan } from "../dsl/types";
import { getActivePage } from "../dsl/document-ops";
import { isContainer, findElementById } from "../geometry/tree-ops";
import { resolveInstanceBox, resolveInstanceNumberMode, resolveInstanceTheme } from "./instance-inherit";
import { applyConstraintsToChildren } from "../geometry/constraints";
import { relayoutDocumentTree } from "../compile";
import { findMasterComponent } from "./component-inventory";
import { overridableFor } from "./override-audit";
import { layoutOf, withLayout } from "../dsl/layout-flat";
import { instanceScaleOf, scaleLayout, scaleSizingBounds, scaleSubtreeAbout } from "../geometry/scale-geometry";
import { syncDualStorage } from "./style-sync";
import { resolveChildSize } from "../layout/context";
import { textMeasureRevision } from "../geometry/text-measure";
import { emptyAsUndefined, isPlainRecord } from "./override-shape";
import type { ChildSizeResolver } from "../layout/box";
import type { StyleTables } from "./style-tables";

const round2 = (n: number): number => Math.round(n * 100) / 100;


export {
  commitInstanceOverrides,
  instanceOverridePatch,
  resolveInstanceSelection,
  resolvedEditChangesNode,
  setInstanceOverride
} from "./instance-write";
export type { InstanceSelection } from "./instance-write";

function cloneSubtreeWithDerivedIds(
  element: DesignElement,
  prefix: string,
  idMap: Map<string, string>,
  ownerId: string,
  chain: readonly string[]
): DesignElement {
  const derivedId = `${prefix}_${element.id}`;
  idMap.set(element.id, derivedId);

  if (isContainer(element)) {
    const clonedChildren = (element.children || []).map((child) =>
      cloneSubtreeWithDerivedIds(child, prefix, idMap, ownerId, chain)
    );
    return {
      ...element,
      id: derivedId,
      children: clonedChildren,
      __masterNodeId: element.id,
      __instanceId: ownerId,
      __masterChain: chain
    };
  }

  return {
    ...element,
    id: derivedId,
    __masterNodeId: element.id,
    __instanceId: ownerId,
    __masterChain: chain
  };
}

function applyNestedOverride(
  elements: DesignElement[],
  nestedId: string,
  ov: ComponentOverride
): boolean {
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.id === nestedId && el.type === "instance") {
      const inst = el as InstanceElement;
      elements[i] = { ...inst, overrides: [...(inst.overrides || []), ov] };
      return true;
    }
    if (isContainer(el) && el.children && applyNestedOverride(el.children, nestedId, ov)) {
      return true;
    }
  }
  return false;
}

function applyPreMaterializeOverrides(
  elements: DesignElement[],
  instance: InstanceElement,
  idMap: Map<string, string>
): void {
  for (const ov of instance.overrides || []) {
    if (!PRE_MATERIALIZE_PROPERTIES.has(ov.property)) continue;
    if (ov.targetId.indexOf("/") > 0) continue;
    applyPropertyToSubtree(elements, idMap.get(ov.targetId) || ov.targetId, ov.property, ov.value);
  }
}

export function stripDerivedMarkers(el: DesignElement): DesignElement {
  const copy: Record<string, unknown> = { ...el };
  delete copy.__instanceId;
  delete copy.__masterNodeId;
  delete copy.__masterChain;
  const node = copy as unknown as DesignElement;
  if (!isContainer(node)) return node;
  const children = (node as ContainerElement).children;
  return children && children.length > 0
    ? ({ ...node, children: children.map(stripDerivedMarkers) } as DesignElement)
    : node;
}

export function isStoredNode(doc: DesignDocument, id: string): boolean {
  return findElementById(getActivePage(doc).children, id) !== null;
}

export function hasStoredSelection(doc: DesignDocument, selectedIds: Iterable<string>): boolean {
  for (const id of selectedIds) if (isStoredNode(doc, id)) return true;
  return false;
}

function relinkOnPath(node: DesignElement, idMap: Map<string, string>): DesignElement {
  const onPath = (node as any).onPath;
  const next: DesignElement =
    onPath && typeof onPath.pathId === "string" && idMap.has(onPath.pathId)
      ? ({ ...node, onPath: { ...onPath, pathId: idMap.get(onPath.pathId)! } } as DesignElement)
      : node;
  if (isContainer(next)) {
    return { ...next, children: (next.children || []).map((c) => relinkOnPath(c, idMap)) };
  }
  return next;
}

export function resolveInstanceChildren(
  instance: InstanceElement,
  master: ComponentElement
): DesignElement[] {
  return resolveInstanceContent(instance, master).children;
}

export interface ResolvedInstanceContent {
  children: DesignElement[];
  width: number;
  height: number;
}

export interface InstanceResolveOptions {
  theme?: string;
  numberMode?: string;
  tables?: StyleTables;
}

interface ResolveSignature {
  width: number | undefined;
  height: number | undefined;
  sizing: InstanceElement["sizing"];
  sizeOverride: boolean | undefined;
  scaleX: number;
  scaleY: number;
  overrides: ComponentOverride[] | undefined;
  themeMode: string | undefined;
  numberMode: string | undefined;
  theme: string | undefined;
  inheritedNumberMode: string | undefined;
  tables: StyleTables | undefined;
  chain: readonly string[];
  measureRevision: number;
}

interface NestedSize {
  el: DesignElement;
  width: number;
  height: number;
}

interface ResolveEntry {
  signature: ResolveSignature;
  nested: NestedSize[];
  result: ResolvedInstanceContent;
}

const MAX_INSTANCE_DEPTH = 32;

const RESOLVE_CACHE_LIMIT = 64;
const resolvedByMaster = new WeakMap<ComponentElement, Map<string, ResolveEntry>>();

function sameSignature(a: ResolveSignature, b: ResolveSignature): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  if (a.sizing !== b.sizing || a.sizeOverride !== b.sizeOverride) return false;
  if (a.scaleX !== b.scaleX || a.scaleY !== b.scaleY) return false;
  if (a.overrides !== b.overrides) return false;
  if (a.themeMode !== b.themeMode || a.numberMode !== b.numberMode) return false;
  if (a.theme !== b.theme || a.inheritedNumberMode !== b.inheritedNumberMode) return false;
  if (a.tables?.tokens !== b.tables?.tokens || a.tables?.styles !== b.tables?.styles) return false;
  if (a.measureRevision !== b.measureRevision) return false;
  if (a.chain.length !== b.chain.length) return false;
  for (let i = 0; i < a.chain.length; i++) if (a.chain[i] !== b.chain[i]) return false;
  return true;
}

function ambientBox(el: DesignElement): { width: number; height: number } {
  return resolveChildSize()?.(el) ?? { width: el.width, height: el.height };
}

function nestedSizes(children: DesignElement[]): NestedSize[] {
  const out: NestedSize[] = [];
  const walk = (list: DesignElement[]) => {
    for (const el of list) {
      if (el.type === "instance") {
        const box = ambientBox(el);
        out.push({ el, width: box.width, height: box.height });
      }
      if (isContainer(el)) walk(el.children || []);
    }
  };
  walk(children);
  return out;
}

function nestedSizesHold(recorded: NestedSize[]): boolean {
  for (const row of recorded) {
    const box = ambientBox(row.el);
    if (box.width !== row.width || box.height !== row.height) return false;
  }
  return true;
}

export function resolveInstanceContent(
  instance: InstanceElement,
  master: ComponentElement,
  options?: InstanceResolveOptions
): ResolvedInstanceContent {
  const chain = (instance as { __masterChain?: readonly string[] }).__masterChain || [];
  if (chain.includes(master.id)) return { children: [], width: instance.width, height: instance.height };
  if (chain.length >= MAX_INSTANCE_DEPTH) return { children: [], width: instance.width, height: instance.height };
  const nextChain = [...chain, master.id];

  const scale = instanceScaleOf(instance);
  const signature: ResolveSignature = {
    width: instance.width,
    height: instance.height,
    sizing: instance.sizing,
    sizeOverride: instance.sizeOverride,
    scaleX: scale.x,
    scaleY: scale.y,
    overrides: instance.overrides,
    themeMode: instance.themeMode,
    numberMode: instance.numberMode,
    theme: options?.theme,
    inheritedNumberMode: options?.numberMode,
    tables: options?.tables,
    chain,
    measureRevision: textMeasureRevision()
  };
  const bucket = resolvedByMaster.get(master);
  const cached = bucket?.get(instance.id);
  if (cached && sameSignature(cached.signature, signature) && nestedSizesHold(cached.nested)) {
    return cached.result;
  }

  const idMap = new Map<string, string>();
  const cloned: DesignElement[] = (master.children || []).map((child) =>
    cloneSubtreeWithDerivedIds(child, instance.id, idMap, instance.id, nextChain)
  );
  const clonedChildren = cloned.map((child) => relinkOnPath(child, idMap));

  const box = resolveInstanceBox(instance, master);

  const theme = options?.theme ? resolveInstanceTheme(instance, master, options.theme) : undefined;
  const numberMode = options?.numberMode
    ? resolveInstanceNumberMode(instance, master, options.numberMode)
    : theme;
  const tables = options?.tables;
  const themed = (children: DesignElement[]): DesignElement[] =>
    theme && tables ? children.map((child) => syncDualStorage(child, tables, theme, numberMode)) : children;

  applyPreMaterializeOverrides(clonedChildren, instance, idMap);

  const themedChildren = themed(clonedChildren);

  const scaled = scale.x !== 1 || scale.y !== 1;
  const baseWidth = scaled ? round2(master.width * scale.x) : master.width;
  const baseHeight = scaled ? round2(master.height * scale.y) : master.height;
  const children = scaled
    ? themedChildren.map((child) => scaleSubtreeAbout(child, { x: 0, y: 0 }, scale.x, scale.y))
    : themedChildren;

  if (instance.overrides && instance.overrides.length > 0) {
    for (const ov of instance.overrides) {
      if (PRE_MATERIALIZE_PROPERTIES.has(ov.property)) continue;
      if (ov.targetId.indexOf("/") > 0) continue;
      applyPropertyToSubtree(children, idMap.get(ov.targetId) || ov.targetId, ov.property, ov.value);
    }
    for (const ov of instance.overrides) {
      const slash = ov.targetId.indexOf("/");
      if (slash <= 0) continue;
      const nestedId = idMap.get(ov.targetId.slice(0, slash)) || ov.targetId.slice(0, slash);
      applyNestedOverride(children, nestedId, {
        targetId: ov.targetId.slice(slash + 1),
        property: ov.property,
        value: ov.value
      });
    }
  }

  if (layoutOf(master)) {
    const sizing = instance.sizing ?? (instance.sizeOverride ? undefined : master.sizing);
    const synthetic: FrameElement = {
      ...(scaled ? withLayout(master, scaleLayout(layoutOf(master)!, scale.x, scale.y, Math.min(scale.x, scale.y))) : master),
      id: instance.id,
      type: "frame",
      x: instance.x,
      y: instance.y,
      width: box.width,
      height: box.height,
      sizing: scaled ? scaleSizingBounds(sizing, scale.x, scale.y) : sizing,
      children
    };
    const laid = relayoutDocumentTree([synthetic])[0] as FrameElement;
    return remember(master, instance.id, signature, {
      children: laid.children || [],
      width: laid.width,
      height: laid.height
    });
  }

  const constrained = applyConstraintsToChildren(
    children,
    { x: 0, y: 0, width: baseWidth, height: baseHeight },
    { x: 0, y: 0, width: box.width, height: box.height }
  );
  const settled = scaled ? relayoutDocumentTree(constrained) : constrained;
  return remember(master, instance.id, signature, {
    children: settled,
    width: box.width,
    height: box.height
  });
}

function remember(
  master: ComponentElement,
  instanceId: string,
  signature: ResolveSignature,
  result: ResolvedInstanceContent
): ResolvedInstanceContent {
  let bucket = resolvedByMaster.get(master);
  if (!bucket) {
    bucket = new Map();
    resolvedByMaster.set(master, bucket);
  }
  bucket.delete(instanceId);
  bucket.set(instanceId, { signature, nested: nestedSizes(result.children), result });
  if (bucket.size > RESOLVE_CACHE_LIMIT) {
    const oldest = bucket.keys().next().value;
    if (oldest !== undefined) bucket.delete(oldest);
  }
  return result;
}

const PRE_MATERIALIZE_PROPERTIES: ReadonlySet<ComponentOverride["property"]> = new Set([
  "themeMode",
  "numberMode",
  "tokenBindings"
]);

function mergedBag(current: unknown, delta: Record<string, unknown>): Record<string, unknown> | undefined {
  const merged: Record<string, unknown> = { ...(isPlainRecord(current) ? current : {}) };
  for (const [key, value] of Object.entries(delta)) {
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

export function instanceSizeResolver(doc: DesignDocument): ChildSizeResolver {
  return (el: DesignElement) => {
    if (el.type !== "instance") return null;
    const inst = el as InstanceElement;
    const master = findMasterComponent(doc, inst.componentId);
    if (!master) return null;
    const resolved = resolveInstanceContent(inst, master);
    return { width: resolved.width, height: resolved.height };
  };
}

export function applyPropertyToSubtree(
  elements: DesignElement[],
  targetId: string,
  property: ComponentOverride["property"],
  value: unknown
): boolean {
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.id === targetId) {
      if (!overridableFor(el).includes(property)) return false;
      const updated = { ...el } as any;
      let wrote = true;
      if (property === "content" && el.type === "text") {
        updated.content = String(value);
      } else if (property === "style" && el.type === "text") {
        updated.style = { ...((el as TextElement).style || {}), ...(value as object) };
      } else if (property === "spans" && el.type === "text") {
        const spans = emptyAsUndefined(
          Array.isArray(value) ? (JSON.parse(JSON.stringify(value)) as TextSpan[]) : undefined
        );
        if (spans) updated.spans = spans;
        else delete updated.spans;
      } else if (property === "tokenBindings") {
        updated.tokenBindings = mergedBag(el.tokenBindings, (value || {}) as Record<string, unknown>);
      } else if (property === "themeMode") {
        updated.themeMode =
          value === undefined || value === null || value === "" ? undefined : String(value);
      } else if (property === "numberMode") {
        updated.numberMode =
          value === undefined || value === null || value === "" ? undefined : String(value);
      } else if (
        property === "fillStyleId" ||
        property === "strokeStyleId" ||
        property === "textStyleId" ||
        property === "effectStyleId"
      ) {
        updated[property] = value ?? undefined;
      } else if (property === "fills") {
        updated.fills = value;
      } else if (property === "effects") {
        updated.effects = Array.isArray(value) ? value : undefined;
      } else if (property === "adjust") {
        updated.adjust = value;
      } else if (property === "borderRadius") {
        updated.borderRadius = value;
      } else if (property === "cornerSmoothing") {
        updated.cornerSmoothing = typeof value === "number" ? Math.min(1, Math.max(0, value)) : undefined;
      } else if (property === "blendMode") {
        updated.blendMode = value;
      } else if (property === "strokes") {
        const stack = Array.isArray(value)
          ? (value as Stroke[])
          : value
            ? [value as Stroke]
            : undefined;
        if (stack) updated.strokes = stack;
        else delete updated.strokes;
      } else if (property === "visible") {
        updated.visible = Boolean(value);
      } else if (property === "fillEnabled") {
        updated.fillEnabled = Boolean(value);
      } else if (property === "opacity") {
        if (value !== null && value !== undefined && value !== "") {
          const n = typeof value === "number" ? value : Number(value);
          if (Number.isFinite(n)) updated.opacity = Math.min(1, Math.max(0, n));
        }
      } else if (property === "overflow") {
        updated.overflow = value as Overflow;
        delete updated.overflowX;
        delete updated.overflowY;
      } else if (property === "scrollX") {
        updated.scrollX = Math.max(0, Number(value) || 0);
      } else if (property === "scrollY") {
        updated.scrollY = Math.max(0, Number(value) || 0);
      } else if (property === "scrollBehavior") {
        updated.scrollBehavior = value as any;
      } else if (property === "locked") {
        updated.locked = Boolean(value);
      } else if (property === "interactions") {
        updated.interactions =
          Array.isArray(value) && value.length > 0 ? (value as Interaction[]) : undefined;
      } else if (property === "componentId") {
        updated.componentId = String(value);
        delete updated.props;
        delete updated.overrides;
      } else if (property === "assetId") {
        const assetId = String(value);
        if (el.type === "video") {
          updated.assetId = assetId;
        } else {
          const layers = (updated.fills || []) as Paint[];
          updated.fills = layers.some((p) => p.type === "image")
            ? layers.map((p) => (p.type === "image" ? { ...p, assetId } : p))
            : [...layers, { type: "image", assetId, fit: "cover" }];
        }
      } else {
        wrote = false;
      }
      if (!wrote) return false;
      elements[i] = updated;
      return true;
    }
    if (isContainer(el) && el.children) {
      if (applyPropertyToSubtree(el.children, targetId, property, value)) {
        return true;
      }
    }
  }
  return false;
}
