import { useCallback } from "preact/hooks";
import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { elementAABB, contentBounds } from "../../core/geometry/element-bounds";
import { transformBoundsToAABB, type Rect } from "../../core/geometry/bounds";

interface ZoomCommandsOptions {
  docRef: { current: DesignDocument };
  selectedElements: DesignElement[];
  fitBounds: (bounds: Rect | null) => void;
  zoomByStep: (direction: 1 | -1) => void;
}

export function useZoomCommands({ docRef, selectedElements, fitBounds, zoomByStep }: ZoomCommandsOptions) {
  const zoomToFit = useCallback(() => {
    fitBounds(contentBounds(getActivePage(docRef.current).children));
  }, [docRef, fitBounds]);

  const zoomToSelection = useCallback(() => {
    if (selectedElements.length === 0) return;
    const boxes = selectedElements.map((el) =>
      transformBoundsToAABB(elementAABB(el), worldMatrixOf(docRef.current, el))!
    );
    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    fitBounds({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
  }, [docRef, fitBounds, selectedElements]);

  const zoomIn = useCallback(() => zoomByStep(1), [zoomByStep]);
  const zoomOut = useCallback(() => zoomByStep(-1), [zoomByStep]);

  return { zoomToFit, zoomToSelection, zoomIn, zoomOut };
}
