import { ContainerElement, DesignDocument, DesignElement } from "../dsl/types";
import { updateActivePageElements } from "../dsl/document-ops";
import { getActivePage } from "../dsl/document-ops";
import { relayoutDocumentTree } from "../compile";
import { instanceSizeResolver } from "./instance-size";
import { containerSizesAxis, resolveAxis } from "../geometry/resolve-axis";
import type { ResizeHandleType } from "../geometry/snap-guides";
import { scaleSubtreeByFactor } from "../geometry/scale-geometry";
import {
  computeParentOrigin,
  elementWorldAABB,
  findParentById,
  flattenElements,
  isContainer,
  mapElements
} from "../geometry/tree-ops";


const MIN_FACTOR = 0.01;
const MAX_FACTOR = 100;

export interface ScaleAnchor {
  x: number;
  y: number;
}

export const SCALE_ANCHORS: readonly ScaleAnchor[] = [
  { x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 0 },
  { x: 0, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 1, y: 0.5 },
  { x: 0, y: 1 }, { x: 0.5, y: 1 }, { x: 1, y: 1 }
];

export const DEFAULT_SCALE_ANCHOR: ScaleAnchor = { x: 0.5, y: 0.5 };

export const ANCHOR_FROM_HANDLE: Record<ResizeHandleType, ScaleAnchor> = {
  br: { x: 0, y: 0 },
  tr: { x: 0, y: 1 },
  bl: { x: 1, y: 0 },
  tl: { x: 1, y: 1 },
  mr: { x: 0, y: 0.5 },
  ml: { x: 1, y: 0.5 },
  bm: { x: 0.5, y: 0 },
  tm: { x: 0.5, y: 1 }
};

export type ScaleRefusal = "empty" | "locked" | "engine-sized" | "no-op";

export const SCALE_REFUSALS: Record<ScaleRefusal, string> = {
  empty: "scale.nothingSelected",
  locked: "scale.locked",
  "engine-sized": "scale.engineSized",
  "no-op": "scale.outOfRange"
};

export interface ScaleResult {
  doc: DesignDocument;
  changed: boolean;
  refusal?: ScaleRefusal;
}

export function normalizeScaleFactor(factor: number): number {
  if (!Number.isFinite(factor) || factor <= 0) return 1;
  return Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, factor));
}

function sanitizeFactor(factor: number): number {
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

function collectScaleTargets(elements: DesignElement[], selectedIds: Set<string>): Set<string> {
  const scale = new Set<string>();
  const walk = (list: DesignElement[], underSelected: boolean) => {
    for (const el of list) {
      const selected = selectedIds.has(el.id);
      if (selected && !underSelected && el.locked !== true) scale.add(el.id);
      if (isContainer(el)) walk(el.children || [], underSelected || selected);
    }
  };
  walk(elements, false);
  return scale;
}

export function scaleElements(
  elements: DesignElement[],
  selectedIds: Set<string>,
  factor: number,
  anchor: ScaleAnchor = TOP_LEFT
): DesignElement[] {
  return scaleElementsByFactor(elements, selectedIds, factor, factor, anchor);
}

const TOP_LEFT: ScaleAnchor = { x: 0, y: 0 };

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function scalableAxes(
  el: DesignElement,
  parent: ContainerElement | null
): { x: boolean; y: boolean } {
  const free = (axis: "width" | "height") =>
    resolveAxis(el, parent, axis) !== "fill" && !containerSizesAxis(el, parent, axis);
  return { x: free("width"), y: free("height") };
}

export function selectionScalableAxes(
  elements: DesignElement[],
  selectedIds: Set<string>
): { x: boolean; y: boolean } {
  let x = false;
  let y = false;
  for (const el of flattenElements(elements)) {
    if (!selectedIds.has(el.id)) continue;
    const axes = scalableAxes(el, findParentById(elements, el.id));
    if (axes.x) x = true;
    if (axes.y) y = true;
  }
  return { x, y };
}

function hasScalableAxis(elements: DesignElement[], el: DesignElement): boolean {
  const axes = scalableAxes(el, findParentById(elements, el.id));
  return axes.x || axes.y;
}

export function scaleElementsByFactor(
  elements: DesignElement[],
  selectedIds: Set<string>,
  sx: number,
  sy: number,
  anchor: ScaleAnchor
): DesignElement[] {
  if (sx === 1 && sy === 1) return elements;
  return applyScaleFactors(
    elements,
    selectedIds,
    normalizeScaleFactor(sx),
    normalizeScaleFactor(sy),
    anchor
  );
}

function applyScaleFactors(
  elements: DesignElement[],
  selectedIds: Set<string>,
  fx: number,
  fy: number,
  anchor: ScaleAnchor
): DesignElement[] {
  if (fx === 1 && fy === 1) return elements;
  const scale = collectScaleTargets(elements, selectedIds);
  if (scale.size === 0) return elements;
  const bounds = selectionWorldBounds(elements, scale);
  if (!bounds) return elements;
  const anchorWorld = {
    x: bounds.x + anchor.x * bounds.width,
    y: bounds.y + anchor.y * bounds.height
  };
  const sole = scale.size === 1 ? [...scale][0] : null;
  return mapElements(elements, (el) => {
    if (!scale.has(el.id)) return el;
    const axes = scalableAxes(el, findParentById(elements, el.id));
    const sized = scaleSubtreeByFactor(el, axes.x ? fx : 1, axes.y ? fy : 1, anchor, axes);
    if (sole === el.id && el.type !== "line") {
      const pinned = originHoldingAnchor(el, sized.width, sized.height, anchor);
      return { ...sized, x: pinned.x, y: pinned.y };
    }
    const origin = computeParentOrigin(elements, el.id);
    const worldX = origin.x + el.x;
    const worldY = origin.y + el.y;
    return {
      ...sized,
      x: round2(anchorWorld.x + (worldX - anchorWorld.x) * (axes.x ? fx : 1) - origin.x),
      y: round2(anchorWorld.y + (worldY - anchorWorld.y) * (axes.y ? fy : 1) - origin.y)
    };
  });
}

function originHoldingAnchor(
  el: DesignElement,
  width: number,
  height: number,
  anchor: ScaleAnchor
): { x: number; y: number } {
  const rad = ((el.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const flipX = el.flipX ? -1 : 1;
  const flipY = el.flipY ? -1 : 1;
  const turn = (dx: number, dy: number) => {
    const mx = dx * flipX;
    const my = dy * flipY;
    return { x: mx * cos - my * sin, y: mx * sin + my * cos };
  };
  const before = turn((anchor.x - 0.5) * el.width, (anchor.y - 0.5) * el.height);
  const after = turn((anchor.x - 0.5) * width, (anchor.y - 0.5) * height);
  return {
    x: round2(el.x + el.width / 2 + before.x - after.x - width / 2),
    y: round2(el.y + el.height / 2 + before.y - after.y - height / 2)
  };
}

export function scaleElementsToSize(
  elements: DesignElement[],
  selectedIds: Set<string>,
  box: { width: number; height: number },
  anchor: ScaleAnchor = DEFAULT_SCALE_ANCHOR
): DesignElement[] {
  const targets = collectScaleTargets(elements, selectedIds);
  if (targets.size === 0) return elements;
  const bounds = selectionWorldBounds(elements, targets);
  if (!bounds) return elements;
  const sole = targets.size === 1 ? flattenElements(elements).find((el) => targets.has(el.id)) : undefined;
  const sx = sole && sole.width > 0 ? box.width / sole.width : bounds.width > 0 ? box.width / bounds.width : 1;
  const sy = sole && sole.height > 0 ? box.height / sole.height : bounds.height > 0 ? box.height / bounds.height : 1;
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6) return elements;
  return applyScaleFactors(elements, selectedIds, sanitizeFactor(sx), sanitizeFactor(sy), anchor);
}

export function selectionWorldBounds(
  elements: DesignElement[],
  selectedIds: Set<string>
): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of flattenElements(elements)) {
    if (!selectedIds.has(el.id)) continue;
    const origin = computeParentOrigin(elements, el.id);
    const box = elementWorldAABB(el, origin.x, origin.y);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function scaleReadout(
  axes: { x: boolean; y: boolean } | null,
  reference: { width: number; height: number } | null,
  bounds: { width: number; height: number } | null
): { factor: number; uniform: boolean } {
  const widthFactor = reference && reference.width > 0 && bounds ? bounds.width / reference.width : 1;
  const heightFactor = reference && reference.height > 0 && bounds ? bounds.height / reference.height : 1;
  const factor = axes && !axes.x ? heightFactor : widthFactor;
  const uniform = !axes || !(axes.x && axes.y) || Math.abs(widthFactor - heightFactor) < 0.005;
  return { factor, uniform };
}

export function scaleSelectionInDocument(
  doc: DesignDocument,
  selectedIds: Set<string>,
  factor: number
): ScaleResult {
  return runScale(doc, selectedIds, (elements, ids) => scaleElements(elements, ids, factor));
}

export function scaleSelectionToSizeInDocument(
  doc: DesignDocument,
  selectedIds: Set<string>,
  box: { width: number; height: number },
  anchor: ScaleAnchor = DEFAULT_SCALE_ANCHOR
): ScaleResult {
  return runScale(doc, selectedIds, (elements, ids) => scaleElementsToSize(elements, ids, box, anchor));
}

function runScale(
  doc: DesignDocument,
  selectedIds: Set<string>,
  apply: (elements: DesignElement[], ids: Set<string>) => DesignElement[]
): ScaleResult {
  const elements = getActivePage(doc).children;
  const selected = flattenElements(elements).filter((el) => selectedIds.has(el.id));
  if (selected.length === 0) return { doc, changed: false, refusal: "empty" };
  if (selected.every((el) => el.locked === true)) return { doc, changed: false, refusal: "locked" };
  if (selected.every((el) => !hasScalableAxis(elements, el)))
    return { doc, changed: false, refusal: "engine-sized" };
  const next = apply(elements, selectedIds);
  if (next === elements) return { doc, changed: false, refusal: "no-op" };
  return { doc: updateActivePageElements(doc, next), changed: true };
}


export function settleScaledDocument(doc: DesignDocument): DesignDocument {
  return updateActivePageElements(
    doc,
    relayoutDocumentTree(getActivePage(doc).children, instanceSizeResolver(doc))
  );
}
