import { Rect } from "./bounds";
import { DesignElement, ContainerElement, TextElement } from "../dsl/types";
import { subtreeBounds, worldSubtreeBounds } from "./element-bounds";
import { isSectionElement } from "./tree-query";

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

export function isViewportContained(inner: ViewportBox, outer: ViewportBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

const VIEWPORT_ZOOM_HYSTERESIS = 0.25;

export function stabilizeViewportBox(
  prev: ViewportBox | null,
  nextTight: ViewportBox,
  nextBuffered: ViewportBox,
  prevZoom: number,
  nextZoom: number
): ViewportBox {
  if (!prev) return nextBuffered;
  const zoomDelta = Math.abs(nextZoom - prevZoom) / Math.max(prevZoom, 1e-6);
  if (zoomDelta > VIEWPORT_ZOOM_HYSTERESIS) return nextBuffered;
  if (isViewportContained(nextTight, prev)) return prev;
  return nextBuffered;
}

interface CullTopology {
  ids: Set<string>;
  roots: DesignElement[];
  subtreeIds: Map<string, string[]>;
  worldBounds: Map<string, Rect> | null;
  sectionChildOwner: Map<string, { unitId: string; sections: string[] }>;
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

  const subtreeIds = new Map<string, string[]>();
  const sectionChildOwner = new Map<string, { unitId: string; sections: string[] }>();
  let hasSections = false;

  const collect = (el: DesignElement, out: string[]) => {
    out.push(el.id);
    for (const child of (el as ContainerElement).children || []) collect(child, out);
  };

  const indexCullUnit = (el: DesignElement, enclosingSections: string[]) => {
    const owned: string[] = [];
    collect(el, owned);
    subtreeIds.set(el.id, owned);

    if (isSectionElement(el)) {
      hasSections = true;
      const nextSections = [...enclosingSections, el.id];
      for (const child of (el as ContainerElement).children || []) {
        indexCullUnit(child, nextSections);
      }
      return;
    }

    if (enclosingSections.length > 0) {
      const owner = { unitId: el.id, sections: enclosingSections };
      for (const id of owned) sectionChildOwner.set(id, owner);
    }
  };

  for (const root of roots) indexCullUnit(root, []);

  const worldBounds = hasSections ? worldSubtreeBounds(roots) : null;
  const topology = { ids, roots, subtreeIds, worldBounds, sectionChildOwner, alwaysVisible };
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

  const addSubtree = (id: string) => {
    const owned = topology.subtreeIds.get(id);
    if (!owned) return;
    for (const memberId of owned) visible.add(memberId);
  };

  const visit = (el: DesignElement) => {
    if (selectedIds.has(el.id)) {
      addSubtree(el.id);
      return;
    }
    const box = topology.worldBounds?.get(el.id) ?? subtreeBounds(el);
    if (isSectionElement(el)) {
      if (isElementInViewport(box, viewportBox)) {
        visible.add(el.id);
        for (const child of (el as ContainerElement).children || []) visit(child);
      }
      return;
    }
    if (el.isMask === true || onPathOf(el) || isElementInViewport(box, viewportBox)) {
      addSubtree(el.id);
    }
  };

  for (const root of topology.roots) visit(root);

  for (const id of topology.alwaysVisible) visible.add(id);
  for (const id of selectedIds) {
    if (!topology.ids.has(id)) continue;
    visible.add(id);
    const owner = topology.sectionChildOwner.get(id);
    if (owner) {
      for (const sectionId of owner.sections) visible.add(sectionId);
      addSubtree(owner.unitId);
    }
  }
  return visible;
}

