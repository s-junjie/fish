import { useCallback } from "preact/hooks";
import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { contentBounds } from "../../core/geometry/element-bounds";
import type { Rect } from "../../core/geometry/bounds";
import { elementsWorldBounds } from "./focus-elements";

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
    fitBounds(elementsWorldBounds(docRef.current, selectedElements));
  }, [docRef, fitBounds, selectedElements]);

  const zoomIn = useCallback(() => zoomByStep(1), [zoomByStep]);
  const zoomOut = useCallback(() => zoomByStep(-1), [zoomByStep]);

  return { zoomToFit, zoomToSelection, zoomIn, zoomOut };
}
