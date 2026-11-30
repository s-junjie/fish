import { JSX } from "preact";
import { useMemo } from "preact/hooks";
import type { ComponentElement, DesignDocument, FrameElement, LayoutGuide } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { flattenElements } from "../../core/geometry/tree-edit";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { matrixToSvg } from "../../core/geometry/matrix";
import {
  DEFAULT_GUIDE_COLOR,
  guideGeometry,
  guidePatternPaint,
  type GuideRect
} from "../../core/layout/layout-guides";
import { PatternPaintDef } from "./PatternPaintDef";

type GuidedFrame = (FrameElement | ComponentElement) & { layoutGuides: LayoutGuide[] };

const guided = (el: { type: string; visible?: boolean; layoutGuides?: LayoutGuide[] }): el is GuidedFrame =>
  (el.type === "frame" || el.type === "component") &&
  el.visible !== false &&
  Array.isArray(el.layoutGuides) &&
  el.layoutGuides.length > 0;

function clippedToFrame(rect: GuideRect, width: number, height: number): GuideRect | null {
  const x = Math.max(0, rect.x);
  const y = Math.max(0, rect.y);
  const right = Math.min(width, rect.x + rect.width);
  const bottom = Math.min(height, rect.y + rect.height);
  if (right - x <= 0 || bottom - y <= 0) return null;
  return { x, y, width: right - x, height: bottom - y };
}

export function LayoutGuideLayer({ doc, zoom }: { doc: DesignDocument; zoom: number }): JSX.Element | null {
  const frames = useMemo(() => flattenElements(getActivePage(doc).children ?? []).filter(guided), [doc]);
  if (frames.length === 0) return null;

  return (
    <g data-overlay="true" data-layout-guides="true" pointerEvents="none">
      {frames.map((frame) => {
        const world = matrixToSvg(worldMatrixOf(doc, frame));
        const transform = [world, `translate(${frame.x} ${frame.y})`].filter(Boolean).join(" ");

        const shapes: JSX.Element[] = [];
        frame.layoutGuides.forEach((guide, index) => {
          if (guide.visible === false) return;
          const geometry = guideGeometry(guide, frame);

          if (geometry.kind === "bands") {
            geometry.rects.forEach((rect, band) => {
              const clipped = clippedToFrame(rect, frame.width, frame.height);
              if (!clipped) return;
              shapes.push(
                <rect
                  key={`b${band}`}
                  data-layout-guide={guide.kind}
                  x={clipped.x}
                  y={clipped.y}
                  width={clipped.width}
                  height={clipped.height}
                  fill={guide.color ?? DEFAULT_GUIDE_COLOR}
                />
              );
            });
            return;
          }

          if (geometry.kind !== "cells" || geometry.columns <= 0 || geometry.rows <= 0) return;

          const id = `lgp_${frame.id}_${index}`;
          shapes.push(
            <PatternPaintDef
              key={`p${index}`}
              id={id}
              paint={guidePatternPaint(guide, zoom)}
              width={frame.width}
              height={frame.height}
            />,
            <rect
              key={`g${index}`}
              data-layout-guide="grid"
              x={0}
              y={0}
              width={frame.width}
              height={frame.height}
              fill={`url(#${id})`}
            />
          );
        });

        if (shapes.length === 0) return null;
        return (
          <g key={frame.id} data-layout-guide-frame={frame.id} transform={transform}>
            {shapes}
          </g>
        );
      })}
    </g>
  );
}
