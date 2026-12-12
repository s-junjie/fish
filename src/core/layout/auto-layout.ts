import { AutoLayoutFields, DesignElement, ContainerElement } from "../dsl/types";
import { layoutOf, isInFlow } from "../dsl/layout-flat";
import { isContainer } from "../geometry/tree-ops";
import { syncBooleanBounds } from "../geometry/boolean-compile";
import { ChildSizeResolver, clampAxis, clampFixedBox, hugsAxis, resolveContentInsets } from "./box";
import { fitComponentSet } from "./component-set";
import { resolveChildSize } from "./context";
import { syncTextSizing } from "./text-sizing";
import { syncInstanceSizing } from "./instance-sizing";
import { applyFlexLayout } from "./flex-layout";
import { applyGridLayout, gridCellWidth, gridColumnCount } from "./grid-layout";
import {
  syncChildrenBorderRadius,
  syncContainerDynamicChildren,
  syncElementBorderRadius
} from "./dynamic-sizing";

function measureTreeBottomUp(
  elements: DesignElement[],
  resolveChild?: ChildSizeResolver,
  parentHasLayout = false
): DesignElement[] {
  let changed = false;
  const next = elements.map((item) => {
    let current = syncElementBorderRadius(clampFixedBox(item, parentHasLayout));
    if (isContainer(current) && current.children) {
      if (current.type === "boolean") {
        const nextChildren = measureTreeBottomUp(current.children, resolveChild, false);
        const withChildren = nextChildren === current.children ? current : { ...current, children: nextChildren };
        const updated = syncBooleanBounds(withChildren);
        if (updated !== item) changed = true;
        return updated;
      }
      const ownLayout = Boolean(layoutOf(current as AutoLayoutFields));
      const synced = syncContainerDynamicChildren(current, ownLayout);
      const nextChildren = measureTreeBottomUp(synced.children, resolveChild, ownLayout);
      let updated: ContainerElement = nextChildren === synced.children ? synced : { ...synced, children: nextChildren };
      if (ownLayout) {
        updated = syncElementBorderRadius(applyPreparedAutoLayout(updated, resolveChild)) as ContainerElement;
      } else if (updated.type === "componentSet") {
        updated = fitComponentSet(updated);
      }
      if (updated !== item) changed = true;
      return updated;
    }
    if (current !== item) changed = true;
    return current;
  });
  return changed ? next : elements;
}

function positionTreeTopDown(
  elements: DesignElement[],
  resolveChild?: ChildSizeResolver,
  parentHasLayout = false
): DesignElement[] {
  let changed = false;
  const next = elements.map((item) => {
    const bounded = syncElementBorderRadius(clampFixedBox(item, parentHasLayout));
    if (isContainer(bounded) && bounded.children) {
      if (bounded.type === "boolean") {
        const nextChildren = positionTreeTopDown(bounded.children, resolveChild, false);
        const withChildren = nextChildren === bounded.children ? bounded : { ...bounded, children: nextChildren };
        const updated = syncBooleanBounds(withChildren);
        if (updated !== item) changed = true;
        return updated;
      }
      const ownLayout = Boolean(layoutOf(bounded as AutoLayoutFields));
      const synced = syncContainerDynamicChildren(bounded, ownLayout);
      const current = ownLayout ? applyPreparedAutoLayout(synced, resolveChild) : synced;
      const nextChildren = positionTreeTopDown(current.children, resolveChild, ownLayout);
      const updated = current === bounded && nextChildren === current.children
        ? bounded
        : { ...current, children: nextChildren };
      if (updated !== item) changed = true;
      return updated;
    }
    if (bounded !== item) changed = true;
    return bounded;
  });
  return changed ? next : elements;
}

export function relayoutDocumentTree(
  elements: DesignElement[],
  resolveChild?: ChildSizeResolver
): DesignElement[] {
  const childSize = resolveChildSize(resolveChild);
  let current = elements;
  for (let pass = 0; pass < 4; pass++) {
    const measured = measureTreeBottomUp(current, childSize);
    const positioned = positionTreeTopDown(measured, childSize);
    current = positioned;
    if (positioned === measured) break;
  }
  const done = syncInstanceSizing(syncTextSizing(current), childSize);
  laidOut.add(done);
  return done;
}


const laidOut = new WeakSet<DesignElement[]>();

export function isLaidOut(elements: DesignElement[]): boolean {
  return laidOut.has(elements);
}


function hugEmptyContainer<T extends ContainerElement>(frameEl: T): T {
  const [pt, pr, pb, pl] = resolveContentInsets(frameEl, layoutOf(frameEl as AutoLayoutFields)!.padding);
  const width = clampAxis(frameEl, "width", hugsAxis(frameEl, "width") ? pl + pr : frameEl.width);
  const height = clampAxis(frameEl, "height", hugsAxis(frameEl, "height") ? pt + pb : frameEl.height);
  const children = frameEl.children ?? [];
  if (width === frameEl.width && height === frameEl.height && children === frameEl.children) {
    return frameEl;
  }
  return { ...frameEl, width, height, children };
}

export function inFlowChildren(children: readonly DesignElement[]): DesignElement[] {
  return children.filter(isInFlow);
}

function applyPreparedAutoLayout<T extends ContainerElement>(
  prepared: T,
  resolveChild?: ChildSizeResolver
): T {
  const children = prepared.children || [];
  if (!layoutOf(prepared as AutoLayoutFields)) return prepared;
  if (children.length === 0) return hugEmptyContainer(prepared);

  const childSize = resolveChildSize(resolveChild);

  const candidates = prepared.type === "componentSet" && prepared.collapsed ? children.slice(0, 1) : children;
  const flow = inFlowChildren(candidates);
  if (flow.length === 0) return hugEmptyContainer(prepared);

  const laidOut = syncChildrenBorderRadius(
    layoutOf(prepared as AutoLayoutFields)!.mode === "grid"
      ? applyGridLayout(prepared as any, flow, childSize)
      : applyFlexLayout(prepared as any, flow, childSize)
  ) as T;

  const placed = new Map((laidOut.children || []).map((c) => [c.id, c]));
  const next = children.map((c) => placed.get(c.id) ?? c);
  if (
    next.every((c, i) => c === (prepared.children || [])[i]) &&
    laidOut.width === prepared.width &&
    laidOut.height === prepared.height
  ) {
    return prepared;
  }
  return { ...laidOut, children: next } as T;
}

export function applyAutoLayout<T extends ContainerElement>(
  frameEl: T,
  resolveChild?: ChildSizeResolver
): T {
  return applyPreparedAutoLayout(syncContainerDynamicChildren(frameEl, true), resolveChild);
}

function clusterByOverlap(children: DesignElement[], axis: "x" | "y"): number[] {
  const start = axis === "x" ? (c: DesignElement) => c.x : (c: DesignElement) => c.y;
  const size = axis === "x" ? (c: DesignElement) => c.width : (c: DesignElement) => c.height;
  const index = new Array<number>(children.length).fill(0);
  if (children.length === 0) return index;

  const order = children.map((_, i) => i).sort((a, b) => start(children[a]) - start(children[b]));
  let cluster = 0;
  let clusterEnd = start(children[order[0]]) + size(children[order[0]]);
  index[order[0]] = cluster;
  for (let k = 1; k < order.length; k++) {
    const i = order[k];
    const s = start(children[i]);
    if (s >= clusterEnd - 0.5) {
      cluster++;
      clusterEnd = s + size(children[i]);
    } else {
      clusterEnd = Math.max(clusterEnd, s + size(children[i]));
    }
    index[i] = cluster;
  }
  return index;
}

export function sortChildrenByLayoutOrder(frame: ContainerElement): DesignElement[] {
  const children = frame.children || [];
  if (!layoutOf(frame as AutoLayoutFields)) return children;
  const visible = children.filter((c) => c.visible !== false);
  if (visible.length === children.length) return sortFlowChildren(frame, children);
  const sorted = sortFlowChildren(frame, visible);
  let next = 0;
  return children.map((c) => (c.visible === false ? c : sorted[next++]));
}

function sortFlowChildren(frame: ContainerElement, children: DesignElement[]): DesignElement[] {
  const layout = layoutOf(frame as AutoLayoutFields)!;
  if (layout.mode === "grid" && layout.masonry === true) {
    const [, pr, , pl] = resolveContentInsets(frame, layout.padding);
    const contentW = Math.max(0, frame.width - pl - pr);
    const colGap = layout.columnGap ?? layout.gap ?? 0;
    const columns = gridColumnCount(layout, contentW);
    const cellW = gridCellWidth(layout, contentW);
    const pitchX = cellW + colGap;
    const indexed = children.map((child) => {
      const col = Math.max(0, Math.min(columns - 1, Math.round((child.x + child.width / 2 - pl - cellW / 2) / pitchX)));
      return { child, col, cy: child.y + child.height / 2 };
    });
    return indexed.sort((a, b) => a.col - b.col || a.cy - b.cy).map((e) => e.child);
  }
  if (layout.mode === "grid") {
    const placement = layout.placement ?? "row";
    const rowOf = clusterByOverlap(children, "y");
    const colOf = clusterByOverlap(children, "x");
    return children
      .map((child, i) => ({ child, row: rowOf[i], col: colOf[i] }))
      .sort((a, b) =>
        placement === "column"
          ? a.col - b.col || a.row - b.row || a.child.y - b.child.y
          : a.row - b.row || a.col - b.col || a.child.x - b.child.x
      )
      .map((e) => e.child);
  }
  const isRow = layout.direction === "row";
  if (layout.wrap !== "wrap") {
    return [...children].sort((a, b) => (isRow ? a.x - b.x : a.y - b.y));
  }
  const lineOf = clusterByOverlap(children, isRow ? "y" : "x");
  return children
    .map((child, i) => ({ child, line: lineOf[i] }))
    .sort((a, b) => a.line - b.line || (isRow ? a.child.x - b.child.x : a.child.y - b.child.y))
    .map((e) => e.child);
}
