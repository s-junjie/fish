import { ComponentSetElement } from "../../core/dsl/types";
import { visibleVariants } from "../../core/layout/component-set";
import { renderNodeList, type NodeRenderContext } from "./SvgElementRenderer";
import { CANVAS_SELECT, CANVAS_COMPONENT } from "./canvas-colors";

export function ComponentSetFrame({
  set,
  ctx,
  isDragOver
}: {
  set: ComponentSetElement;
  ctx: NodeRenderContext;
  isDragOver: boolean;
}) {
  const variants = visibleVariants(set);
  const stroke = isDragOver ? CANVAS_SELECT : CANVAS_COMPONENT;

  return (
    <>
      {}
      <rect
        x={set.x}
        y={set.y}
        width={set.width}
        height={set.height}
        fill="transparent"
        data-hit="true"
        pointerEvents="all"
        onMouseDown={(e) => ctx.onElementMouseDown(e, set)}
        onDblClick={(e) => e.stopPropagation()}
      />
      <rect
        data-component-set-outline="true"
        data-drag-over={isDragOver ? "true" : undefined}
        data-collapsed={set.collapsed ? "true" : undefined}
        x={set.x}
        y={set.y}
        width={set.width}
        height={set.height}
        fill="none"
        stroke={stroke}
        pointerEvents="none"
      />

      <g transform={`translate(${set.x}, ${set.y})`}>
        {renderNodeList(variants, ctx, false)}
      </g>
    </>
  );
}