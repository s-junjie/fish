import { useSignalValue } from "../hooks/useSignalValue";
import { spacingScrub } from "../hooks/spacing-scrub";
import type { DesignDocument, FrameElement } from "../../core/dsl/types";
import { layoutOf } from "../../core/dsl/layout-flat";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { elementAABB } from "../../core/geometry/element-bounds";
import { paddingHandles, type PaddingSide } from "../../core/geometry/padding-handles";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { CANVAS_CORAL, CANVAS_ON_SELECT } from "./canvas-colors";

export function PaddingHandlesOverlay({
  doc,
  frame,
  zoom,
  onDragStart
}: {
  doc: DesignDocument;
  frame: FrameElement;
  zoom: number;
  onDragStart: (e: any, frameId: string, side: PaddingSide) => void;
}) {
  const scrub = useSignalValue(spacingScrub);
  const layout = layoutOf(frame);
  if (!layout || frame.visible === false || scrub) return null;

  const box = transformBoundsToAABB(elementAABB(frame), worldMatrixOf(doc, frame));
  if (!box) return null;

  const handles = paddingHandles(box, layout.padding, 10 / zoom);
  const strokeW = 1 / zoom;
  const pillLength = 11 / zoom;
  const pillThickness = 3.5 / zoom;
  const pillRadius = pillThickness / 2;

  return (
    <g className="select-none" data-padding-handles={frame.id}>
      {handles.map((h) => {
        const vertical = h.axis === "x";
        const w = vertical ? pillThickness : pillLength;
        const hDim = vertical ? pillLength : pillThickness;
        const cursor = vertical ? "ew-resize" : "ns-resize";
        return (
          <g
            key={h.name}
            data-padding-handle={h.name}
            transform={`translate(${h.cx}, ${h.cy})`}
            style={{ cursor }}
            onMouseMove={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              e.preventDefault();
              onDragStart(e, frame.id, h.side);
            }}
          >
            <rect
              x={-w / 2 - 4 / zoom}
              y={-hDim / 2 - 4 / zoom}
              width={w + 8 / zoom}
              height={hDim + 8 / zoom}
              fill="transparent"
            />
            <rect
              x={-w / 2}
              y={-hDim / 2}
              width={w}
              height={hDim}
              rx={pillRadius}
              ry={pillRadius}
              fill={CANVAS_CORAL}
              stroke={CANVAS_ON_SELECT}
              strokeWidth={strokeW}
              style={{
                filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.35))"
              }}
            />
          </g>
        );
      })}
    </g>
  );
}
