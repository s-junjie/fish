import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { findBooleanAncestors } from "../../core/geometry/boolean-hit";
import { elementAABB, isLineElement } from "../../core/geometry/element-bounds";
import { matrixToSvg } from "../../core/geometry/matrix";
import { tiltOutlinePoints } from "../../core/geometry/projection";
import { isSelectingTool } from "../../core/geometry/shape-creation";
import { ancestorChain, findNodeById, worldMatrixOf } from "../../core/interactions/component-swap";
import type { ToolType } from "../../core/tools";
import { useSignalValue } from "../hooks/useSignalValue";
import { hoveredLayerId } from "../layers/layer-hover";
import { BooleanChildOverlay } from "./BooleanOverlay";
import { CANVAS_CODE, CANVAS_COMPONENT, CANVAS_SELECT } from "./canvas-colors";

interface HoverOutlineOverlayProps {
  doc: DesignDocument;
  allElements: DesignElement[];
  zoom: number;
  activeTool: string;
  selectedIds: Set<string>;
  hoverSelectId: string | null;
}

export function HoverOutlineOverlay({
  doc,
  allElements,
  zoom,
  activeTool,
  selectedIds,
  hoverSelectId
}: HoverOutlineOverlayProps) {
  const layerHoverId = useSignalValue(hoveredLayerId);
  const activeHoverId =
    layerHoverId ?? (isSelectingTool(activeTool as ToolType) ? hoverSelectId : null);
  if (!activeHoverId) return null;

  const hel = findNodeById(doc, activeHoverId);
  if (!hel || selectedIds.has(hel.id)) return null;
  if (ancestorChain(doc, hel.id).some((node) => node.visible === false)) return null;

  if (findBooleanAncestors(allElements, hel.id).length > 0) {
    return <BooleanChildOverlay doc={doc} elements={[hel]} zoom={zoom} hover />;
  }

  const isCompOrInst =
    hel.type === "component" || hel.type === "instance" || hel.type === "componentSet";
  const outlineProps = {
    fill: "none",
    stroke: hel.type === "code" ? CANVAS_CODE : isCompOrInst ? CANVAS_COMPONENT : CANVAS_SELECT,
    strokeWidth: 1.5 / zoom,
    strokeDasharray: `${4 / zoom} ${3 / zoom}`,
    pointerEvents: "none" as const,
    opacity: 0.85
  };

  if (isLineElement(hel)) {
    return (
      <g
        data-overlay="true"
        data-hover-layer={hel.id}
        transform={matrixToSvg(worldMatrixOf(doc, hel))}
      >
        <line {...outlineProps} x1={hel.x} y1={hel.y} x2={hel.x + hel.dx} y2={hel.y + hel.dy} />
      </g>
    );
  }

  const box = elementAABB(hel);
  const tiltPts = tiltOutlinePoints(hel);
  return (
    <g
      data-overlay="true"
      data-hover-layer={hel.id}
      transform={matrixToSvg(worldMatrixOf(doc, hel))}
    >
      {tiltPts ? (
        <polygon {...outlineProps} data-hover-tilt="true" points={tiltPts} />
      ) : (
        <rect {...outlineProps} x={box.x} y={box.y} width={box.width} height={box.height} />
      )}
    </g>
  );
}
