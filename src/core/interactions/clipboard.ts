import {
  ContainerElement,
  DesignDocument,
  DesignElement,
  InstanceElement
} from "../dsl/types";
import { createId } from "../id";
import { isContainer, findElementById, findParentById, flattenElements, mapElements, computeParentOrigin } from "../geometry/tree-ops";
import { elementAABB } from "../geometry/element-bounds";
import type { Rect } from "../geometry/bounds";
import { relayoutDocumentTree } from "../../core/compile";
import { stripDerivedMarkers, resolveInstanceSelection, isStoredNode } from "./instance-resolve";
import { worldOriginOf } from "./component-swap";
import { layoutOf } from "../dsl/layout-flat";


function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function cloneWithNewIds(src: DesignElement): {
  clone: DesignElement;
  idMap: Map<string, string>;
} {
  const clone = deepClone(src);
  const idMap = new Map<string, string>();

  const reid = (node: DesignElement) => {
    const fresh = createId(node.type);
    idMap.set(node.id, fresh);
    node.id = fresh;
    if (isContainer(node)) (node.children || []).forEach(reid);
  };
  reid(clone);

  const remapLocalRefs = (node: DesignElement) => {
    const loose = node as unknown as Record<string, unknown>;
    const onPath = loose.onPath as { pathId?: string } | undefined;
    if (onPath && typeof onPath.pathId === "string" && idMap.has(onPath.pathId)) {
      loose.onPath = { ...onPath, pathId: idMap.get(onPath.pathId) };
    }
    if (node.type === "component" && typeof loose.setId === "string" && idMap.has(loose.setId)) {
      loose.setId = idMap.get(loose.setId);
    }
    if (isContainer(node)) (node.children || []).forEach(remapLocalRefs);
  };
  remapLocalRefs(clone);

  return { clone, idMap };
}

export function translateTreeInPlace(el: DesignElement, ddx: number, ddy: number): void {
  if (ddx === 0 && ddy === 0) return;
  el.x += ddx;
  el.y += ddy;
}

export function collectTopMostSelected(
  elements: DesignElement[],
  selectedIds: Set<string>
): DesignElement[] {
  const out: DesignElement[] = [];
  const walk = (list: DesignElement[]) => {
    for (const el of list) {
      if (selectedIds.has(el.id)) {
        out.push(el);
        continue;
      }
      if (isContainer(el)) walk(el.children || []);
    }
  };
  walk(elements);
  return out;
}

function asStoredCopyOf(doc: DesignDocument, node: DesignElement): DesignElement {
  const origin = worldOriginOf(doc, node);
  const stored = stripDerivedMarkers(node);
  return { ...stored, x: stored.x + origin.x, y: stored.y + origin.y };
}

export function collectCopySources(
  doc: DesignDocument,
  elements: DesignElement[],
  selectedIds: Set<string>
): DesignElement[] {
  const out = collectTopMostSelected(elements, selectedIds);
  for (const id of selectedIds) {
    if (isStoredNode(doc, id)) continue;
    const sel = resolveInstanceSelection(doc, id);
    if (!sel) continue;
    if (out.some((unit) => flattenElements([unit]).some((child) => child.id === sel.instance.id))) continue;
    out.push(asStoredCopyOf(doc, sel.node));
  }
  return out;
}

export function removeElements(elements: DesignElement[], ids: Set<string>): DesignElement[] {
  const walk = (list: DesignElement[]): DesignElement[] =>
    list
      .filter((el) => !ids.has(el.id))
      .map((el) => (isContainer(el) ? { ...el, children: walk(el.children || []) } : el));
  return walk(elements);
}

export function removeElementsWithRelayout(
  elements: DesignElement[],
  ids: Set<string>
): DesignElement[] {
  return relayoutDocumentTree(removeElements(elements, ids));
}

export type PastePlacement =
  | { kind: "into"; containerIds: string[] }
  | { kind: "beside-original" }
  | { kind: "onto-canvas" };

export interface ResolvePasteOptions {
  viewport?: Rect;
}

export function computeSourcesBounds(sources: readonly DesignElement[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const src of sources) {
    const box = elementAABB(src);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }

  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function containerLocalInnerBox(container: ContainerElement): Rect {
  const padding = layoutOf(container)?.padding;
  if (padding === undefined) {
    return { x: 0, y: 0, width: container.width, height: container.height };
  }
  const [top, right, bottom, left] =
    typeof padding === "number" ? [padding, padding, padding, padding] : padding;
  return {
    x: left,
    y: top,
    width: Math.max(0, container.width - left - right),
    height: Math.max(0, container.height - top - bottom)
  };
}

export function worldBoxOfContainer(
  elements: readonly DesignElement[],
  container: ContainerElement
): Rect {
  const origin = computeParentOrigin(elements as DesignElement[], container.id);
  return {
    x: origin.x + container.x,
    y: origin.y + container.y,
    width: container.width,
    height: container.height
  };
}

export function isRectNearViewport(rect: Rect, viewport: Rect): boolean {
  const gapX = Math.max(0, rect.x - (viewport.x + viewport.width), viewport.x - (rect.x + rect.width));
  const gapY = Math.max(0, rect.y - (viewport.y + viewport.height), viewport.y - (rect.y + rect.height));
  return gapX <= viewport.width * 0.5 && gapY <= viewport.height * 0.5;
}

export function visibleLocalBox(
  elements: readonly DesignElement[],
  container: ContainerElement,
  viewport?: Rect
): Rect {
  const inner = containerLocalInnerBox(container);
  if (!viewport) return inner;
  const origin = computeParentOrigin(elements as DesignElement[], container.id);
  const worldInner: Rect = {
    x: origin.x + container.x + inner.x,
    y: origin.y + container.y + inner.y,
    width: inner.width,
    height: inner.height
  };
  const visX = Math.max(worldInner.x, viewport.x);
  const visY = Math.max(worldInner.y, viewport.y);
  const visR = Math.min(worldInner.x + worldInner.width, viewport.x + viewport.width);
  const visB = Math.min(worldInner.y + worldInner.height, viewport.y + viewport.height);
  if (visR > visX && visB > visY) {
    return {
      x: visX - (origin.x + container.x),
      y: visY - (origin.y + container.y),
      width: visR - visX,
      height: visB - visY
    };
  }
  return inner;
}

export function offsetMatchingContainerAxes(
  sources: readonly DesignElement[],
  inner: Rect,
  centerTarget: Rect
): { x: number; y: number } {
  const bounds = computeSourcesBounds(sources);
  if (!bounds) return { x: 0, y: 0 };

  const fitsX = bounds.x + bounds.width > inner.x && bounds.x < inner.x + inner.width;
  const fitsY = bounds.y + bounds.height > inner.y && bounds.y < inner.y + inner.height;

  return {
    x: fitsX ? 0 : Math.round(centerTarget.x + centerTarget.width / 2 - (bounds.x + bounds.width / 2)),
    y: fitsY ? 0 : Math.round(centerTarget.y + centerTarget.height / 2 - (bounds.y + bounds.height / 2))
  };
}

export function resolvePastePlacement(
  elements: DesignElement[],
  sources: readonly DesignElement[],
  selectedIds: Iterable<string>,
  options?: ResolvePasteOptions
): PastePlacement {
  const selected = Array.from(new Set(selectedIds))
    .map((id) => findElementById(elements, id))
    .filter((el): el is DesignElement => Boolean(el));

  const selectedContainers = selected
    .filter((el): el is ContainerElement => isContainer(el) && !el.locked)
    .filter((el) => !sources.some((s) => s.id === el.id));

  if (selectedContainers.length > 0) {
    const eligible = options?.viewport
      ? selectedContainers.filter((c) => isRectNearViewport(worldBoxOfContainer(elements, c), options.viewport!))
      : selectedContainers;
    if (eligible.length > 0) {
      return { kind: "into", containerIds: eligible.map((el) => el.id) };
    }
    return { kind: "onto-canvas" };
  }

  if (selected.length === 0) return { kind: "onto-canvas" };

  const allAtPageRoot = sources.every((s) => !findParentById(elements, s.id));
  if (allAtPageRoot) return { kind: "beside-original" };

  const sourceParents = sources.map((s) => findParentById(elements, s.id));
  if (sourceParents.every((p): p is ContainerElement => Boolean(p && !p.locked))) {
    const parentIds = new Set(sourceParents.map((p) => p!.id));
    const sharesParentWithSelection = selected.some((el) => {
      const p = findParentById(elements, el.id);
      return Boolean(p && parentIds.has(p.id));
    });
    if (sharesParentWithSelection) return { kind: "beside-original" };
  }

  const siblingContainerIds: string[] = [];
  for (const el of selected) {
    if (sources.some((s) => s.id === el.id)) continue;
    const parent = findParentById(elements, el.id);
    if (!parent || !isContainer(parent) || parent.locked) continue;
    if (siblingContainerIds.includes(parent.id)) continue;
    if (options?.viewport && !isRectNearViewport(worldBoxOfContainer(elements, parent), options.viewport)) continue;
    siblingContainerIds.push(parent.id);
  }
  if (siblingContainerIds.length > 0) {
    return { kind: "into", containerIds: siblingContainerIds };
  }

  return { kind: "onto-canvas" };
}

export function offsetCenteringSourcesIn(
  sources: readonly DesignElement[],
  target: Rect
): { x: number; y: number } {
  const bounds = computeSourcesBounds(sources);
  if (!bounds) return { x: 0, y: 0 };
  return {
    x: Math.round(target.x + target.width / 2 - (bounds.x + bounds.width / 2)),
    y: Math.round(target.y + target.height / 2 - (bounds.y + bounds.height / 2))
  };
}

function cloneSources(
  sources: readonly DesignElement[],
  offset: { x: number; y: number }
): { byOriginalId: Map<string, DesignElement>; clones: DesignElement[]; newIds: string[] } {
  const byOriginalId = new Map<string, DesignElement>();
  const clones: DesignElement[] = [];
  const newIds: string[] = [];

  for (const src of sources) {
    if (src.type === "component") {
      const inst: InstanceElement = {
        id: createId("inst"),
        type: "instance",
        name: src.name,
        componentId: src.id,
        x: src.x + offset.x,
        y: src.y + offset.y,
        width: src.width,
        height: src.height,
        rotation: src.rotation ?? 0,
        opacity: src.opacity ?? 1,
        visible: src.visible ?? true,
        overrides: []
      };
      byOriginalId.set(src.id, inst);
      clones.push(inst);
      newIds.push(inst.id);
      continue;
    }
    const { clone, idMap } = cloneWithNewIds(src);
    translateTreeInPlace(clone, offset.x, offset.y);
    byOriginalId.set(src.id, clone);
    clones.push(clone);
    newIds.push(...idMap.values());
  }

  return { byOriginalId, clones, newIds };
}

function rootIdMapFor(
  sources: readonly DesignElement[],
  byOriginalId: Map<string, DesignElement>
): Map<string, string> {
  const rootIdBySource = new Map<string, string>();
  for (const src of sources) {
    const clone = byOriginalId.get(src.id);
    if (clone) rootIdBySource.set(src.id, clone.id);
  }
  return rootIdBySource;
}

export function insertClones(
  elements: DesignElement[],
  sources: DesignElement[],
  offset: { x: number; y: number } = { x: 0, y: 0 }
): { elements: DesignElement[]; newIds: string[]; rootIdBySource: Map<string, string> } {
  const { byOriginalId, clones, newIds } = cloneSources(sources, offset);

  const inserted = new Set<DesignElement>();
  const walk = (list: DesignElement[]): DesignElement[] => {
    const out: DesignElement[] = [];
    for (const el of list) {
      const next = isContainer(el) ? { ...el, children: walk(el.children || []) } : el;
      out.push(next);
      const clone = byOriginalId.get(el.id);
      if (clone) {
        out.push(clone);
        inserted.add(clone);
      }
    }
    return out;
  };

  let result = walk(elements);
  const leftovers = clones.filter((clone) => !inserted.has(clone));
  if (leftovers.length > 0) result = [...result, ...leftovers];

  return { elements: result, newIds, rootIdBySource: rootIdMapFor(sources, byOriginalId) };
}

export function insertClonesAtRoot(
  elements: DesignElement[],
  sources: DesignElement[],
  offset: { x: number; y: number } = { x: 0, y: 0 }
): { elements: DesignElement[]; newIds: string[]; rootIdBySource: Map<string, string> } {
  const { byOriginalId, clones, newIds } = cloneSources(sources, offset);
  return {
    elements: [...elements, ...clones],
    newIds,
    rootIdBySource: rootIdMapFor(sources, byOriginalId)
  };
}

export interface InsertIntoContainerOptions {
  viewport?: Rect;
}

export function insertClonesIntoContainer(
  elements: DesignElement[],
  sources: DesignElement[],
  targetContainerId: string,
  options?: InsertIntoContainerOptions
): { elements: DesignElement[]; newIds: string[]; rootIdBySource: Map<string, string> } {
  const target = findElementById(elements, targetContainerId);
  if (!target || !isContainer(target)) {
    return insertClones(elements, sources, { x: 20, y: 20 });
  }

  const clones: DesignElement[] = [];
  const newIds: string[] = [];
  const rootIdBySource = new Map<string, string>();

  for (const src of sources) {
    if (src.type === "component") {
      const inst: InstanceElement = {
        id: createId("inst"),
        type: "instance",
        name: src.name,
        componentId: src.id,
        x: src.x,
        y: src.y,
        width: src.width,
        height: src.height,
        rotation: src.rotation ?? 0,
        opacity: src.opacity ?? 1,
        visible: src.visible ?? true,
        overrides: []
      };
      clones.push(inst);
      newIds.push(inst.id);
      rootIdBySource.set(src.id, inst.id);
      continue;
    }
    const { clone, idMap } = cloneWithNewIds(src);
    clones.push(clone);
    newIds.push(...idMap.values());
    rootIdBySource.set(src.id, clone.id);
  }

  if (!layoutOf(target) && clones.length > 0) {
    const targetChildren = target.children || [];
    const wereAllChildren = sources.every((s) => targetChildren.some((c) => c.id === s.id));

    if (wereAllChildren) {
      for (const clone of clones) {
        translateTreeInPlace(clone, 20, 20);
      }
    } else {
      const inner = containerLocalInnerBox(target);
      const centerBox = visibleLocalBox(elements, target, options?.viewport);
      const delta = offsetMatchingContainerAxes(clones, inner, centerBox);
      for (const clone of clones) {
        translateTreeInPlace(clone, delta.x, delta.y);
      }
    }
  }

  const nextElements = mapElements(elements, (el) => {
    if (el.id === targetContainerId && isContainer(el)) {
      return {
        ...el,
        children: [...(el.children || []), ...clones]
      };
    }
    return el;
  });

  return { elements: nextElements, newIds, rootIdBySource };
}

export function insertVerbatim(
  elements: DesignElement[],
  sources: readonly DesignElement[],
  intoContainerId: string | null
): { elements: DesignElement[]; ids: string[] } {
  const ids = sources.map((s) => s.id);
  const moved = [...sources];

  if (!intoContainerId) {
    return { elements: [...elements, ...moved], ids };
  }
  const target = findElementById(elements, intoContainerId);
  if (!target || !isContainer(target)) {
    return { elements: [...elements, ...moved], ids };
  }
  return {
    elements: mapElements(elements, (el) =>
      el.id === intoContainerId && isContainer(el)
        ? { ...el, children: [...(el.children || []), ...moved] }
        : el
    ),
    ids
  };
}

export function idsAvailable(elements: DesignElement[], sources: readonly DesignElement[]): boolean {
  const taken = new Set(flattenElements(elements).map((el) => el.id));
  return sources.every((s) => !taken.has(s.id));
}
