import { Fragment } from "preact";
import type { BooleanElement, DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findBooleanAncestors } from "../../core/geometry/boolean-hit";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import { isLineElement } from "../../core/geometry/element-bounds";
import { matrixToSvg } from "../../core/geometry/matrix";
import { worldMatrixOf, worldShapeMatrixOf } from "../../core/interactions/component-swap";
import { CANVAS_SELECT, withAlpha } from "./canvas-colors";

interface BooleanChildOverlayProps {
  doc: DesignDocument;
  elements: readonly DesignElement[];
  zoom: number;
  hover?: boolean;
}

export function BooleanChildOverlay({ doc, elements, zoom, hover = false }: BooleanChildOverlayProps) {
  const roots = getActivePage(doc).children;
  const parents = new Map<string, BooleanElement>();
  const wireframes: Array<{ el: DesignElement; d: string; shapeM: string | undefined; matrix: string | undefined }> = [];

  for (const el of elements) {
    if (el.visible === false) continue;
    const ancestors = findBooleanAncestors(roots, el.id);
    if (ancestors.length === 0) continue;
    for (const anc of ancestors) {
      if (!parents.has(anc.id)) parents.set(anc.id, anc);
    }
    wireframes.push({
      el,
      d: isLineElement(el) ? "" : getShapeLocalPath(el),
      shapeM: matrixToSvg(worldShapeMatrixOf(doc, el)),
      matrix: matrixToSvg(worldMatrixOf(doc, el))
    });
  }

  if (wireframes.length === 0) return null;

  const parentList = Array.from(parents.values());
  const dash = `${4 / zoom} ${3 / zoom}`;

  return (
    <g data-overlay="true" pointerEvents="none">
      {parentList.map((anc) => (
        <rect
          key={`bool_parent_${anc.id}`}
          data-boolean-parent-outline={anc.id}
          transform={matrixToSvg(worldMatrixOf(doc, anc))}
          x={anc.x}
          y={anc.y}
          width={anc.width}
          height={anc.height}
          fill="none"
          stroke={withAlpha(CANVAS_SELECT, 0.45)}
          strokeWidth={1 / zoom}
          strokeDasharray={dash}
        />
      ))}
      {wireframes.map(({ el, d, shapeM, matrix }) =>
        isLineElement(el) ? (
          <line
            key={`bool_wire_${el.id}`}
            data-boolean-child-wireframe={el.id}
            transform={matrix}
            x1={el.x}
            y1={el.y}
            x2={el.x + el.dx}
            y2={el.y + el.dy}
            fill="none"
            stroke={CANVAS_SELECT}
            strokeWidth={1.5 / zoom}
            strokeDasharray={hover ? dash : undefined}
            opacity={hover ? 0.85 : 1}
          />
        ) : d ? (
          <path
            key={`bool_wire_${el.id}`}
            data-boolean-child-wireframe={el.id}
            transform={shapeM}
            d={d}
            fill="none"
            fillRule={el.type === "boolean" || (el as { fillRule?: string }).fillRule === "evenodd" ? "evenodd" : undefined}
            stroke={CANVAS_SELECT}
            strokeWidth={1.5 / zoom}
            strokeDasharray={hover ? dash : undefined}
            opacity={hover ? 0.85 : 1}
          />
        ) : (
          <Fragment key={`bool_wire_${el.id}`} />
        )
      )}
    </g>
  );
}
