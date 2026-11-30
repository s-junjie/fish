import { DesignElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-query";

export const MIN_PIXEL_ALIGN_ZOOM = 0.25;

function snapToZoomGrid(v: number, zoom: number): number {
  return Math.round(v * zoom) / zoom;
}

function markSubtree(root: DesignElement, out: Set<string>): void {
  out.add(root.id);
  for (const child of childrenOf(root)) markSubtree(child, out);
}

function collectExcluded(els: DesignElement[], out: Set<string>): Set<string> {
  for (const el of els) {
    if (el.type === "instance" || el.type === "component") {
      for (const child of childrenOf(el)) markSubtree(child, out);
    }
    collectExcluded(childrenOf(el), out);
  }
  return out;
}

interface SnapEntry {
  zoom: number;
  result: DesignElement;
}

const snappedByElement = new WeakMap<DesignElement, SnapEntry>();

function snapElement(el: DesignElement, zoom: number, excluded: Set<string>): DesignElement {
  const cached = snappedByElement.get(el);
  if (cached && cached.zoom === zoom) return cached.result;

  const ax = el.x;
  const ay = el.y;
  const nx = snapToZoomGrid(ax, zoom);
  const ny = snapToZoomGrid(ay, zoom);
  const x = nx;
  const y = ny;
  const keepSize = el.type === "text" || el.type === "instance";
  const width = keepSize ? el.width : snapToZoomGrid(ax + el.width, zoom) - nx;
  const height = keepSize ? el.height : snapToZoomGrid(ay + el.height, zoom) - ny;
  const moved = x !== el.x || y !== el.y || width !== el.width || height !== el.height;
  const children = childrenOf(el);
  let snappedChildren: DesignElement[] | null = null;
  if (
    children.length > 0 &&
    (el.type === "frame" || el.type === "component") &&
    !el.rotation &&
    !el.flipX &&
    !el.flipY
  ) {
    snappedChildren = snapList(children, zoom, excluded);
  }
  const result: DesignElement =
    moved || snappedChildren
      ? snappedChildren
        ? ({ ...el, x, y, width, height, children: snappedChildren } as DesignElement)
        : ({ ...el, x, y, width, height } as DesignElement)
      : el;
  snappedByElement.set(el, { zoom, result });
  return result;
}

function snapList(els: DesignElement[], zoom: number, excluded: Set<string>): DesignElement[] | null {
  let changed = false;
  const out: DesignElement[] = [];
  for (const el of els) {
    const next = excluded.has(el.id) ? el : snapElement(el, zoom, excluded);
    if (next !== el) changed = true;
    out.push(next);
  }
  return changed ? out : null;
}

interface AlignCache {
  zoom: number;
  result: DesignElement[];
}

const treeCache = new WeakMap<DesignElement[], AlignCache>();
const flatCache = new WeakMap<DesignElement[], AlignCache>();

export function alignTreeToDeviceGrid(elements: DesignElement[], zoom: number): DesignElement[] {
  if (!zoom || zoom === 1 || zoom < MIN_PIXEL_ALIGN_ZOOM || elements.length === 0) return elements;
  const hit = treeCache.get(elements);
  if (hit && hit.zoom === zoom) return hit.result;
  const aligned = snapList(elements, zoom, collectExcluded(elements, new Set())) ?? elements;
  treeCache.set(elements, { zoom, result: aligned });
  return aligned;
}

export function alignFlatToDeviceGrid(flat: DesignElement[], zoom: number): DesignElement[] {
  if (!zoom || zoom === 1 || zoom < MIN_PIXEL_ALIGN_ZOOM || flat.length === 0) return flat;
  const hit = flatCache.get(flat);
  if (hit && hit.zoom === zoom) return hit.result;
  const childIds = new Set<string>();
  for (const el of flat) for (const child of childrenOf(el)) childIds.add(child.id);
  const roots = flat.filter((el) => !childIds.has(el.id));
  const alignedRoots = snapList(roots, zoom, collectExcluded(flat, new Set()));
  let result = flat;
  if (alignedRoots) {
    const byId = new Map<string, DesignElement>();
    const collect = (el: DesignElement): void => {
      byId.set(el.id, el);
      for (const child of childrenOf(el)) collect(child);
    };
    for (const el of alignedRoots) collect(el);
    result = flat.map((el) => byId.get(el.id) ?? el);
  }
  flatCache.set(flat, { zoom, result });
  return result;
}

export interface StageAlignment {
  tree: DesignElement[];
  flat: DesignElement[];
}

interface StageCache {
  zoom: number;
  flat: DesignElement[];
  result: StageAlignment;
}

const stageCache = new WeakMap<DesignElement[], StageCache>();

export function alignStageToDeviceGrid(
  elements: DesignElement[],
  flat: DesignElement[],
  zoom: number
): StageAlignment {
  if (!zoom || zoom === 1 || zoom < MIN_PIXEL_ALIGN_ZOOM) return { tree: elements, flat };
  const hit = stageCache.get(elements);
  if (hit && hit.zoom === zoom && hit.flat === flat) return hit.result;

  const tree = alignTreeToDeviceGrid(elements, zoom);
  const result: StageAlignment =
    tree === elements ? { tree, flat } : { tree, flat: remapFlat(flat, tree) };
  stageCache.set(elements, { zoom, flat, result });
  return result;
}

function remapFlat(flat: DesignElement[], tree: DesignElement[]): DesignElement[] {
  const byId = new Map<string, DesignElement>();
  const collect = (el: DesignElement): void => {
    byId.set(el.id, el);
    for (const child of childrenOf(el)) collect(child);
  };
  for (const el of tree) collect(el);
  return flat.map((el) => byId.get(el.id) ?? el);
}
