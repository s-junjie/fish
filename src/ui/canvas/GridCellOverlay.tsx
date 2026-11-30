import { ContainerElement, DesignDocument } from "../../core/dsl/types";
import { gridCellTargets } from "../../core/layout/grid-cell-targets";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { matrixToSvg } from "../../core/geometry/matrix";
import { CANVAS_SELECT } from "./canvas-colors";

export function GridCellOverlay({
  doc,
  frame,
  zoom
}: {
  doc: DesignDocument;
  frame: ContainerElement;
  zoom: number;
}) {
  const cells = gridCellTargets(frame);
  if (cells.length === 0) return null;

  return (
    <g
      data-overlay="true"
      data-grid-cells="true"
      transform={matrixToSvg(worldMatrixOf(doc, frame))}
      fill="none"
      stroke={CANVAS_SELECT}
      strokeWidth={1 / zoom}
      strokeDasharray={`${4 / zoom} ${3 / zoom}`}
      pointerEvents="none"
    >
      {cells.map((cell) => (
        <rect
          key={`r${cell.row}c${cell.column}`}
          data-grid-cell={`r${cell.row}c${cell.column}`}
          x={frame.x + cell.x}
          y={frame.y + cell.y}
          width={cell.width}
          height={cell.height}
        />
      ))}
    </g>
  );
}
