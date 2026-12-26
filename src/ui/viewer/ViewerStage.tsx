import type { Ref } from "preact";
import { useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignElement, Page } from "../../core/dsl/types";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
import type { ViewportBox } from "../../core/geometry/cull";
import { hasExplicitCanvasSize } from "../../core/geometry/page-bounds";
import { compileRenderScene, type RenderScene } from "../../core/engine/scene-graph";
import { CanvasStage } from "../canvas/CanvasStage";
import {
  collectMountedMediaIds,
  computeMediaLayerSplit,
  EmbeddedMediaOverlay
} from "../canvas/EmbeddedMediaOverlay";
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
  onSceneReady?: (scene: RenderScene) => void;
}

const NO_SELECTION: Set<string> = new Set();
const noop = () => {};

export function ViewerStage({
  hostRef,
  page,
  elements,
  allElements,
  docRef,
  camera,
  viewportBox,
  panning,
  suspended = false,
  onSceneReady
}: ViewerStageProps) {
  const doc = docRef.current;
  const canvas = page.canvas ?? doc.canvas;
  const explicitCanvas = hasExplicitCanvasSize(canvas);
  const surface = canvas?.background?.type === "solid" ? canvas.background.color : null;
  const background = surface ?? DEFAULT_CANVAS_BACKGROUND;
  const overlaySvgRef = useRef<SVGSVGElement | null>(null);
  const dummyContainerRef = useRef<HTMLDivElement | null>(null);

  const renderScene = useMemo(
    () => (!suspended ? compileRenderScene(doc, elements) : null),
    [suspended, doc, elements]
  );

  const hasMedia = useMemo(
    () => allElements.some((el) => el.visible !== false && (el.type === "html" || el.type === "video")),
    [allElements]
  );

  const mediaSplit = useMemo(() => {
    if (suspended || !hasMedia || !renderScene) return null;
    const mounted = collectMountedMediaIds(elements, doc, {
      presentMode: false,
      zoom: camera.zoom,
      selectedIds: NO_SELECTION,
      interactiveMediaId: null,
      isGesturing: panning,
      viewportBox
    });
    return computeMediaLayerSplit(renderScene, mounted);
  }, [suspended, hasMedia, renderScene, elements, doc, camera.zoom, viewportBox]);

  const bgColor = surface ? surface : !explicitCanvas ? background : "rgb(var(--fish-paper))";

  return (
    <div
      ref={hostRef}
      data-viewer-stage="true"
      data-viewer-page={page.id}
      data-camera-zoom={String(Math.round(camera.zoom * 1000) / 1000)}
      data-camera-x={String(Math.round(camera.pan.x))}
      data-camera-y={String(Math.round(camera.pan.y))}
      style={{
        touchAction: "none",
        cursor: panning ? "grabbing" : "grab",
        ...(surface ? { backgroundColor: surface } : !explicitCanvas ? { backgroundColor: background } : {})
      }}
      className="absolute inset-0 overflow-hidden bg-panel select-none"
    >
      {!suspended && (
        <CanvasStage
          elements={elements}
          doc={doc}
          docRef={docRef}
          scene={renderScene}
          zoom={camera.zoom}
          pan={camera.pan}
          isGesturing={panning}
          backgroundColor={bgColor}
          hiddenIds={mediaSplit?.aboveMediaIds ?? null}
          onElementMouseDown={noop}
          overlaySvgRef={overlaySvgRef}
          onSceneReady={onSceneReady}
        />
      )}
      {!suspended && hasMedia && (
        <EmbeddedMediaOverlay
          elements={elements}
          doc={doc}
          docRef={docRef}
          pan={camera.pan}
          zoom={camera.zoom}
          viewportBox={viewportBox}
          selectedIds={NO_SELECTION}
          setSelectedIds={noop}
          activeTool="select"
          interactiveMediaId={null}
          isGesturing={panning}
          canvasContainerRef={dummyContainerRef}
          onEmbedWheel={noop}
          onElementMouseDown={noop}
        />
      )}
      {!suspended && mediaSplit && (
        <CanvasStage
          elements={elements}
          doc={doc}
          docRef={docRef}
          scene={renderScene}
          zoom={camera.zoom}
          pan={camera.pan}
          isGesturing={panning}
          backgroundColor="transparent"
          hiddenIds={mediaSplit.belowAndMediaIds}
          isOverlayLayer={true}
          onElementMouseDown={noop}
        />
      )}
    </div>
  );
}
