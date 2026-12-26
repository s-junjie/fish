import type { DesignElement, FrameElement } from "../../core/dsl/types";
import { applyAutoLayout } from "../../core/compile";
import { elementAABB } from "../../core/geometry/element-bounds";
import { inferGap } from "../../core/geometry/smart-spacing";
import { isInFlow, layoutOf, withLayout } from "../../core/dsl/layout-flat";
import type { LayoutMode } from "./layout-controls-shared";
import type { PadTuple } from "./pad-fields";

function releaseAbsoluteIfAllOutOfFlow(children: DesignElement[]): DesignElement[] {
  if (children.length === 0) return children;
  if (children.some(isInFlow)) return children;
  if (!children.some((c) => c.visible !== false)) return children;
  let changed = false;
  const next = children.map((child) => {
    if (child.visible === false || child.position !== "absolute") return child;
    const { position: _dropped, ...rest } = child;
    changed = true;
    return rest as DesignElement;
  });
  return changed ? next : children;
}

export function switchFrameLayoutMode(target: FrameElement, m: LayoutMode): FrameElement {
  const cur = layoutOf(target);
  if (m === "free") {
    const next = withLayout(target, undefined);
    if (next.sizing) {
      const nextSizing = { ...next.sizing };
      delete nextSizing.width;
      delete nextSizing.height;
      if (Object.keys(nextSizing).length === 0) delete (next as { sizing?: unknown }).sizing;
      else next.sizing = nextSizing;
    }
    return next;
  }

  const rawChildren = target.children || [];
  const children = cur ? rawChildren : releaseAbsoluteIfAllOutOfFlow(rawChildren);
  const flowChildren = children.filter(isInFlow);
  const nextSizing = target.sizing ? { ...target.sizing } : {};
  if (!cur && flowChildren.length > 0) {
    if (!nextSizing.width) nextSizing.width = "fit-content";
    if (!nextSizing.height) nextSizing.height = "fit-content";
  }

  const sizedBase = {
    ...target,
    ...(children !== rawChildren ? { children } : {}),
    ...(Object.keys(nextSizing).length > 0 ? { sizing: nextSizing } : {})
  } as FrameElement;

  if (m === "vertical" || m === "horizontal") {
    const dir = m === "vertical" ? ("column" as const) : ("row" as const);
    if (!cur || cur.mode !== "flex") {
      const gap = !cur
        ? inferGap(flowChildren.map(elementAABB)) ?? 16
        : cur.columnGap ?? cur.rowGap ?? cur.gap ?? 16;
      return applyAutoLayout(
        withLayout(sizedBase, {
          mode: "flex" as const,
          direction: dir,
          gap,
          ...(cur?.padding !== undefined
            ? { padding: cur.padding }
            : { padding: [0, 0, 0, 0] as PadTuple }),
          justify: "start" as const,
          align: "start" as const
        })
      );
    }
    return applyAutoLayout(withLayout(target, { ...cur, direction: dir }));
  }

  if (cur?.mode === "grid") return target;
  return applyAutoLayout(
    withLayout(sizedBase, {
      mode: "grid" as const,
      ...(cur?.gap !== undefined ? { gap: cur.gap } : {}),
      ...(cur?.padding !== undefined ? { padding: cur.padding } : {}),
      columns: cur?.columns ?? 2,
      columnGap: cur?.columnGap ?? cur?.gap ?? 16,
      rowGap: cur?.rowGap ?? cur?.gap ?? 16,
      cellAlign: cur?.cellAlign ?? "stretch",
      placement: cur?.placement ?? "row"
    })
  );
}
