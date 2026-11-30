import { ContainerElement, DesignElement, ElementSizing, InstanceElement, SizeMode } from "../dsl/types";
import { DEFAULT_FLEX_ALIGN, DEFAULT_FLEX_DIRECTION, alignSelfOf, layoutOf, type FlatAutoLayout } from "../dsl/layout-flat";
import { isContainer } from "./tree-ops";

export type SizingAxis = "width" | "height";

export type AxisDowngrade =
  | "no-parent"
  | "parent-not-layout"
  | "parent-fits-content"
  | "height-has-no-max-content"
  | "cannot-fit-content"
  | "no-layout"
  | "grid-auto-columns"
  | "wrap-main-axis";

export interface AxisResolution {
  mode: SizeMode;
  downgrade?: AxisDowngrade;
}

export function canFitContent(el: DesignElement): boolean {
  return (
    el.type === "frame" ||
    el.type === "component" ||
    el.type === "componentSet" ||
    el.type === "text" ||
    el.type === "instance"
  );
}

export function modifierResizesOwnBox(el: DesignElement): boolean {
  return isContainer(el) || el.type === "instance";
}

function isAutoColumnsGrid(el: DesignElement): boolean {
  if (!isContainer(el)) return false;
  const layout = layoutOf(el as FlatAutoLayout);
  return layout?.mode === "grid" && (layout.columnsMode ?? "fixed") === "auto";
}

export function resolveAxis(
  el: DesignElement,
  parent: ContainerElement | null,
  axis: SizingAxis
): SizeMode {
  return resolveAxisDetail(el, parent, axis).mode;
}

export function resolveAxisDetail(
  el: DesignElement,
  parent: ContainerElement | null,
  axis: SizingAxis
): AxisResolution {
  const declared = (axis === "width" ? el.sizing?.width : el.sizing?.height) ?? "fixed";
  if (declared === "fixed") return { mode: "fixed" };

  if (declared === "fit-content" || declared === "max-content") {
    if (!canFitContent(el)) return { mode: "fixed", downgrade: "cannot-fit-content" };
    if (isContainer(el) && !layoutOf(el as FlatAutoLayout)) return { mode: "fixed", downgrade: "no-layout" };
    if (axis === "width" && isAutoColumnsGrid(el)) {
      return { mode: "fixed", downgrade: "grid-auto-columns" };
    }
    const elLayout = layoutOf(el as FlatAutoLayout);
    if (
      isContainer(el) &&
      elLayout?.mode === "flex" &&
      elLayout.wrap === "wrap" &&
      ((elLayout.direction !== "column" && axis === "width") ||
       (elLayout.direction === "column" && axis === "height"))
    ) {
      return { mode: "fixed", downgrade: "wrap-main-axis" };
    }
    if (declared === "max-content") {
      if (axis === "height") return { mode: "fit-content", downgrade: "height-has-no-max-content" };
      return { mode: "max-content" };
    }
    return { mode: "fit-content" };
  }

  if (!parent) return { mode: "fixed", downgrade: "no-parent" };
  if (!layoutOf(parent as FlatAutoLayout)) return { mode: "fixed", downgrade: "parent-not-layout" };
  const parentMode = axis === "width" ? parent.sizing?.width : parent.sizing?.height;
  if (parentMode === "fit-content" || parentMode === "max-content") {
    return { mode: "fit-content", downgrade: "parent-fits-content" };
  }
  return { mode: "fill" };
}

export const AXIS_DOWNGRADE_MESSAGES: Record<AxisDowngrade, string> = {
  "no-parent": "is not inside a parent; treated as Fixed",
  "parent-not-layout": "needs a parent with Auto-Layout (Stack or Grid); treated as Fixed",
  "parent-fits-content": "parent hugs this axis, so there is no space to fill; treated as Fit Content",
  "height-has-no-max-content": "Max Content has no meaning on the height axis; treated as Fit Content",
  "cannot-fit-content": "this element type has no content to size from; treated as Fixed",
  "no-layout": "needs Auto-Layout (Stack or Grid) on this frame to size from; treated as Fixed",
  "grid-auto-columns": "this grid derives its columns from its width, so it cannot also hug that width; treated as Fixed",
  "wrap-main-axis": "a wrapping stack needs a fixed or fill boundary to wrap against; treated as Fixed"
};

export function axisIsPinned(el: DesignElement, axis: SizingAxis): boolean {
  return (axis === "width" ? el.sizing?.width : el.sizing?.height) === "fixed";
}

export function containerSizesAxis(
  el: DesignElement,
  parent: ContainerElement | null,
  axis: SizingAxis
): boolean {
  const layout = parent ? layoutOf(parent as FlatAutoLayout) : undefined;
  if (!layout || axisIsPinned(el, axis)) return false;
  if (layout.mode === "grid") {
    const align = alignSelfOf(el) ?? layout.cellAlign ?? "stretch";
    return align === "stretch";
  }
  const mainAxis: SizingAxis = (layout.direction ?? DEFAULT_FLEX_DIRECTION) === "row" ? "width" : "height";
  if (axis === mainAxis) return false;
  const align = alignSelfOf(el) ?? layout.align ?? DEFAULT_FLEX_ALIGN;
  return align === "stretch";
}

export function withAxisMode(el: DesignElement, axis: SizingAxis, mode: SizeMode): DesignElement {
  const next: ElementSizing = { ...(el.sizing ?? {}) };
  if (axis === "width") {
    next.width = mode;
  } else if (mode !== "max-content") {
    next.height = mode;
  }
  const empty = next.width === undefined && next.height === undefined;
  const sizing = empty ? undefined : next;

  if (mode === "fixed" && el.type === "instance") {
    return { ...el, sizing, sizeOverride: true } as InstanceElement;
  }
  return { ...el, sizing };
}
