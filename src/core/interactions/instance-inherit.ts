import {
  ComponentElement,
  ContainerElement,
  CornerRadius,
  DesignElement,
  DesignDocument,
  Effect,
  ElementSizing,
  InstanceElement,
  Page,
  PaintStack,
  Overflow,
  Stroke
} from "../dsl/types";
import { flattenElements, isContainer } from "../geometry/tree-ops";
import { overflowFields, resolveOverflow } from "../dsl/overflow";
import { resolveAxis } from "../geometry/resolve-axis";
import { instanceScaleOf, scaleCornerRadius, scaleEffect, scaleStrokeWidth } from "../geometry/scale-geometry";
import { topLayer } from "../dsl/paint-stack";
import { layoutOf } from "../dsl/layout-flat";
import { syncDualStorage } from "./style-sync";
import type { StyleTables } from "./style-tables";

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function resolveInstanceTheme(
  inst: InstanceElement,
  master: ComponentElement | null | undefined,
  inheritedTheme: string
): string {
  return inst.themeMode || master?.themeMode || inheritedTheme;
}

export function resolveInstanceNumberMode(
  inst: InstanceElement,
  master: ComponentElement | null | undefined,
  inheritedNumberMode: string
): string {
  return inst.numberMode || master?.numberMode || inheritedNumberMode;
}

export interface InstanceBox {
  width: number;
  height: number;

  fills: PaintStack;

  fillsActive: boolean;
  strokes: Stroke[];
  borderRadius?: CornerRadius;
  borderRadiusY?: CornerRadius;
  cornerSmoothing?: number;
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
  scrollX?: number;
  scrollY?: number;
  effects: Effect[];

  fillStyleId?: string | null;
  strokeStyleId?: string | null;
  textStyleId?: string | null;
  effectStyleId?: string | null;
}

export function resolveInstanceBox(
  inst: InstanceElement,
  master: ComponentElement,

  size?: { width: number; height: number },

  options?: { theme?: string; numberMode?: string; tables?: StyleTables }
): InstanceBox {
  const fills = inst.fills !== undefined ? inst.fills : master.fills || [];

  const strokes: Stroke[] = inst.strokes ?? master.strokes ?? [];

  const scale = instanceScaleOf(inst);
  const k = Math.min(scale.x, scale.y);
  const scaledBox = k !== 1;

  const resolved: InstanceBox = {
    width: size?.width ?? inst.width ?? master.width,
    height: size?.height ?? inst.height ?? master.height,
    fills,
    fillsActive: inst.fillEnabled !== false,
    strokes:
      inst.strokes === undefined && scaledBox
        ? strokes.map((s) => scaleStrokeWidth(s, k))
        : strokes,
    borderRadius:
      inst.borderRadius !== undefined
        ? inst.borderRadius
        : scaledBox
          ? scaleCornerRadius(master.borderRadius, k)
          : master.borderRadius,
    borderRadiusY:
      inst.borderRadius !== undefined
        ? inst.borderRadiusY
        : scaledBox
          ? scaleCornerRadius(master.borderRadiusY, k)
          : master.borderRadiusY,
    cornerSmoothing:
      (inst as { cornerSmoothing?: number }).cornerSmoothing !== undefined
        ? (inst as { cornerSmoothing?: number }).cornerSmoothing
        : (master as { cornerSmoothing?: number }).cornerSmoothing,

    ...overflowFields(resolveOverflow(inst, master)),
    scrollX: inst.scrollX !== undefined ? inst.scrollX : 0,
    scrollY: inst.scrollY !== undefined ? inst.scrollY : 0,
    effects:
      inst.effects === undefined && scaledBox
        ? (master.effects || []).map((e) => scaleEffect(e, scale.x, scale.y, k))
        : inst.effects !== undefined
          ? inst.effects
          : master.effects || [],

    fillStyleId: inst.fillStyleId !== undefined ? inst.fillStyleId : master.fillStyleId,
    strokeStyleId: inst.strokeStyleId !== undefined ? inst.strokeStyleId : master.strokeStyleId,
    textStyleId: (inst as { textStyleId?: string | null }).textStyleId !== undefined
      ? (inst as { textStyleId?: string | null }).textStyleId
      : (master as { textStyleId?: string | null }).textStyleId,
    effectStyleId:
      inst.effectStyleId !== undefined ? inst.effectStyleId : master.effectStyleId
  };

  if (scaledBox) {
    if (inst.strokes === undefined) resolved.strokeStyleId = undefined;
    if (inst.effects === undefined) resolved.effectStyleId = undefined;
  }
  if (options?.theme && options.tables) {

    const synced = syncDualStorage(
      {
        ...master,
        ...resolved,
        themeMode: inst.themeMode ?? master.themeMode,
        numberMode: inst.numberMode ?? master.numberMode,
        children: []
      } as unknown as DesignElement,
      options.tables,
      options.theme,
      options.numberMode ?? options.theme
    );
    resolved.fills = synced.fills ?? [];
    resolved.strokes = synced.strokes ?? [];
    resolved.effects = synced.effects ?? [];
  }
  return resolved;
}

export function activeInstanceFills(box: InstanceBox): PaintStack {
  if (!box.fillsActive) return [];
  return box.fills.filter((f) => f && f.enabled !== false);
}

export function resolvedPaintStack(el: DesignElement, box: InstanceBox | null): PaintStack {
  if (el.type === "instance") {
    if (!box) return el.fills || [];
    return box.fillsActive ? box.fills : [];
  }
  return el.fills && el.fills.length > 0 ? el.fills : [];
}

export function propagateMasterSize(prev: DesignDocument, next: DesignDocument): DesignDocument {
  const resized = resizedComponents(prev, next);
  if (resized.size === 0) return next;

  const pages: Page[] = next.pages && next.pages.length > 0 ? next.pages : [];
  if (pages.length === 0) return next;

  let changed = false;
  const nextPages = pages.map((page) => {
    const elements = mapInstances(page.children || [], null, (inst, parent) => {
      if (inst.sizeOverride) return inst;
      const box = resized.get(inst.componentId);
      if (!box) return inst;

      const owns = (axis: "width" | "height") => Boolean(parent && layoutOf(parent)) && resolveAxis(inst, parent, axis) !== "fixed";

      const scale = instanceScaleOf(inst);
      const scaled = scale.x !== 1 || scale.y !== 1;
      const width = owns("width") ? inst.width : scaled ? round2(box.width * scale.x) : box.width;
      const height = owns("height") ? inst.height : scaled ? round2(box.height * scale.y) : box.height;
      const sizing = inheritedSizing(inst.sizing, box.sizing);
      if (width === inst.width && height === inst.height && sizing === inst.sizing) return inst;
      changed = true;
      return { ...inst, width, height, sizing };
    });
    return elements === page.children ? page : { ...page, children: elements };
  });
  if (!changed) return next;

  return { ...next, pages: nextPages };
}

function inheritedSizing(
  own: ElementSizing | undefined,
  master: ElementSizing | undefined
): ElementSizing | undefined {
  const merged: ElementSizing = { ...(master ?? {}) };
  if (own?.width !== undefined) merged.width = own.width;
  if (own?.height !== undefined) merged.height = own.height;
  if (merged.width === own?.width && merged.height === own?.height) return own;
  return merged.width === undefined && merged.height === undefined ? undefined : merged;
}

function mapInstances(
  elements: DesignElement[],
  parent: ContainerElement | null,
  fn: (inst: InstanceElement, parent: ContainerElement | null) => InstanceElement
): DesignElement[] {
  let changed = false;
  const out = elements.map((el) => {
    let next: DesignElement = el.type === "instance" ? fn(el as InstanceElement, parent) : el;
    if (isContainer(next)) {
      const children = (next as ContainerElement).children;
      if (children && children.length > 0) {
        const mapped = mapInstances(children, next as ContainerElement, fn);
        if (mapped !== children) next = { ...next, children: mapped } as DesignElement;
      }
    }
    if (next !== el) changed = true;
    return next;
  });
  return changed ? out : elements;
}

const pageComponentIndex = new WeakMap<Page, Map<string, ComponentElement>>();

function componentsOfPage(page: Page): Map<string, ComponentElement> {
  const hit = pageComponentIndex.get(page);
  if (hit) return hit;
  const index = new Map<string, ComponentElement>();
  for (const el of flattenElements(page.children || [])) {
    if (el.type === "component") index.set(el.id, el as ComponentElement);
  }
  pageComponentIndex.set(page, index);
  return index;
}

function resizedComponents(
  prev: DesignDocument,
  next: DesignDocument
): Map<string, { width: number; height: number; sizing?: ElementSizing }> {
  const before = new Map<string, ComponentElement>();
  for (const page of prev.pages ?? []) {
    for (const [id, el] of componentsOfPage(page)) before.set(id, el);
  }

  const out = new Map<string, { width: number; height: number; sizing?: ElementSizing }>();

  const untouched = new Set(prev.pages ?? []);
  for (const page of next.pages ?? []) {
    if (untouched.has(page)) continue;
    for (const [id, el] of componentsOfPage(page)) {
      const was = before.get(id);
      if (was && was.width === el.width && was.height === el.height && sameSizing(was.sizing, el.sizing)) continue;
      out.set(id, { width: el.width, height: el.height, sizing: el.sizing });
    }
  }
  return out;
}

function sameSizing(a: ElementSizing | undefined, b: ElementSizing | undefined): boolean {
  return a?.width === b?.width && a?.height === b?.height;
}
