import type { Ref } from "preact";
import { useMemo } from "preact/hooks";
import type { DesignDocument, DesignElement, Page } from "../../core/dsl/types";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
import type { ViewportBox } from "../../core/geometry/cull";
import { DocumentStage } from "../canvas/DocumentStage";
import { pageNeedsBackdropSafeStage } from "../canvas/stage-transform-mode";
import type { ViewerCamera } from "./viewer-camera";

interface ViewerStageProps {
  hostRef: Ref<HTMLDivElement>;
  page: Page;
  elements: DesignElement[];
  allElements: DesignElement[];
  docRef: { current: DesignDocument };
  camera: ViewerCamera;
  viewportBox: ViewportBox | null;
  panning: boolean;
  suspended?: boolean;
}

export function ViewerStage({
  hostRef,
  page,
  elements,
  allElements,
  docRef,
  camera,
  viewportBox,
  panning,
  suspended = false
}: ViewerStageProps) {
  const needsGroup = useMemo(() => pageNeedsBackdropSafeStage(elements), [elements]);
  const canvas = page.canvas ?? docRef.current.canvas;
  const surface = canvas?.background?.type === "solid" ? canvas.background.color : null;
  const background = surface ?? DEFAULT_CANVAS_BACKGROUND;

  const cssTransform = needsGroup
    ? undefined
    : `translate(${camera.pan.x}px, ${camera.pan.y}px) scale(${camera.zoom})`;
  const stageTransform = needsGroup
    ? `translate(${camera.pan.x}, ${camera.pan.y}) scale(${camera.zoom})`
    : undefined;

  return (
    <div
      ref={hostRef}
      data-viewer-stage="true"
      style={{
        touchAction: "none",
        cursor: panning ? "grabbing" : "grab",
        ...(surface ? { backgroundColor: surface } : {})
      }}
      className="absolute inset-0 overflow-hidden bg-panel select-none"
    >
      <svg
        style={{
          display: "block",
          overflow: "visible",
          width: "100%",
          height: "100%",
          transform: cssTransform,
          transformOrigin: "0 0",
          "--fish-zoom": camera.zoom
        }}
      >
        <g transform={stageTransform} data-stage-transform="true">
          <rect
            x={0}
            y={0}
            width={canvas?.width ?? 1920}
            height={canvas?.height ?? 1080}
            fill={background}
          />
          {!suspended && viewportBox && (
            <DocumentStage
              elements={elements}
              allElements={allElements}
              docRef={docRef}
              zoom={camera.zoom}
              viewportBox={viewportBox}
              assets={docRef.current.assets}
              frameTitles={false}
              presentMode={false}
            />
          )}
        </g>
      </svg>
    </div>
  );
}
