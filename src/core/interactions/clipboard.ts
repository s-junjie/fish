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

export function resolvePastePlacement(
  elements: DesignElement[],
  sources: readonly DesignElement[],
  selectedIds: Iterable<string>
): PastePlacement {
  const selected = Array.from(new Set(selectedIds))
    .map((id) => findElementById(elements, id))
    .filter((el): el is DesignElement => Boolean(el));

  const containerIds = selected
    .filter((el): el is ContainerElement => isContainer(el) && !el.locked)
    .filter((el) => !sources.some((s) => s.id === el.id))
    .map((el) => el.id);

  if (containerIds.length > 0) return { kind: "into", containerIds };

  if (selected.length === 0) return { kind: "onto-canvas" };

  const allAtPageRoot = sources.every((s) => !findParentById(elements, s.id));
  return allAtPageRoot ? { kind: "beside-original" } : { kind: "onto-canvas" };
}

export function offsetCenteringSourcesIn(
  sources: readonly DesignElement[],
  target: Rect
): { x: number; y: number } {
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

  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return {
    x: Math.round(target.x + target.width / 2 - (minX + maxX) / 2),
    y: Math.round(target.y + target.height / 2 - (minY + maxY) / 2)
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
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const clone of clones) {
        const box = elementAABB(clone);
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.width);
        maxY = Math.max(maxY, box.y + box.height);
      }

      const completelyOutside = maxX <= 0 || minX >= target.width || maxY <= 0 || minY >= target.height;
      if (completelyOutside) {
        let targetBox: Rect = { x: 0, y: 0, width: target.width, height: target.height };
        if (options?.viewport) {
          const origin = computeParentOrigin(elements, target.id);
          const worldTarget: Rect = {
            x: origin.x + target.x,
            y: origin.y + target.y,
            width: target.width,
            height: target.height
          };
          const visX = Math.max(worldTarget.x, options.viewport.x);
          const visY = Math.max(worldTarget.y, options.viewport.y);
          const visR = Math.min(worldTarget.x + worldTarget.width, options.viewport.x + options.viewport.width);
          const visB = Math.min(worldTarget.y + worldTarget.height, options.viewport.y + options.viewport.height);
          if (visR > visX && visB > visY) {
            targetBox = {
              x: visX - worldTarget.x,
              y: visY - worldTarget.y,
              width: visR - visX,
              height: visB - visY
            };
          }
        }
        const delta = offsetCenteringSourcesIn(clones, targetBox);
        for (const clone of clones) {
          translateTreeInPlace(clone, delta.x, delta.y);
        }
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
