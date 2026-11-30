import { AutoLayout, ContainerElement, DesignElement, FrameElement, PaintStack } from "../dsl/types";
import { elementAABB } from "../geometry/element-bounds";
import { inferGap } from "../geometry/smart-spacing";
import { createId } from "../id";
import { sortChildrenByLayoutOrder } from "../compile";
import { withLayout } from "../dsl/layout-flat";

export interface WrapOptions {
  mode: "flex" | "grid";
  direction?: "row" | "column";
  gap?: number;
  padding?: number | [number, number, number, number];
  columns?: number;
  name?: string;
  fills?: PaintStack;
  borderRadius?: number;
}

export function buildWrapFrame(
  elements: DesignElement[],
  options: WrapOptions
): FrameElement | null {
  if (elements.length === 0) return null;

  const boxes = elements.map(elementAABB);
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));

  const inferred = options.mode === "flex" ? inferGap(boxes) : null;
  const layout: AutoLayout =
    options.mode === "grid"
      ? {
          mode: "grid",
          columns: options.columns ?? 2,
          gap: options.gap ?? 16,
          padding: options.padding ?? 24
        }
      : {
          mode: "flex",
          direction: options.direction || "column",
          gap: options.gap ?? inferred ?? 16,
          padding: options.padding ?? 24
        };

  const ordered = sortChildrenByLayoutOrder(
    withLayout(
      {
        id: "wrap",
        type: "frame",
        children: elements
      } as ContainerElement,
      { mode: "grid", placement: "row" }
    )
  );

  return withLayout(
    {
      id: createId("frame"),
      type: "frame",
      name: options.name || "Frame",
      x: minX,
      y: minY,
      width: Math.max(10, maxX - minX),
      height: Math.max(10, maxY - minY),
      sizing: { width: "fit-content", height: "fit-content" },
      children: ordered,
      ...(options.fills ? { fills: options.fills } : {}),
      ...(options.borderRadius !== undefined ? { borderRadius: options.borderRadius } : {})
    } as FrameElement,
    layout
  );
}
