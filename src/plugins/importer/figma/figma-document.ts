
import type { ComponentElement, DesignElement, Overflow, Page, Paint } from "../../../core/dsl/types";
import { DEFAULT_CANVAS_BACKGROUND } from "../../_host";
import { mapFigmaNode, type NodeWalkState } from "./figma-node";
import { sanitizeElementId } from "../../_host";
import { figmaColor } from "./figma-paint";
import { FIGMA_PAGE_MARGIN, type FigmaFileResponse, type FigmaNode } from "./figma-types";
import { layoutOf, withLayout } from "../../_host";

const CANVAS_MIN_WIDTH = 1440;
const CANVAS_MIN_HEIGHT = 1024;

export function extractFigmaRoot(json: FigmaFileResponse | FigmaNode): FigmaNode {
  const file = json as FigmaFileResponse;
  if (file.document) return file.document;
  const nodes = (file as { nodes?: Record<string, { document: FigmaNode }> }).nodes;
  if (nodes && Object.keys(nodes).length > 0) return Object.values(nodes)[0].document;
  return json as FigmaNode;
}

interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function absoluteBounds(elements: DesignElement[], into: CanvasBounds, originX = 0, originY = 0): CanvasBounds {
  for (const el of elements) {
    if (el.visible === false) continue;
    const box = rotatedBounds(el, originX, originY);
    into.minX = Math.min(into.minX, box.x);
    into.minY = Math.min(into.minY, box.y);
    into.maxX = Math.max(into.maxX, box.x + box.width);
    into.maxY = Math.max(into.maxY, box.y + box.height);
    const children = (el as { children?: DesignElement[] }).children;
    if (children?.length) absoluteBounds(children, into, box.x, box.y);
  }
  return into;
}

function rotatedBounds(
  el: DesignElement,
  originX: number,
  originY: number
): { x: number; y: number; width: number; height: number } {
  const x = originX + el.x;
  const y = originY + el.y;
  const rotation = el.rotation ?? 0;
  if (!rotation) return { x, y, width: el.width, height: el.height };
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const width = el.width * cos + el.height * sin;
  const height = el.width * sin + el.height * cos;
  const centreX = x + el.width / 2;
  const centreY = y + el.height / 2;
  return { x: centreX - width / 2, y: centreY - height / 2, width, height };
}

export function shiftTree(elements: DesignElement[], dx: number, dy: number): DesignElement[] {
  return elements.map((el) => ({ ...el, x: round2(el.x + dx), y: round2(el.y + dy) } as DesignElement));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function canvasFor(width: number, height: number, background: string, presentBackdrop?: Paint): Page["canvas"] {
  return {
    width: Math.max(CANVAS_MIN_WIDTH, Math.ceil((width + FIGMA_PAGE_MARGIN) / 8) * 8),
    height: Math.max(CANVAS_MIN_HEIGHT, Math.ceil((height + FIGMA_PAGE_MARGIN) / 8) * 8),
    background: { type: "solid", color: background },
    ...(presentBackdrop ? { presentBackdrop } : {}),
    unit: "px"
  };
}

function canvasBackdrop(canvas: FigmaNode): Paint | undefined {
  const color = canvas.prototypeBackground;
  if (color && (color.a ?? 1) > 0) return { type: "solid", color: figmaColor(color) };
  const paints = canvas.prototypeBackgrounds;
  if (Array.isArray(paints)) {
    for (const p of paints) {
      if (p && p.type === "SOLID" && p.visible !== false && p.color) {
        const a = (p.color.a ?? 1) * (p.opacity ?? 1);
        if (a > 0) return { type: "solid", color: figmaColor(p.color, p.opacity ?? 1) };
      }
    }
  }
  return undefined;
}

function hasElementId(elements: readonly DesignElement[], id: string): boolean {
  for (const el of elements) {
    if (el.id === id) return true;
    const children = (el as { children?: DesignElement[] }).children;
    if (children?.length && hasElementId(children, id)) return true;
  }
  return false;
}

export interface BuiltPages {
  pages: Page[];
  activePageIndex: number;
  state: NodeWalkState;
}

export function buildFigmaPages(
  json: FigmaFileResponse | FigmaNode,
  state: NodeWalkState,
  maxElements: number
): BuiltPages {
  const root = extractFigmaRoot(json);
  const children = root.children ?? [];

  const canvases = children.length > 0 && children.every((c) => c.type === "CANVAS")
    ? children
    : [{ id: root.id, name: root.name, type: "CANVAS", children, backgroundColor: root.backgroundColor } as FigmaNode];

  const pages: Page[] = [];

  for (let i = 0; i < canvases.length; i++) {
    if (state.elementCount >= maxElements) break;
    const canvas = canvases[i];
    const elements = (canvas.children ?? [])
      .map((child) => mapFigmaNode(child, 0, 0, state))
      .filter((el): el is DesignElement => el !== null);

    const backdrop = canvasBackdrop(canvas);
    const bounds = absoluteBounds(elements, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
    if (!Number.isFinite(bounds.minX)) {
      pages.push({
        id: sanitizeElementId(canvas.id || `figma-page-${i + 1}`),
        name: canvas.name || `Page ${i + 1}`,
        canvas: canvasFor(0, 0, canvasBackground(canvas), backdrop),
        children: []
      });
      continue;
    }

    const dx = FIGMA_PAGE_MARGIN - bounds.minX;
    const dy = FIGMA_PAGE_MARGIN - bounds.minY;
    const shifted = shiftTree(elements, dx, dy);
    shiftMeasured(state.measured, dx, dy);

    const rawStart = canvas.flowStartingPoints?.[0]?.nodeId ?? canvas.prototypeStartNodeID ?? undefined;
    const resolvedStart = rawStart ? (state.prototype?.figmaIdToFishId.get(rawStart) ?? sanitizeElementId(rawStart)) : undefined;
    const startFrameId = resolvedStart && hasElementId(shifted, resolvedStart) ? resolvedStart : undefined;

    pages.push({
      id: sanitizeElementId(canvas.id || `figma-page-${i + 1}`),
      name: canvas.name || `Page ${i + 1}`,
      canvas: canvasFor(bounds.maxX + dx, bounds.maxY + dy, canvasBackground(canvas), backdrop),
      ...(startFrameId ? { startFrameId } : {}),
      children: shifted
    });
  }

  return { pages, activePageIndex: 0, state };
}

function shiftMeasured(measured: NodeWalkState["measured"], dx: number, dy: number): void {
  for (const [id, rect] of measured) {
    measured.set(id, { x: round2(rect.x + dx), y: round2(rect.y + dy), width: rect.width, height: rect.height });
  }
}

function canvasBackground(canvas: FigmaNode): string {
  const color = (canvas as { backgroundColor?: { r: number; g: number; b: number; a?: number } }).backgroundColor;
  if (!color || (color.a ?? 1) === 0) return DEFAULT_CANVAS_BACKGROUND;
  return figmaColor(color);
}


const INSTANCE_STRIPPED_ROOT_KEYS = new Set([
  "id",
  "name",
  "type",
  "x",
  "y",
  "rotation",
  "flipX",
  "flipY",
  "skewX",
  "skewY",
  "opacity",
  "visible",
  "blendMode",
  "isMask",
  "maskMode",
  "scrollBehavior",
  "sizing",
  "position",
  "align-self",
  "grid-area",
  "constraints",
  "interactions",
  "tokenBindings",
  "themeMode",
  "numberMode",
  "fillStyleId",
  "strokeStyleId",
  "effectStyleId",
  "metadata",
  "setId",
  "variantProperties"
]);

const INSTANCE_STRIPPED_CHILD_KEYS = new Set(["id", "name", "metadata", "interactions"]);

function canonicalizeNode(el: DesignElement, isRoot: boolean): Record<string, unknown> {
  const skip = isRoot ? INSTANCE_STRIPPED_ROOT_KEYS : INSTANCE_STRIPPED_CHILD_KEYS;
  const out: Record<string, unknown> = {};
  const record = el as unknown as Record<string, unknown>;
  for (const key of Object.keys(record).sort()) {
    if (skip.has(key)) continue;
    const val = record[key];
    if (val === undefined) continue;
    if (key === "children" && Array.isArray(val)) {
      out.children = (val as DesignElement[]).map((c) => canonicalizeNode(c, false));
    } else if (typeof val === "number") {
      out[key] = round2(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function instanceSignature(el: DesignElement): string {
  return JSON.stringify(canonicalizeNode(el, true));
}

function collectAllIds(elements: readonly DesignElement[], out: Set<string>): void {
  for (const el of elements) {
    out.add(el.id);
    const children = (el as { children?: DesignElement[] }).children;
    if (children?.length) collectAllIds(children, out);
  }
}

function mintDescendantId(masterId: string, oldId: string, usedIds: Set<string>): string {
  let candidate = `${masterId}__${oldId}`;
  let n = 1;
  while (usedIds.has(candidate)) {
    n += 1;
    candidate = `${masterId}__${oldId}_${n}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function mapPath(target: string, idMap: Map<string, string>): string {
  if (!target.includes("/")) return idMap.get(target) ?? target;
  return target
    .split("/")
    .map((step) => idMap.get(step) ?? step)
    .join("/");
}

function remapLocalRefs(elements: DesignElement[], idMap: Map<string, string>): void {
  for (const el of elements) {
    const loose = el as unknown as Record<string, unknown>;
    const onPath = loose.onPath as { pathId?: string } | undefined;
    if (onPath && typeof onPath.pathId === "string" && idMap.has(onPath.pathId)) {
      loose.onPath = { ...onPath, pathId: idMap.get(onPath.pathId)! };
    }
    if (Array.isArray(el.interactions) && el.interactions.length > 0) {
      let changed = false;
      const mapped = el.interactions.map((item) => {
        const nextFrame = item.frame && idMap.has(item.frame) ? idMap.get(item.frame)! : item.frame;
        const nextTarget = item.target && idMap.has(item.target) ? idMap.get(item.target)! : item.target;
        if (nextFrame === item.frame && nextTarget === item.target) return item;
        changed = true;
        return {
          ...item,
          ...(nextFrame !== undefined ? { frame: nextFrame } : {}),
          ...(nextTarget !== undefined ? { target: nextTarget } : {})
        };
      });
      if (changed) el.interactions = mapped;
    }
    if (el.type === "instance" && Array.isArray((el as { overrides?: Array<{ targetId: string }> }).overrides)) {
      const inst = el as { overrides: Array<{ targetId: string }> };
      inst.overrides = inst.overrides.map((o) => {
        const targetId = mapPath(o.targetId, idMap);
        return targetId === o.targetId ? o : { ...o, targetId };
      });
    }
    if (el.type === "component" && typeof loose.setId === "string" && idMap.has(loose.setId)) {
      loose.setId = idMap.get(loose.setId);
    }
    const children = (el as { children?: DesignElement[] }).children;
    if (children?.length) remapLocalRefs(children, idMap);
  }
}

function cloneTreeWithFreshIds(elements: DesignElement[], masterId: string, usedIds: Set<string>): DesignElement[] {
  const localMap = new Map<string, string>();
  const clone = (list: DesignElement[]): DesignElement[] =>
    list.map((el) => {
      const freshId = mintDescendantId(masterId, el.id, usedIds);
      localMap.set(el.id, freshId);
      const next = { ...el, id: freshId };
      const children = (el as { children?: DesignElement[] }).children;
      if (children) (next as { children: DesignElement[] }).children = clone(children);
      return next;
    });
  const cloned = clone(elements);
  remapLocalRefs(cloned, localMap);
  return cloned;
}

function collectInstanceFrames(elements: DesignElement[], out: DesignElement[] = []): DesignElement[] {
  for (const el of elements) {
    const id = (el.metadata as { figmaComponentId?: string } | undefined)?.figmaComponentId;
    if (el.type === "frame" && id) out.push(el);
    const children = (el as { children?: DesignElement[] }).children;
    if (children) collectInstanceFrames(children, out);
  }
  return out;
}

const INSTANCE_CARRIED_KEYS = [
  "rotation",
  "flipX",
  "flipY",
  "skewX",
  "skewY",
  "opacity",
  "visible",
  "borderRadius",
  "cornerSmoothing",
  "blendMode",
  "isMask",
  "maskMode",
  "scrollBehavior",
  "overflow",
  "overflowX",
  "overflowY",
  "sizing",
  "position",
  "align-self",
  "grid-area",
  "constraints",
  "interactions",
  "tokenBindings",
  "themeMode",
  "numberMode",
  "fillStyleId",
  "strokeStyleId",
  "effectStyleId",
  "metadata"
] as const;

function collectExistingMasters(elements: readonly DesignElement[], out: Map<string, ComponentElement>): void {
  for (const el of elements) {
    if (el.type === "component") out.set(el.id, el as ComponentElement);
    const children = (el as { children?: DesignElement[] }).children;
    if (children?.length) collectExistingMasters(children, out);
  }
}

export function promoteFigmaInstances(pages: Page[]): Page[] {
  const instances: DesignElement[] = [];
  const existingMasters = new Map<string, ComponentElement>();
  for (const page of pages) {
    instances.push(...collectInstanceFrames(page.children));
    collectExistingMasters(page.children, existingMasters);
  }

  const masters: DesignElement[] = [];
  const masterByInstanceId = new Map<string, string>();
  const usedIds = new Set<string>();
  for (const page of pages) collectAllIds(page.children, usedIds);

  const groups = new Map<string, Map<string, DesignElement[]>>();
  for (const instance of instances) {
    const componentId = (instance.metadata as { figmaComponentId?: string }).figmaComponentId ?? "";
    if (!componentId) continue;
    const signature = instanceSignature(instance);
    if (!groups.has(componentId)) groups.set(componentId, new Map());
    const bySignature = groups.get(componentId)!;
    if (!bySignature.has(signature)) bySignature.set(signature, []);
    bySignature.get(signature)!.push(instance);
  }

  let mx = FIGMA_PAGE_MARGIN;
  let my = FIGMA_PAGE_MARGIN;
  let rowHeight = 0;

  for (const [componentId, bySignature] of groups) {
    const realMaster = existingMasters.get(componentId);
    const realSig = realMaster ? instanceSignature(realMaster) : undefined;
    let variant = 0;
    for (const signature of [...bySignature.keys()].sort()) {
      const list = bySignature.get(signature)!;
      if (realMaster && realSig === signature) {
        for (const instance of list) masterByInstanceId.set(instance.id, realMaster.id);
        continue;
      }
      const sample = list[0];
      let masterId = `cmp_${componentId}${bySignature.size > 1 ? `_v${variant}` : ""}`;
      while (usedIds.has(masterId)) masterId = `${masterId}_${variant}`;
      usedIds.add(masterId);
      variant += 1;

      if (mx + sample.width > 2400) {
        mx = FIGMA_PAGE_MARGIN;
        my += rowHeight + FIGMA_PAGE_MARGIN;
        rowHeight = 0;
      }

      masters.push(
        withLayout(
          {
            id: masterId,
            type: "component",
            name: sample.name || "Component",
            x: round2(mx),
            y: round2(my),
            width: sample.width,
            height: sample.height,
            fills: sample.fills,
            strokes: sample.strokes,
            effects: sample.effects,
            ...((sample as { overflow?: Overflow }).overflow
              ? { overflow: (sample as { overflow?: Overflow }).overflow }
              : {}),
            borderRadius: (sample as { borderRadius?: number | [number, number, number, number] }).borderRadius,
            metadata: { figmaComponentId: componentId },
            children: cloneTreeWithFreshIds((sample as { children?: DesignElement[] }).children ?? [], masterId, usedIds)
          } as ComponentElement,
          layoutOf(sample)
        )
      );

      for (const instance of list) masterByInstanceId.set(instance.id, masterId);
      mx += sample.width + FIGMA_PAGE_MARGIN;
      rowHeight = Math.max(rowHeight, sample.height);
    }
  }

  if (masterByInstanceId.size === 0) return pages;

  const replaceIn = (elements: DesignElement[]): void => {
    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const masterId = masterByInstanceId.get(el.id);
      if (masterId && el.type === "frame") {
        const next: Record<string, unknown> = {
          id: el.id,
          type: "instance",
          name: el.name,
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          componentId: masterId,
          overrides: []
        };
        const source = el as unknown as Record<string, unknown>;
        for (const key of INSTANCE_CARRIED_KEYS) {
          if (source[key] !== undefined) next[key] = source[key];
        }
        elements[i] = next as unknown as DesignElement;
      } else {
        const children = (el as { children?: DesignElement[] }).children;
        if (children) replaceIn(children);
      }
    }
  };

  for (const page of pages) replaceIn(page.children);

  if (masters.length === 0) return pages;

  let maxX = 0;
  let maxY = 0;
  for (const master of masters) {
    maxX = Math.max(maxX, master.x + master.width);
    maxY = Math.max(maxY, master.y + master.height);
  }

  return [
    ...pages,
    {
      id: `figma-components-${pages.length}`,
      name: "❖ Components (imported)",
      canvas: canvasFor(maxX, maxY, DEFAULT_CANVAS_BACKGROUND),
      children: masters
    }
  ];
}