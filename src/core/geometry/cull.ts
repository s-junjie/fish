import { Rect } from "./bounds";
import { DesignElement, ContainerElement, TextElement } from "../dsl/types";
import { subtreeBounds } from "./element-bounds";

export interface ViewportBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function calculateVisibleViewport(
  pan: { x: number; y: number },
  zoom: number,
  containerWidth: number,
  containerHeight: number,
  bufferPx = 200
): ViewportBox {
  const buffer = bufferPx / zoom;
  const x = -pan.x / zoom - buffer;
  const y = -pan.y / zoom - buffer;
  const width = containerWidth / zoom + buffer * 2;
  const height = containerHeight / zoom + buffer * 2;

  return { x, y, width, height };
}

export function isElementInViewport(elBox: Rect, vp: ViewportBox): boolean {
  return !(
    elBox.x + elBox.width < vp.x ||
    elBox.x > vp.x + vp.width ||
    elBox.y + elBox.height < vp.y ||
    elBox.y > vp.y + vp.height
  );
}

export function areViewportBoxesEqual(
  a: ViewportBox | null | undefined,
  b: ViewportBox | null | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

interface CullTopology {
  ids: Set<string>;
  roots: DesignElement[];
  byRoot: Map<string, string[]>;
  alwaysVisible: string[];
}

const topologyCache = new WeakMap<DesignElement[], CullTopology>();

function onPathOf(el: DesignElement): boolean {
  return Boolean((el as TextElement).onPath?.pathId);
}

function topologyOf(allElements: DesignElement[]): CullTopology {
  const hit = topologyCache.get(allElements);
  if (hit) return hit;

  const ids = new Set<string>();
  const childIds = new Set<string>();
  const alwaysVisible: string[] = [];
  for (const el of allElements) {
    ids.add(el.id);
    if (el.isMask === true || onPathOf(el)) alwaysVisible.push(el.id);
    for (const child of (el as ContainerElement).children || []) childIds.add(child.id);
  }
  const roots = allElements.filter((el) => !childIds.has(el.id));

  const byRoot = new Map<string, string[]>();
  const collect = (el: DesignElement, out: string[]) => {
    out.push(el.id);
    for (const child of (el as ContainerElement).children || []) collect(child, out);
  };
  for (const root of roots) {
    const owned: string[] = [];
    collect(root, owned);
    byRoot.set(root.id, owned);
  }

  const topology = { ids, roots, byRoot, alwaysVisible };
  topologyCache.set(allElements, topology);
  return topology;
}

export function computeVisibleElementIds(
  allElements: DesignElement[],
  viewportBox: ViewportBox | null | undefined,
  selectedIds: Set<string>
): Set<string> {
  if (!viewportBox) return new Set(allElements.map((el) => el.id));

  const topology = topologyOf(allElements);
  const visible = new Set<string>();

  for (const root of topology.roots) {
    if (
      selectedIds.has(root.id) ||
      root.isMask === true ||
      onPathOf(root) ||
      isElementInViewport(subtreeBounds(root), viewportBox)
    ) {
      for (const id of topology.byRoot.get(root.id)!) visible.add(id);
    }
  }

  for (const id of topology.alwaysVisible) visible.add(id);
  for (const id of selectedIds) {
    if (topology.ids.has(id)) visible.add(id);
  }
  return visible;
}

