import { useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { registerPresentStage, unregisterPresentStage } from "../../core/engine/active-scene";
import type { BitmapCache } from "../../core/engine/bitmap-cache";
import { compileRenderScene, type RenderScene } from "../../core/engine/scene-graph";
import { CanvasStage } from "../canvas/CanvasStage";
import {
  collectMountedMediaIds,
  computeMediaLayerSplit,
  EmbeddedMediaOverlay
} from "../canvas/EmbeddedMediaOverlay";
import { useRefEffect } from "../hooks/lifecycle";

export interface PresentCanvasStageProps {
  elements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  pan: { x: number; y: number };
  zoom: number;
  backgroundColor?: string;
  width?: number;
  height?: number;
  opacity?: number;
  zIndex?: number;
  stageAttr?: string;
  className?: string;
  style?: Record<string, string | number | undefined>;
  isGesturing?: boolean;
  sharedBitmaps?: BitmapCache | null;
  applyNodeState?: (el: DesignElement) => DesignElement;
  onStageRef?: (el: HTMLDivElement | null) => void;
  onSceneReady?: (scene: RenderScene) => void;
}

const noop = () => {};
const EMPTY_SET = new Set<string>();

export function PresentCanvasStage({
  elements,
  doc,
  docRef,
  pan,
  zoom,
  backgroundColor = "transparent",
  width,
  height,
  opacity,
  zIndex,
  stageAttr,
  className = "absolute inset-0 h-full w-full",
  style,
  isGesturing = false,
  sharedBitmaps,
  applyNodeState,
  onStageRef,
  onSceneReady
}: PresentCanvasStageProps) {
  const sceneRef = useRef<RenderScene | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const regKeyRef = useRef<symbol | null>(null);
  if (!regKeyRef.current) regKeyRef.current = Symbol("present-stage");

  const scene = useMemo(
    () => compileRenderScene(doc, elements, { applyNodeState }),
    [doc, elements, applyNodeState]
  );

  const mediaSplit = useMemo(() => {
    if (!scene.hasMediaNodes) return null;
    const mounted = collectMountedMediaIds(elements, doc, {
      presentMode: true,
      zoom
    });
    return computeMediaLayerSplit(scene, mounted);
  }, [elements, doc, zoom, scene]);

  const syncRegistration = () => {
    const el = hostRef.current;
    const activeScene = sceneRef.current;
    if (el && activeScene && regKeyRef.current) {
      registerPresentStage(regKeyRef.current, { el, scene: activeScene, pan, zoom });
    }
  };

  const handleSceneReady = (readyScene: RenderScene) => {
    sceneRef.current = readyScene;
    syncRegistration();
    onSceneReady?.(readyScene);
  };

  const regHost = useRefEffect<HTMLDivElement>(
    (el) => {
      hostRef.current = el;
      onStageRef?.(el);
      syncRegistration();
      return () => {
        onStageRef?.(null);
        if (regKeyRef.current) unregisterPresentStage(regKeyRef.current);
      };
    },
    [pan.x, pan.y, zoom, elements, doc]
  );

  return (
    <div
      ref={regHost}
      data-present-stage={stageAttr}
      data-present-canvas="true"
      className={className}
      style={{
        ...(width !== undefined ? { width: `${width}px` } : {}),
        ...(height !== undefined ? { height: `${height}px` } : {}),
        ...(opacity !== undefined ? { opacity } : {}),
        ...(zIndex !== undefined ? { zIndex } : {}),
        position: width !== undefined ? "relative" : "absolute",
        overflow: "hidden",
        ...style
      }}
    >
      <CanvasStage
        doc={doc}
        docRef={docRef}
        elements={elements}
        scene={scene}
        pan={pan}
        zoom={zoom}
        isGesturing={isGesturing}
        directRender={true}
        presentMode={true}
        sharedBitmaps={sharedBitmaps}
        backgroundColor={backgroundColor}
        hiddenIds={mediaSplit?.aboveMediaIds ?? null}
        applyNodeState={applyNodeState}
        onElementMouseDown={noop}
        onSceneReady={handleSceneReady}
      />
      {scene.hasMediaNodes && (
        <EmbeddedMediaOverlay
          elements={elements}
          doc={doc}
          docRef={docRef}
          pan={pan}
          zoom={zoom}
          viewportBox={null}
          selectedIds={EMPTY_SET}
          setSelectedIds={noop}
          activeTool="select"
          presentMode={true}
          onElementMouseDown={noop}
        />
      )}
      {mediaSplit && (
        <CanvasStage
          doc={doc}
          docRef={docRef}
          elements={elements}
          scene={scene}
          pan={pan}
          zoom={zoom}
          isGesturing={isGesturing}
          directRender={true}
          presentMode={true}
          sharedBitmaps={sharedBitmaps}
          backgroundColor="transparent"
          hiddenIds={mediaSplit.belowAndMediaIds}
          isOverlayLayer={true}
          onElementMouseDown={noop}
        />
      )}
    </div>
  );
}
