import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { transformBoundsToAABB, type Rect } from "../../core/geometry/bounds";
import { elementAABB } from "../../core/geometry/element-bounds";
import { worldMatrixOf } from "../../core/interactions/component-swap";

export function elementsWorldBounds(
  doc: DesignDocument,
  elements: readonly DesignElement[]
): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    if (el.visible === false) continue;
    const box = transformBoundsToAABB(elementAABB(el), worldMatrixOf(doc, el));
    if (!box) continue;
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }

  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}
