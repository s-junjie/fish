import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { useSettledValue } from "../hooks/useSettledValue";
import { DesignDocument, DesignElement, FrameElement, TextElement, PathElement, VectorNetwork, VectorPt } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { GuideLine } from "../../core/geometry/snap-guides";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { DocumentStage } from "./DocumentStage";
import { CanvasStage } from "./CanvasStage";
import { hitTestScene } from "../../core/engine/hit-test";
import type { RenderScene } from "../../core/engine/scene-graph";
import { EmbeddedMediaOverlay } from "./EmbeddedMediaOverlay";
import { CanvasChromeAndSpecialOverlay, collectSpecialSvgNodeIds } from "./CanvasChromeAndSpecialOverlay";
import { InlineTextEditOverlay } from "./InlineTextEditOverlay";
import { SelectionOverlay } from "./SelectionOverlay";
import { useInspectorOverlayHidden } from "../hooks/inspector-activity";
import { tidyBadgeReach } from "./SmartSelectionOverlay";
import { ImageCropOverlay } from "./ImageCropOverlay";
import type { GradientHandle } from "../hooks/canvas-gestures/gradient-gesture";
import type { MarqueeRect } from "../hooks/useCanvasGestures";
import type { CropCorner, CropHandle } from "../../core/geometry/image-crop";
import { imageCropTarget } from "../hooks/image-crop-edit";
import { useSignalValue } from "../hooks/useSignalValue";
import { activeMediaId, canvasElementDragging, canvasGestureArmed } from "../workspace-state";
import { MeasureResult } from "../../core/geometry/measure-guides";
import { LIVE_CHROME_SELECTOR } from "../../core/chrome-markers";
import { documentNeedsFilterLod } from "./filter-lod-presence";
import { MeasurementOverlay } from "./MeasurementOverlay";
import { GridCellOverlay } from "./GridCellOverlay";
import { LayoutGuideLayer } from "./LayoutGuideLayer";
import { SpacingOverlay } from "./SpacingOverlay";
import { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import type { PaddingSide } from "../../core/geometry/padding-handles";
import { VectorEditOverlay } from "./vector-edit/VectorEditOverlay";
import { vectorBendModSignal, vectorModeCursor } from "./vector-edit/vector-cursors";
import { ViewportBox } from "../../core/geometry/cull";
import { ShapeDraftGeometry } from "../../core/geometry/shape-creation";
import type { VectorEditTool } from "../../core/tools";
import { ShapeDrawOverlay } from "./ShapeDrawOverlay";
import { HoverOutlineOverlay } from "./HoverOutlineOverlay";
import { elementAABB } from "../../core/geometry/element-bounds";
import { resolvePageExportBounds } from "../../core/geometry/page-bounds";
import { findElementById, isContainer } from "../../core/geometry/tree-ops";
import { identityMatrix } from "../../core/geometry/matrix";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { worldMatrixOf, worldShapeMatrixOf } from "../../core/interactions/component-swap";
import { openLinkFromEvent } from "../link-activation";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
import { t } from "../../i18n";
import { CANVAS_SELECT, withAlpha } from "./canvas-colors";
import { pageNeedsBackdropSafeStage } from "./stage-transform-mode";
import { MorphPairOverlay } from "./MorphPairOverlay";
import { FlowConnectionsOverlay } from "./FlowConnectionsOverlay";
import { OverlayPositionOverlay } from "./OverlayPositionOverlay";
import { applyBackdropLod } from "./backdrop-lod";
import { applyShadowLod } from "./shadow-lod";
import { matchSlides } from "../../core/presentation/morph";
import { presentationFrames, nextSlideOf } from "../../core/presentation/frames";
import { resolveSlide } from "../../core/presentation/slide";
import { layoutOf } from "../../core/dsl/layout-flat";
import { isSlideHost } from "../../core/dsl/slide";
import { CommentsOverlay, type CommentsOverlayProps } from "./CommentsOverlay";
import { useCanvasFileDrop } from "../hooks/useCanvasFileDrop";
import { applyPreviewElementState, type ElementEditState } from "../../core/prototype/element-states";
import { enterPage } from "../../core/assets/render-uri";

const HIT_ZOOM_SETTLE_MS = 100;

interface CanvasAreaProps {
  canvasContainerRef: { current: HTMLDivElement | null };
  canvasSizeHost?: (el: HTMLDivElement | null) => void;
  isCanvasOnlyView?: boolean;
  shapeDraft?: ShapeDraftGeometry | null;
  doc: DesignDocument;
  allElements: DesignElement[];
  docRef: { current: DesignDocument };
  zoom: number;
  pan: { x: number; y: number };
  headlessOrigin?: { x: number; y: number } | null;
  viewportBox?: ViewportBox | null;
  isCanvasPanning: boolean;
  isPanMode: boolean;
  activeTool: string;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  selectedElements: DesignElement[];
  primarySelected: DesignElement | null;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  activeGuides: GuideLine[];
  marqueeRect: MarqueeRect | null;
  measurement?: MeasureResult | null;
  smartSelection?: SmartSelectionInfo | null;
  isSmartDragActive?: boolean;
  isGapDragActive?: boolean;
overlaySuppressed?: boolean;
presentActive?: boolean;
showMorphLines?: boolean;
morphHighlightId?: string | null;
  swapDropBox?: { x: number; y: number; width: number; height: number } | null;
  onGapDragStart?: (e: any, handleId: string) => void;
  onPaddingDragStart?: (e: any, frameId: string, side: PaddingSide) => void;
  onTidySpacing?: (axis: "x" | "y") => void;
  onDotDragStart?: (e: any, dot: any) => void;
  editingPathElement?: PathElement | null;
  vectorTool?: VectorEditTool;
  activeVertexId?: number | null;
  activeOutTangent?: VectorPt | null;
  selectedVertexIds?: Set<number>;
  selectedSegmentIds?: Set<number>;
  selectedRegionIdxs?: Set<number>;
  onSelectOnlyVertex?: (idx: number) => void;
  onToggleVertex?: (idx: number) => void;
  onSelectOnlySegment?: (idx: number) => void;
  onToggleSegment?: (idx: number) => void;
  onSelectOnlyRegion?: (idx: number) => void;
  onToggleRegion?: (idx: number) => void;
  onSetActiveVertex?: (vIdx: number | null, outTan?: VectorPt | null) => void;
  onStartPenAt?: (worldPt: VectorPt) => PathElement;
  onCommitNetwork?: (net: VectorNetwork, transient?: boolean, extraPatch?: Partial<PathElement>) => void;
  onCommitNetworkById?: (id: string, net: VectorNetwork, transient?: boolean, extraPatch?: Partial<PathElement>) => void;
  onDeleteSelection?: () => void;
  onHealDeleteSelection?: () => void;
  onJoinSelection?: () => void;
  onNudgeSelection?: (dx: number, dy: number) => void;
  onExitPathEdit?: (forceExit?: boolean) => void;
  dragOverFrameId: string | null;
hoverSelectId: string | null;
dropSlot?: { parentId?: string; x: number; y: number; width: number; height: number } | null;
  editingCanvasTextId: string | null;
  canvasTextDraft: string;
  setCanvasTextDraft: (s: string, edit?: TextEditRange) => void;
  canvasTextInputRef: { current: HTMLTextAreaElement | null };
  onCanvasMouseDown: (e: any) => void;
  onCanvasMouseMove: (e: any) => void;
  onCanvasMouseLeave: () => void;
  onWheel: (e: any) => void;
  onCanvasClick: (e: any) => void;
  onElementMouseDown: (e: any, el: DesignElement) => void;
onSetStartFrame?: (id: string) => void;
  onResizePointerDown: (e: any, type: any, el: DesignElement) => void;
  onMultiResizePointerDown?: (e: any, type: any, ids: Set<string>) => void;
  onRotatePointerDown: (e: any, corner: any, el: DesignElement, angleOffset: number) => void;
  onEndpointPointerDown: (e: any, el: DesignElement, which: "start" | "end") => void;
  onRadiusPointerDown: (e: any, el: DesignElement) => void;
  onStartOffsetPointerDown?: (e: any, el: DesignElement) => void;
  onGradientHandlePointerDown?: (
    e: any,
    el: DesignElement,
    paintIndex: number,
    which: GradientHandle,
    stack: "fills" | "strokes"
  ) => void;
  onGradientStopPointerDown?: (
    e: any,
    el: DesignElement,
    paintIndex: number,
    stopIndex: number,
    stack: "fills" | "strokes"
  ) => void;
  onGradientStopInsert?: (e: any, el: DesignElement, paintIndex: number, stack: "fills" | "strokes") => void;
  onGradientStopDelete?: (
    el: DesignElement,
    paintIndex: number,
    stopIndex: number,
    stack: "fills" | "strokes"
  ) => boolean;
onCropMovePointerDown?: (e: any, el: DesignElement, paintIndex: number) => void;
  onCropHandlePointerDown?: (e: any, el: DesignElement, paintIndex: number, handle: CropHandle) => void;
  onCropRotatePointerDown?: (
    e: any,
    el: DesignElement,
    paintIndex: number,
    corner: CropCorner,
    baseAngle: number
  ) => void;
  onOnPathTextBounds?: (id: string, box: { x: number; y: number; width: number; height: number }) => void;
  onStartCanvasTextEdit: (el: TextElement) => void;
  onTextSelect?: (range: { start: number; end: number } | null) => void;
  onCommitCanvasText: () => void;
  onCancelCanvasText: () => void;
  onUndoCanvasText?: () => string | null;
  onRedoCanvasText?: () => string | null;
  onInsertImage?: (file: File | Blob, worldX: number, worldY: number) => void;
onAssetDrop?: (payloadJson: string, worldX: number, worldY: number, swap?: boolean) => void;
onImportFiles?: (files: File[]) => void;
  onPathDragStart?: () => void;
  onPathDragEnd?: () => void;
  onCustomOverlayDragStart?: () => void;
  onCustomOverlayDragEnd?: () => void;
  onCustomOverlayOffsetChange?: (interactionIndex: number, x: number, y: number, commit?: boolean) => void;
  onCustomOverlayResize?: (
    interactionIndex: number,
    x: number,
    y: number,
    width: number,
    height: number,
    commit?: boolean
  ) => void;
prototypeMode?: boolean;
  onFlowConnect?: (targetFrameId: string, action: "navigate" | "open-overlay") => void;
  onFlowEdgeSelect?: (sourceId: string, index: number) => void;
frameResizeKey?: boolean;
  onContextMenu?: (e: any) => void;
  commentsOverlayProps?: CommentsOverlayProps | null;
  editingElementState?: ElementEditState;
  booleanPreview?: boolean;
}

const NO_SELECTION: Set<string> = new Set();
const noop = () => {};
const EMPTY_ANCHOR_SELECTION = new Set<number>();

function SelectionOverlayGate(props: {
  suppressed?: boolean;
  children: preact.ComponentChildren;
}) {
  const inspectorHidden = useInspectorOverlayHidden();
  if (props.suppressed || inspectorHidden) return null;
  return (
    <g data-overlay="true" data-selection-overlay="true">
      {props.children}
    </g>
  );
}

export function CanvasArea({
  canvasContainerRef,
  canvasSizeHost,
  isCanvasOnlyView,
  headlessOrigin,
  shapeDraft,
  doc,
  allElements,
  docRef,
  zoom,
  pan,
  viewportBox,
  isCanvasPanning,
  isPanMode,
  activeTool,
  selectedIds,
  setSelectedIds,
  selectedElements,
  primarySelected,
  multiBounds,
  activeGuides,
  marqueeRect,
  measurement,
  smartSelection,
  isSmartDragActive,
  isGapDragActive,
  overlaySuppressed,
  presentActive,
  showMorphLines = true,
  morphHighlightId,
  swapDropBox,
  onGapDragStart,
  onPaddingDragStart,
  onTidySpacing,
  onDotDragStart,
  editingPathElement,
  vectorTool = "move",
  activeVertexId = null,
  activeOutTangent = null,
  selectedVertexIds,
  selectedSegmentIds,
  selectedRegionIdxs,
  onSelectOnlyVertex,
  onToggleVertex,
  onSelectOnlySegment,
  onToggleSegment,
  onSelectOnlyRegion,
  onToggleRegion,
  onSetActiveVertex,
  onStartPenAt,
  onCommitNetwork,
  onCommitNetworkById,
  onDeleteSelection,
  onHealDeleteSelection,
  onJoinSelection,
  onNudgeSelection,
  onExitPathEdit,
  dragOverFrameId,
  hoverSelectId,
  dropSlot,
  editingCanvasTextId,
  canvasTextDraft,
  setCanvasTextDraft,
  canvasTextInputRef,
  onCanvasMouseDown,
  onCanvasMouseMove,
  onCanvasMouseLeave,
  onWheel,
  onCanvasClick,
  onElementMouseDown,
  onSetStartFrame,
  onResizePointerDown,
  onMultiResizePointerDown,
  onRotatePointerDown,
  onEndpointPointerDown,
  onRadiusPointerDown,
  onStartOffsetPointerDown,
  onGradientHandlePointerDown,
  onGradientStopPointerDown,
  onGradientStopInsert,
  onGradientStopDelete,
  onCropMovePointerDown,
  onCropHandlePointerDown,
  onCropRotatePointerDown,
  onOnPathTextBounds,
  onStartCanvasTextEdit,
  onTextSelect,
  onCommitCanvasText,
  onCancelCanvasText,
  onUndoCanvasText,
  onRedoCanvasText,
  onInsertImage,
  onAssetDrop,
  onImportFiles,
  onPathDragStart,
  onPathDragEnd,
  onCustomOverlayDragStart,
  onCustomOverlayDragEnd,
  onCustomOverlayOffsetChange,
  onCustomOverlayResize,
  prototypeMode = false,
  booleanPreview = false,
  onFlowConnect,
  onFlowEdgeSelect,
  frameResizeKey,
  onContextMenu,
  commentsOverlayProps,
  editingElementState = "default"
}: CanvasAreaProps) {
  const containerHost = useRefEffect<HTMLDivElement>((el) => {
    canvasContainerRef.current = el;
    canvasSizeHost?.(el);
    const rectObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            containerRectRef.current = null;
          })
        : null;
    rectObserver?.observe(el);
    return () => {
      rectObserver?.disconnect();
      if (canvasContainerRef.current === el) canvasContainerRef.current = null;
      canvasSizeHost?.(null);
    };
  }, [canvasSizeHost]);
  const isMeasuring = Boolean(measurement);

  const flowConnectSource =
    prototypeMode &&
    selectedElements.length === 1 &&
    primarySelected &&
    findElementById(getActivePage(doc).children, primarySelected.id)
      ? primarySelected
      : null;

const morphTarget =
    prototypeMode && showMorphLines && primarySelected && isSlideHost(primarySelected)
      ? primarySelected
      : null;
  const morphPairs = useMemo(() => {
    if (!morphTarget) return null;
    if (resolveSlide(morphTarget.slide).transition !== "morph") return null;
    const frames = presentationFrames(doc);
    const fromFrame = frames.find((f) => f.id === morphTarget.id);
    const next = nextSlideOf(frames, morphTarget.id);
    if (!fromFrame || !next) return null;
    const fromEl = fromFrame.elements[0];
    return {
      match: matchSlides(morphTarget, next),
      fromOrigin: { x: fromEl.x, y: fromEl.y },
      toOrigin: { x: next.x, y: next.y }
    };
  }, [doc, morphTarget]);

const transformLocked = Boolean(
    primarySelected && (primarySelected as { __instanceId?: string }).__instanceId
  );

const cropTarget = useSignalValue(imageCropTarget);
  const cropElement = cropTarget ? findElementById(getActivePage(doc).children, cropTarget.elId) ?? null : null;
  const isVectorBendMod = useSignalValue(vectorBendModSignal);
  const canvasVectorCursor =
    !isCanvasOnlyView && !isCanvasPanning && !isPanMode && (editingPathElement || activeTool === "path")
      ? vectorModeCursor(
          editingPathElement
            ? (vectorTool === "move" || vectorTool === "pen") && isVectorBendMod
              ? "bend"
              : vectorTool
            : "pen"
        )
      : undefined;

  const gridOverlayIds = new Set<string>();
  if (
    selectedElements.length === 1 &&
    primarySelected &&
    isContainer(primarySelected) &&
    layoutOf(primarySelected)?.mode === "grid"
  ) {
    gridOverlayIds.add(primarySelected.id);
  }
  for (const id of [dropSlot?.parentId, dragOverFrameId]) {
    if (!id || gridOverlayIds.has(id)) continue;
    const el = findElementById(allElements, id);
    if (el && isContainer(el) && layoutOf(el)?.mode === "grid") gridOverlayIds.add(id);
  }

const smartHoverBox = (() => {
    const frame =
      smartSelection?.parentFrame ??
      (selectedElements.length === 1 &&
      primarySelected &&
      primarySelected.type === "frame" &&
      primarySelected.visible !== false &&
      layoutOf(primarySelected)
        ? (primarySelected as FrameElement)
        : null);
    if (frame) {
      return transformBoundsToAABB(elementAABB(frame), worldMatrixOf(doc, frame))!;
    }
    if (multiBounds) {
const reach = tidyBadgeReach(smartSelection?.unevenAxes.length ?? 0) / zoom;
      return {
        x: multiBounds.minX,
        y: multiBounds.minY,
        width: multiBounds.width + reach,
        height: multiBounds.height
      };
    }
    return null;
  })();
  const smartHoverKey = smartHoverBox
    ? `${smartHoverBox.x}|${smartHoverBox.y}|${smartHoverBox.width}|${smartHoverBox.height}`
    : "";

  const [smartHover, setSmartHover] = useState(false);
  const smartHoverRef = useRef(false);
  const containerRectRef = useRef<DOMRect | null>(null);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const rootSvgRef = useRef<SVGSVGElement | null>(null);
  const renderSceneRef = useRef<RenderScene | null>(null);

  const evaluateSmartHover = (clientX: number, clientY: number) => {
    const box = smartHoverBox;
    let inside = false;
    if (box) {
      const container = canvasContainerRef.current;
      if (container && !containerRectRef.current) {
        containerRectRef.current = container.getBoundingClientRect();
      }
      const rect = containerRectRef.current;
      if (rect) {
        const worldX = (clientX - rect.left - pan.x) / zoom;
        const worldY = (clientY - rect.top - pan.y) / zoom;
        const pad = 12 / zoom;
        inside =
          worldX >= box.x - pad &&
          worldX <= box.x + box.width + pad &&
          worldY >= box.y - pad &&
          worldY <= box.y + box.height + pad;
      }
    }
    if (inside !== smartHoverRef.current) {
      smartHoverRef.current = inside;
      setSmartHover(inside);
    }
  };

  const svgHost = useRefEffect<SVGSVGElement>((el) => {
    rootSvgRef.current = el;
    const p = lastPointerRef.current;
    if (p) evaluateSmartHover(p.x, p.y);
    return () => {
      if (rootSvgRef.current === el) rootSvgRef.current = null;
    };
  }, [smartHoverKey]);

  const activePage = getActivePage(doc);
  const pageHost = useRefEffect<SVGGElement>(() => {
    enterPage(activePage.id);
  }, [activePage.id]);

  const { handleDragOver, handleDrop } = useCanvasFileDrop({
    canvasContainerRef,
    pan,
    zoom,
    enabled: !isCanvasOnlyView,
    onInsertImage,
    onAssetDrop,
    onImportFiles
  });

  const handleCanvasPointerMove = (e: any) => {
    if (typeof e.clientX === "number") {
      lastPointerRef.current = { x: e.clientX, y: e.clientY };
    }
    evaluateSmartHover(e.clientX, e.clientY);
  };

  const pageCanvas = activePage.canvas || doc.canvas;
  const usesDefaultBg =
    !pageCanvas.background ||
    (pageCanvas.background.type === "solid" &&
      !pageCanvas.background.tokenId &&
      pageCanvas.background.color.toLowerCase() === DEFAULT_CANVAS_BACKGROUND.toLowerCase());
  const canvasBgColor = pageCanvas.background?.type === "solid" ? pageCanvas.background.color : DEFAULT_CANVAS_BACKGROUND;
  const editorBgColor = usesDefaultBg ? "rgb(var(--fish-paper))" : canvasBgColor;
  const canvasOnlyBounds = useMemo(
    () => (isCanvasOnlyView ? resolvePageExportBounds(doc, activePage) : null),
    [isCanvasOnlyView, doc, activePage]
  );
  const effectiveOrigin = isCanvasOnlyView
    ? headlessOrigin ??
      (canvasOnlyBounds && (canvasOnlyBounds.x !== 0 || canvasOnlyBounds.y !== 0)
        ? { x: canvasOnlyBounds.x, y: canvasOnlyBounds.y }
        : null)
    : null;

const [hitZoomAtMount] = useState(zoom);
  const settledZoom = useSettledValue(zoom, HIT_ZOOM_SETTLE_MS);
  const settledPan = useSettledValue(pan, HIT_ZOOM_SETTLE_MS);
  const hitZoom = isCanvasOnlyView ? hitZoomAtMount : settledZoom;
  const tiltGesture = !isCanvasOnlyView && zoom !== settledZoom;
  const isViewportGesturing =
    !isCanvasOnlyView &&
    (isCanvasPanning || tiltGesture || pan.x !== settledPan.x || pan.y !== settledPan.y);
  const needsFilterLod = useMemo(() => documentNeedsFilterLod(docRef.current), [docRef.current]);

  const useCanvasEngine = !isCanvasOnlyView;
  const isDraggingElement = useSignalValue(canvasElementDragging);
  const isGestureArmed = useSignalValue(canvasGestureArmed);
  const activeMedia = useSignalValue(activeMediaId);

  const staleActiveMedia =
    Boolean(activeMedia) &&
    (Boolean(presentActive) ||
      activeTool !== "select" ||
      selectedIds.size !== 1 ||
      !selectedIds.has(activeMedia!));
  useMemo(() => {
    if (!staleActiveMedia) return;
    queueMicrotask(() => {
      if (activeMediaId.value === activeMedia) activeMediaId.value = null;
    });
  }, [staleActiveMedia, activeMedia]);

  const interactiveMediaId =
    !presentActive &&
    !isPanMode &&
    !isCanvasPanning &&
    !isDraggingElement &&
    !isGestureArmed &&
    activeTool === "select" &&
    selectedIds.size === 1 &&
    primarySelected &&
    activeMedia === primarySelected.id &&
    (primarySelected.type === "html" || primarySelected.type === "video")
      ? primarySelected.id
      : null;

  const pageNeedsGroup = useMemo(
    () =>
      useCanvasEngine
        ? false
        : pageNeedsBackdropSafeStage(activePage.children, isCanvasOnlyView ? undefined : settledZoom),
    [activePage.children, isCanvasOnlyView, settledZoom, useCanvasEngine]
  );
  const stageNeedsGroup = isCanvasOnlyView || (pageNeedsGroup && !isViewportGesturing);
  const stageElements = useMemo(
    () =>
      isCanvasOnlyView || editingElementState === "default"
        ? activePage.children
        : applyPreviewElementState(activePage.children, selectedIds, editingElementState, docRef.current),
    [isCanvasOnlyView, editingElementState, activePage.children, selectedIds, docRef]
  );

  const specialSvgIds = useMemo(
    () => (useCanvasEngine && !presentActive ? collectSpecialSvgNodeIds(stageElements) : null),
    [useCanvasEngine, presentActive, stageElements]
  );

const editingPathShapeMatrix = useMemo(
    () => (editingPathElement ? worldShapeMatrixOf(doc, editingPathElement) : null),
    [doc, editingPathElement]
  );

  const stageTransform = stageNeedsGroup
    ? isCanvasOnlyView
      ? effectiveOrigin
        ? `translate(${-effectiveOrigin.x}, ${-effectiveOrigin.y})`
        : undefined
      : `translate(${pan.x}, ${pan.y}) scale(${zoom})`
    : undefined;

useLayoutEffect(() => {
    if (isCanvasOnlyView) return;
    const svg = rootSvgRef.current;
    if (!svg) return;
    for (const el of svg.querySelectorAll<SVGElement>(LIVE_CHROME_SELECTOR)) {
      el.style.setProperty("--fish-zoom", String(zoom));
    }
  }, [zoom, isCanvasOnlyView]);

useLayoutEffect(() => {
    if (isCanvasOnlyView || !needsFilterLod) return;
    const svg = rootSvgRef.current;
    if (!svg) return;
    applyBackdropLod(svg, zoom, isViewportGesturing);
    applyShadowLod(svg, zoom);
  }, [zoom, isViewportGesturing, isCanvasOnlyView, needsFilterLod, doc, viewportBox]);

  return (
    <div
      ref={containerHost}
      data-canvas-root="true"
      data-canvas-only={isCanvasOnlyView ? "true" : undefined}
      onMouseDown={
        isCanvasOnlyView
          ? undefined
          : (e: any) => {
              containerRectRef.current = null;
              onCanvasMouseDown(e);
            }
      }
      onMouseMove={
        isCanvasOnlyView
          ? undefined
          : (e: any) => {
              onCanvasMouseMove(e);
              handleCanvasPointerMove(e);
            }
      }
      onMouseLeave={isCanvasOnlyView ? undefined : onCanvasMouseLeave}
      onWheel={isCanvasOnlyView ? undefined : onWheel}
      onClick={
isCanvasOnlyView ? (e: any) => void openLinkFromEvent(e) : onCanvasClick
      }
      onContextMenu={isCanvasOnlyView ? undefined : onContextMenu}
      onDragOver={isCanvasOnlyView ? undefined : handleDragOver}
      onDrop={isCanvasOnlyView ? undefined : handleDrop}
      style={
        isCanvasOnlyView
          ? {
              position: "absolute",
              top: 0,
              left: 0,
              ...(headlessOrigin
                ? { width: "100vw", height: "100vh", minWidth: "100vw", minHeight: "100vh" }
                : {
                    width: `${canvasOnlyBounds!.width}px`,
                    height: `${canvasOnlyBounds!.height}px`
                  }),
              backgroundColor: canvasBgColor,
              overflow: "hidden",
              margin: 0,
              padding: 0
            }
            : {
                backgroundColor: editorBgColor,
                contain: "layout paint",
                isolation: "isolate",
                ...(canvasVectorCursor ? { cursor: canvasVectorCursor } : {})
              }
      }
      className={
        isCanvasOnlyView
          ? "relative"
          : `absolute inset-0 overflow-hidden transition-colors duration-base ease-snap ${
              isCanvasPanning
                ? "cursor-grabbing"
                : isPanMode
                ? "cursor-grab"
                : canvasVectorCursor
                ? ""
                : activeTool === "text-on-path" ||
                  activeTool === "rect" ||
                  activeTool === "ellipse" ||
                  activeTool === "line" ||
                  activeTool === "arrow" ||
                  activeTool === "polygon" ||
                  activeTool === "star" ||
                  activeTool === "frame" ||
                  activeTool === "section" ||
                  activeTool === "comment"
                ? "cursor-crosshair"
                : activeTool === "text"
                ? "cursor-text"
                : "cursor-default"
            }`
      }
    >
      {useCanvasEngine && !presentActive && (
        <CanvasStage
          elements={stageElements}
          doc={doc}
          docRef={docRef}
          zoom={zoom}
          pan={pan}
          isGesturing={isViewportGesturing}
          backgroundColor={editorBgColor}
          editingCanvasTextId={editingCanvasTextId}
          hiddenIds={specialSvgIds}
          booleanPreview={booleanPreview}
          onElementMouseDown={onElementMouseDown}
          onDoubleClickElement={(_e, el) => {
            if (el.type === "text") {
              onStartCanvasTextEdit(el as TextElement);
            } else if (
              !isContainer(el) &&
              el.type !== "instance" &&
              !(el as { __instanceId?: string }).__instanceId
            ) {
              setSelectedIds(new Set([el.id]));
            }
          }}
          overlaySvgRef={rootSvgRef}
          onSceneReady={(scene) => {
            renderSceneRef.current = scene;
          }}
        />
      )}
      <svg
        ref={svgHost}
        style={
          isCanvasOnlyView
            ? {
                ...(headlessOrigin
                  ? { width: "100vw", height: "100vh", minWidth: "100vw", minHeight: "100vh" }
                  : {
                      width: `${canvasOnlyBounds!.width}px`,
                      height: `${canvasOnlyBounds!.height}px`
                    }),
                display: "block",
                "--fish-zoom": 1
              }
            : {
                overflow: "visible",
                display: "block",
                ...(stageNeedsGroup
                  ? {}
                  : {
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                      transformOrigin: "0 0"
                    }),
                "--fish-zoom": hitZoom
              }
        }
        className={
          isCanvasOnlyView
            ? ""
            : "absolute inset-0 w-full h-full pointer-events-none"
        }
      >
        <g
          ref={pageHost}
          transform={stageTransform}
          data-stage-transform="true"
          style={useCanvasEngine ? { pointerEvents: "auto" } : undefined}
        >
          {!presentActive && !useCanvasEngine && (
            <DocumentStage
              elements={stageElements}
              allElements={allElements}
              docRef={docRef}
              zoom={isCanvasOnlyView ? 1 : zoom}
              tiltGesture={tiltGesture}
              viewportBox={isCanvasOnlyView ? null : viewportBox}
              frameTitles={!isCanvasOnlyView}
              startFrameTag={!isCanvasOnlyView && prototypeMode}
              skipFrameTag={!isCanvasOnlyView && prototypeMode}
              assets={docRef.current.assets}
              selectedIds={isCanvasOnlyView ? NO_SELECTION : selectedIds}
              setSelectedIds={isCanvasOnlyView ? noop : setSelectedIds}
              activeTool={activeTool}
              dragOverFrameId={isCanvasOnlyView ? null : dragOverFrameId}
              editingCanvasTextId={editingCanvasTextId}
              canvasTextDraft={canvasTextDraft}
              setCanvasTextDraft={setCanvasTextDraft}
              canvasTextInputRef={canvasTextInputRef}
              onElementMouseDown={isCanvasOnlyView ? noop : onElementMouseDown}
              onSetStartFrame={isCanvasOnlyView ? undefined : onSetStartFrame}
              onStartCanvasTextEdit={isCanvasOnlyView ? noop : onStartCanvasTextEdit}
              onTextSelect={isCanvasOnlyView ? undefined : onTextSelect}
              onCommitCanvasText={onCommitCanvasText}
              onCancelCanvasText={onCancelCanvasText}
              onUndoCanvasText={onUndoCanvasText}
              onRedoCanvasText={onRedoCanvasText}
              onOnPathTextBounds={isCanvasOnlyView ? undefined : onOnPathTextBounds}
              editingPathId={editingPathElement ? editingPathElement.id : null}
              booleanPreview={booleanPreview}
            />
          )}
          {useCanvasEngine && !presentActive && (
            <EmbeddedMediaOverlay
              elements={stageElements}
              doc={doc}
              docRef={docRef}
              zoom={settledZoom}
              viewportBox={viewportBox}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              activeTool={activeTool}
              interactiveMediaId={interactiveMediaId}
              canvasContainerRef={canvasContainerRef}
              onEmbedWheel={onWheel}
              onElementMouseDown={onElementMouseDown}
            />
          )}
          {useCanvasEngine && !presentActive && (
            <CanvasChromeAndSpecialOverlay
              elements={stageElements}
              allElements={allElements}
              doc={doc}
              docRef={docRef}
              zoom={settledZoom}
              tiltGesture={tiltGesture}
              viewportBox={viewportBox}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              activeTool={activeTool}
              dragOverFrameId={dragOverFrameId}
              editingCanvasTextId={editingCanvasTextId}
              editingPathId={editingPathElement ? editingPathElement.id : null}
              prototypeMode={prototypeMode}
              booleanPreview={booleanPreview}
              onElementMouseDown={onElementMouseDown}
              onSetStartFrame={onSetStartFrame}
              onStartCanvasTextEdit={onStartCanvasTextEdit}
              onOnPathTextBounds={onOnPathTextBounds}
            />
          )}
          {useCanvasEngine && !presentActive && editingCanvasTextId && (
            <InlineTextEditOverlay
              doc={doc}
              docRef={docRef}
              allElements={allElements}
              editingCanvasTextId={editingCanvasTextId}
              zoom={zoom}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              activeTool={activeTool}
              canvasTextDraft={canvasTextDraft}
              setCanvasTextDraft={setCanvasTextDraft}
              canvasTextInputRef={canvasTextInputRef}
              onElementMouseDown={onElementMouseDown}
              onStartCanvasTextEdit={onStartCanvasTextEdit}
              onTextSelect={onTextSelect}
              onCommitCanvasText={onCommitCanvasText}
              onCancelCanvasText={onCancelCanvasText}
              onUndoCanvasText={onUndoCanvasText}
              onRedoCanvasText={onRedoCanvasText}
              onOnPathTextBounds={onOnPathTextBounds}
            />
          )}

          {!isCanvasOnlyView && (
            <>
              {((editingPathElement && editingPathShapeMatrix) || activeTool === "path") && (
                <g data-overlay="true" data-vector-tool={editingPathElement ? vectorTool : "pen"}>
                  <VectorEditOverlay
                    pathElement={editingPathElement ?? null}
                    zoom={zoom}
                    pan={pan}
                    shapeMatrix={editingPathShapeMatrix ?? identityMatrix()}
                    docRef={docRef}
                    containerRef={canvasContainerRef}
                    vectorTool={editingPathElement ? vectorTool : "pen"}
                    isPanMode={isPanMode}
                    activeVertexId={activeVertexId}
                    activeOutTangent={activeOutTangent}
                    selectedVertexIds={selectedVertexIds ?? EMPTY_ANCHOR_SELECTION}
                    selectedSegmentIds={selectedSegmentIds ?? EMPTY_ANCHOR_SELECTION}
                    selectedRegionIdxs={selectedRegionIdxs ?? EMPTY_ANCHOR_SELECTION}
                    onSelectOnlyVertex={onSelectOnlyVertex ?? noop}
                    onToggleVertex={onToggleVertex ?? noop}
                    onSelectOnlySegment={onSelectOnlySegment ?? noop}
                    onToggleSegment={onToggleSegment ?? noop}
                    onSelectOnlyRegion={onSelectOnlyRegion ?? noop}
                    onToggleRegion={onToggleRegion ?? noop}
                    onSetActiveVertex={onSetActiveVertex ?? noop}
                    onStartPenAt={onStartPenAt}
                    onCommitNetwork={onCommitNetwork ?? noop}
                    onCommitNetworkById={onCommitNetworkById}
                    onDeleteSelection={onDeleteSelection ?? noop}
                    onHealDeleteSelection={onHealDeleteSelection ?? noop}
                    onJoinSelection={onJoinSelection ?? noop}
                    onNudgeSelection={onNudgeSelection ?? noop}
                    onDragStart={onPathDragStart}
                    onDragEnd={onPathDragEnd}
                    onExit={onExitPathEdit ?? noop}
                  />
                </g>
              )}

              {shapeDraft && <ShapeDrawOverlay draft={shapeDraft} zoom={zoom} />}

              {dropSlot && (
                <rect
                  data-overlay="true"
                  data-drop-slot="true"
                  x={dropSlot.x}
                  y={dropSlot.y}
                  width={dropSlot.width <= 2 ? Math.max(dropSlot.width, 2 / zoom) : dropSlot.width}
                  height={dropSlot.height <= 2 ? Math.max(dropSlot.height, 2 / zoom) : dropSlot.height}
                  fill={withAlpha(CANVAS_SELECT, 0.3)}
                  stroke={CANVAS_SELECT}
                  strokeWidth={1 / zoom}
                  rx={2 / zoom}
                  style={{ pointerEvents: "none" }}
                />
              )}

              {prototypeMode && !isMeasuring && (
                <g data-overlay="true" data-flow-overlay="true">
                  <FlowConnectionsOverlay
                    doc={doc}
                    zoom={zoom}
                    pan={pan}
                    containerRef={canvasContainerRef}
                    selection={selectedElements}
                    connectSource={flowConnectSource}
                    onConnect={onFlowConnect}
                    onSelectEdge={onFlowEdgeSelect}
                  />
                </g>
              )}

              {!isMeasuring && (
                <SelectionOverlayGate suppressed={overlaySuppressed}>
                  <SelectionOverlay
                    doc={doc}
                    primarySelected={primarySelected}
                    selectedElements={selectedElements}
                    activeTool={activeTool}
                    zoom={zoom}
                    frameResizeKey={frameResizeKey}
                    handlesHidden={prototypeMode}
                    multiBounds={multiBounds}
                    activeGuides={activeGuides}
                    marqueeRect={marqueeRect}
                    smartSelection={smartSelection}
                    isEditingPath={Boolean(editingPathElement)}
                    isEditingText={Boolean(editingCanvasTextId)}
                    transformLocked={transformLocked}
                    hideSmart={Boolean(isSmartDragActive) || transformLocked}
                    smartHoverActive={smartHover}
                    gapDragActive={Boolean(isGapDragActive)}
                    dropBox={swapDropBox}
                    onGapDragStart={onGapDragStart}
                    onPaddingDragStart={onPaddingDragStart}
                    onTidySpacing={onTidySpacing}
                    onDotDragStart={onDotDragStart}
                    onResizePointerDown={onResizePointerDown}
                    onElementMouseDown={onElementMouseDown}
                    onMultiResizePointerDown={onMultiResizePointerDown}
                    onRotatePointerDown={onRotatePointerDown}
                    onEndpointPointerDown={onEndpointPointerDown}
                    onRadiusPointerDown={onRadiusPointerDown}
                    onStartOffsetPointerDown={onStartOffsetPointerDown}
                    onGradientHandlePointerDown={onGradientHandlePointerDown}
                    onGradientStopPointerDown={onGradientStopPointerDown}
                    onGradientStopInsert={onGradientStopInsert}
                    onGradientStopDelete={onGradientStopDelete}
                  />
                </SelectionOverlayGate>
              )}

              {!isMeasuring && cropTarget && cropElement && onCropMovePointerDown && onCropHandlePointerDown && (
                <ImageCropOverlay
                  doc={doc}
                  el={cropElement}
                  paintIndex={cropTarget.paintIndex}
                  zoom={zoom}
                  onMovePointerDown={onCropMovePointerDown}
                  onHandlePointerDown={onCropHandlePointerDown}
                  onRotatePointerDown={onCropRotatePointerDown}
                />
              )}

              <LayoutGuideLayer doc={doc} zoom={zoom} />

              {!isMeasuring && !cropTarget && [...gridOverlayIds].map((id) => {
                const frame = findElementById(allElements, id);
                return frame && isContainer(frame)
                  ? <GridCellOverlay key={id} doc={doc} frame={frame} zoom={zoom} />
                  : null;
              })}

              <SpacingOverlay doc={doc} zoom={zoom} />

              {!presentActive && (
                <HoverOutlineOverlay
                  doc={doc}
                  allElements={allElements}
                  zoom={zoom}
                  activeTool={activeTool}
                  selectedIds={selectedIds}
                  hoverSelectId={hoverSelectId}
                />
              )}

              {prototypeMode && !isMeasuring && selectedElements.length === 1 && primarySelected && (
                <OverlayPositionOverlay
                  doc={doc}
                  source={primarySelected}
                  zoom={zoom}
                  onDragStart={onCustomOverlayDragStart}
                  onDragEnd={onCustomOverlayDragEnd}
                  onUpdateOffset={onCustomOverlayOffsetChange}
                  onResizeOverlay={onCustomOverlayResize}
                />
              )}

              {prototypeMode && morphPairs && showMorphLines && (
                <MorphPairOverlay
                  pairs={morphPairs.match.pairs}
                  fromOrigin={morphPairs.fromOrigin}
                  toOrigin={morphPairs.toOrigin}
                  zoom={zoom}
                  highlightId={morphHighlightId}
                />
              )}

              {measurement && (
                <g data-overlay="true">
                  <MeasurementOverlay measurement={measurement} zoom={zoom} />
                </g>
              )}
            </>
          )}
        </g>
      </svg>
      {commentsOverlayProps && (
        <CommentsOverlay
          {...commentsOverlayProps}
          hitTestElement={
            commentsOverlayProps.hitTestElement ??
            ((wx, wy) => {
              const scene = renderSceneRef.current;
              if (!scene) return null;
              return hitTestScene(scene, wx, wy, { zoom })?.id ?? null;
            })
          }
        />
      )}
    </div>
  );
}
