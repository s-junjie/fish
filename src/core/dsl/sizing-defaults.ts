import { DEFAULT_FLEX_ALIGN, DEFAULT_FLEX_DIRECTION } from "./layout-flat";
import { AutoLayout, ElementSizing, ElementType } from "./types";

export interface SizingDefaultContext {
  type: ElementType;
  ownLayout: AutoLayout | undefined;
  parentLayout: AutoLayout | null;
  parentSizing?: ElementSizing | null;
  authoredWidth: unknown;
  authoredHeight: unknown;
  isAbsolute?: boolean;
  alignSelf?: AutoLayout["align"];
}

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isHugging = (mode: ElementSizing["width"] | undefined): boolean =>
  mode === "fit-content" || mode === "max-content";

function parentStretchedAxis(ctx: SizingDefaultContext, axis: "width" | "height"): boolean {
  const parent = ctx.parentLayout;
  if (!parent || ctx.isAbsolute) return false;
  if (parent.mode === "grid") {
    return (ctx.alignSelf ?? parent.cellAlign ?? "stretch") === "stretch";
  }
  const mainAxis = (parent.direction ?? DEFAULT_FLEX_DIRECTION) === "row" ? "width" : "height";
  if (axis === mainAxis) return false;
  return (ctx.alignSelf ?? parent.align ?? DEFAULT_FLEX_ALIGN) === "stretch";
}

export function resolveCssAutoMode(ctx: SizingDefaultContext, axis: "width" | "height"): "fill" | "fit-content" {
  if (
    ctx.type !== "text" &&
    ctx.parentLayout &&
    !ctx.isAbsolute &&
    parentStretchedAxis(ctx, axis) &&
    !isHugging(ctx.parentSizing?.[axis])
  ) {
    return "fill";
  }
  return "fit-content";
}

export function applySizingDefaults(sizing: ElementSizing, ctx: SizingDefaultContext): void {
  const mode = ctx.ownLayout?.mode;
  const isContainer = mode === "flex" || mode === "grid";
  const parentIsLayout = !ctx.isAbsolute && (ctx.parentLayout?.mode === "flex" || ctx.parentLayout?.mode === "grid");

  if (isContainer) {
    for (const axis of ["width", "height"] as const) {
      if (sizing[axis]) continue;
      const authored = axis === "width" ? ctx.authoredWidth : ctx.authoredHeight;
      const stretches = parentStretchedAxis(ctx, axis);
      if (isNumber(authored)) {
        if (stretches) sizing[axis] = "fixed";
      } else if (stretches && !isHugging(ctx.parentSizing?.[axis])) {
        sizing[axis] = "fill";
      } else {
        sizing[axis] = "fit-content";
      }
    }
    return;
  }

  if (ctx.type === "text" && parentIsLayout) {
    if (!sizing.width) {
      sizing.width = isNumber(ctx.authoredWidth) ? "fixed" : "fit-content";
    }
    if (!sizing.height) {
      sizing.height = isNumber(ctx.authoredHeight) ? "fixed" : "fit-content";
    }
  }
}
