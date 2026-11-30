import type { ContainerElement, DesignDocument, DesignElement, InstanceElement } from "../dsl/types";
import { resolveOverflow, type OverflowAxes, type OverflowFields } from "../dsl/overflow";
import { resolveContentInsets } from "../layout/box";
import { layoutOf } from "../dsl/layout-flat";
import { findElementAtPoint } from "./tree-hit";
import { findParentById } from "./tree-query";
import { findMasterComponent } from "../interactions/component-inventory";
import { resolveInstanceChildren } from "../interactions/instance-resolve";
import { instanceScaleOf } from "./scale-geometry";

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface ScrollBounds {
  maxScrollX: number;
  maxScrollY: number;
}

function axesFor(
  el: OverflowFields & { type?: string; componentId?: string },
  doc?: DesignDocument
): OverflowAxes {
  const master =
    el.type === "instance" && el.componentId && doc ? findMasterComponent(doc, el.componentId) : null;
  return resolveOverflow(el, master as OverflowFields | null);
}

export function childScrollOffset(
  child: DesignElement,
  container: ContainerElement | InstanceElement,
  scrollX: number,
  scrollY: number,
  layoutHost?: object | null
): { offsetX: number; offsetY: number } {
  if (scrollX === 0 && scrollY === 0) {
    return { offsetX: 0, offsetY: 0 };
  }

  const axes = resolveOverflow(container as OverflowFields, layoutHost as OverflowFields | null);
  if (axes.x === "visible" && axes.y === "visible") {
    return { offsetX: 0, offsetY: 0 };
  }
  const behavior = child.scrollBehavior;

  if (behavior === "fixed") {
    return { offsetX: 0, offsetY: 0 };
  }

  if (behavior === "sticky") {
    const offsetX = child.x - scrollX <= 0 && axes.x === "auto" ? -child.x : -scrollX;
    const offsetY = child.y - scrollY <= 0 && axes.y === "auto" ? -child.y : -scrollY;
    return { offsetX, offsetY };
  }

  if (behavior === "scroll") {
    return { offsetX: -scrollX, offsetY: -scrollY };
  }

  const c = child.constraints;
  const isAbs = child.position === "absolute";
  const parentHasLayout = layoutOf(layoutHost ?? container) !== undefined;

  let pinX = false;
  let pinY = false;

  if (isAbs) {
    pinX = true;
    pinY = true;
  } else if (!parentHasLayout && c) {
    if (c.horizontal === "right" || (c.horizontal === "left" && child.x <= 0)) {
      pinX = true;
    }
    if (c.vertical === "bottom" || (c.vertical === "top" && child.y <= 0)) {
      pinY = true;
    }
  }

  return {
    offsetX: pinX ? 0 : -scrollX,
    offsetY: pinY ? 0 : -scrollY
  };
}

export function computeContainerScrollBounds(
  container: ContainerElement | InstanceElement,
  resolvedChildren?: DesignElement[],
  doc?: DesignDocument
): ScrollBounds {
  let children = resolvedChildren ?? (container as ContainerElement).children;
  const instance = container.type === "instance" ? (container as InstanceElement) : null;
  const master = instance && doc ? findMasterComponent(doc, instance.componentId) : null;
  if (!children && master) children = resolveInstanceChildren(instance!, master);
  children = children ?? [];

  const padding = resolveContentInsets(
    (container as any).strokes ? container : (master ?? container),
    (container as any).padding ?? master?.padding
  );
  const scale = instance ? instanceScaleOf(instance) : { x: 1, y: 1 };
  const pr = round2(padding[1] * scale.x);
  const pb = round2(padding[2] * scale.y);

  let maxX = 0;
  let maxY = 0;
  for (const child of children) {
    if (child.visible === false) continue;
    const { offsetX, offsetY } = childScrollOffset(child, container, 1, 1, master);
    const pinX = offsetX === 0;
    const pinY = offsetY === 0;
    if (!pinX) {
      const right = child.x + child.width;
      if (right > maxX) maxX = right;
    }
    if (!pinY) {
      const bottom = child.y + child.height;
      if (bottom > maxY) maxY = bottom;
    }
  }

  const maxScrollX = Math.max(0, maxX + pr - container.width);
  const maxScrollY = Math.max(0, maxY + pb - container.height);
  return { maxScrollX, maxScrollY };
}

export function clampScrollOffset(
  el: OverflowFields & {
    type?: string;
    componentId?: string;
    width: number;
    height: number;
    padding?: any;
    children?: DesignElement[];
  },
  nextScrollX: number,
  nextScrollY: number,
  resolvedChildren?: DesignElement[],
  doc?: DesignDocument
): { scrollX: number; scrollY: number } {
  const axes = axesFor(el, doc);
  if (axes.x !== "auto" && axes.y !== "auto") {
    return { scrollX: 0, scrollY: 0 };
  }
  const { maxScrollX, maxScrollY } = computeContainerScrollBounds(el as any, resolvedChildren, doc);

  return {
    scrollX: axes.x === "auto" ? Math.max(0, Math.min(nextScrollX, maxScrollX)) : 0,
    scrollY: axes.y === "auto" ? Math.max(0, Math.min(nextScrollY, maxScrollY)) : 0
  };
}

export function isScrollableContainer(
  el: DesignElement,
  doc?: DesignDocument
): el is ContainerElement | InstanceElement {
  if (el.type !== "frame" && el.type !== "component" && el.type !== "instance") return false;
  const axes = axesFor(el as ContainerElement | InstanceElement, doc);
  return axes.x === "auto" || axes.y === "auto";
}

export function canContainerScroll(
  container: ContainerElement | InstanceElement,
  deltaX: number,
  deltaY: number,
  doc?: DesignDocument,
  resolvedChildren?: DesignElement[]
): boolean {
  const axes = axesFor(container, doc);
  const scrollableX = axes.x === "auto";
  const scrollableY = axes.y === "auto";
  if (!scrollableX && !scrollableY) return false;

  const { maxScrollX, maxScrollY } = computeContainerScrollBounds(container, resolvedChildren, doc);
  const curX = container.scrollX ?? 0;
  const curY = container.scrollY ?? 0;
  const canX = scrollableX && maxScrollX > 0;
  const canY = scrollableY && maxScrollY > 0;

  if (canX && deltaX !== 0) {
    if (deltaX > 0 && curX < maxScrollX) return true;
    if (deltaX < 0 && curX > 0) return true;
  }
  if (canY && deltaY !== 0) {
    if (deltaY > 0 && curY < maxScrollY) return true;
    if (deltaY < 0 && curY > 0) return true;
  }
  return false;
}

export function scrollableAncestors(
  elements: DesignElement[],
  hit: DesignElement | null,
  doc?: DesignDocument
): (ContainerElement | InstanceElement)[] {
  const candidates: (ContainerElement | InstanceElement)[] = [];
  let curr: DesignElement | null = hit;
  while (curr) {
    if (isScrollableContainer(curr, doc)) {
      candidates.push(curr as ContainerElement | InstanceElement);
    }
    curr = findParentById(elements, curr.id);
  }
  return candidates;
}

export function findScrollableContainersAtPoint(
  elements: DesignElement[],
  x: number,
  y: number,
  doc?: DesignDocument
): (ContainerElement | InstanceElement)[] {
  return scrollableAncestors(elements, findElementAtPoint(elements, x, y, { includeLocked: true }), doc);
}

export function hasScrollableOverflow(
  container: ContainerElement | InstanceElement,
  doc?: DesignDocument
): boolean {
  const { maxScrollX, maxScrollY } = computeContainerScrollBounds(container, undefined, doc);
  const axes = axesFor(container, doc);
  return (
    (axes.x === "auto" && maxScrollX > 0) ||
    (axes.y === "auto" && maxScrollY > 0)
  );
}
