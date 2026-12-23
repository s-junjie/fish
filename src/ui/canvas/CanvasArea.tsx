import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { useSettledValue } from "../hooks/useSettledValue";
import { DesignDocument, DesignElement, FrameElement, TextElement, PathElement, VectorNetwork, VectorPt } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { GuideLine } from "../../core/geometry/snap-guides";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { CanvasStage } from "./CanvasStage";
import { hitTestScene } from "../../core/engine/hit-test";
import { compileRenderScene, type RenderScene } from "../../core/engine/scene-graph";
import {
  collectMountedMediaIds,
  computeMediaLayerSplit,
  EmbeddedMediaOverlay
} from "./EmbeddedMediaOverlay";
import {
  CanvasChromeAndSpecialOverlay,
  collectOverlayHiddenIds,
  collectPromotedOverlayIds
} from "./CanvasChromeAndSpecialOverlay";
import { InlineTextEditOverlay } from "./InlineTextEditOverlay";
import { CanvasOverlays } from "./CanvasOverlays";
import { tidyBadgeReach } from "./SmartSelectionOverlay";
import type { GradientHandle } from "../hooks/canvas-gestures/gradient-gesture";
import type { MarqueeRect } from "../hooks/useCanvasGestures";
import type { CropCorner, CropHandle } from "../../core/geometry/image-crop";
import { imageCropTarget } from "../hooks/image-crop-edit";
import { useSignalValue } from "../hooks/useSignalValue";
import { activeMediaId, canvasElementDragging, canvasGestureArmed } from "../workspace-state";
import { MeasureResult } from "../../core/geometry/measure-guides";
import { LIVE_CHROME_SELECTOR } from "../../core/chrome-markers";
import { documentNeedsFilterLod } from "./filter-lod-presence";
import { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import type { PaddingSide } from "../../core/geometry/padding-handles";
import { vectorBendModSignal, vectorModeCursor } from "./vector-edit/vector-cursors";
import { ViewportBox } from "../../core/geometry/cull";
import { ShapeDraftGeometry } from "../../core/geometry/shape-creation";
import type { VectorEditTool } from "../../core/tools";
import { elementAABB } from "../../core/geometry/element-bounds";
import { resolvePageExportBounds } from "../../core/geometry/page-bounds";
import { findElementById, isContainer } from "../../core/geometry/tree-ops";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { worldMatrixOf, worldShapeMatrixOf } from "../../core/interactions/component-swap";
import { openLinkFromEvent, openLinkInNewTab } from "../link-activation";
import { staticExportUrlOf } from "../../core/dsl/interactions";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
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

const noop = () => {};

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

  const useCanvasEngine = true;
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
    !isCanvasOnlyView &&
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

  const stageNeedsGroup = Boolean(isCanvasOnlyView);
  const stageElements = useMemo(
    () =>
      isCanvasOnlyView || editingElementState === "default"
        ? activePage.children
        : applyPreviewElementState(activePage.children, selectedIds, editingElementState, docRef.current),
    [isCanvasOnlyView, editingElementState, activePage.children, selectedIds, docRef]
  );

  const renderScene = useMemo(
    () => (useCanvasEngine && !presentActive ? compileRenderScene(doc, stageElements, { booleanPreview }) : null),
    [useCanvasEngine, presentActive, doc, stageElements, booleanPreview]
  );
  renderSceneRef.current = renderScene;

  const promotedOverlayIds = useMemo(
    () => (useCanvasEngine && !presentActive ? collectPromotedOverlayIds(renderScene) : null),
    [useCanvasEngine, presentActive, renderScene]
  );

  const specialSvgIds = useMemo(
    () =>
      useCanvasEngine && !presentActive
        ? collectOverlayHiddenIds(stageElements, doc, renderScene, promotedOverlayIds)
        : null,
    [useCanvasEngine, presentActive, stageElements, doc, renderScene, promotedOverlayIds]
  );

  const mediaSplit = useMemo(() => {
    if (!useCanvasEngine || presentActive || !renderScene || !renderScene.hasMediaNodes) return null;
    const mounted = collectMountedMediaIds(stageElements, doc, {
      presentMode: false,
      zoom: isCanvasOnlyView ? 1 : settledZoom,
      selectedIds,
      interactiveMediaId,
      viewportBox
    });
    return computeMediaLayerSplit(renderScene, mounted);
  }, [
    useCanvasEngine,
    presentActive,
    renderScene,
    stageElements,
    doc,
    isCanvasOnlyView,
    settledZoom,
    selectedIds,
    interactiveMediaId,
    viewportBox
  ]);

  const baseHiddenIds = useMemo(() => {
    if (!mediaSplit) return specialSvgIds;
    if (!specialSvgIds || specialSvgIds.size === 0) return mediaSplit.aboveMediaIds;
    const merged = new Set<string>(specialSvgIds);
    for (const id of mediaSplit.aboveMediaIds) merged.add(id);
    return merged;
  }, [specialSvgIds, mediaSplit]);

  const overlayHiddenIds = useMemo(() => {
    if (!mediaSplit) return null;
    if (!specialSvgIds || specialSvgIds.size === 0) return mediaSplit.belowAndMediaIds;
    const merged = new Set<string>(specialSvgIds);
    for (const id of mediaSplit.belowAndMediaIds) merged.add(id);
    return merged;
  }, [specialSvgIds, mediaSplit]);

  const dragExcludedIds = useMemo(() => {
    if (!isDraggingElement || !renderScene || selectedIds.size === 0 || selectedIds.size > 32) {
      return null;
    }
    const out = new Set<string>();
    for (const id of selectedIds) {
      const node = renderScene.byId.get(id);
      if (!node) continue;
      for (let k = node.index; k <= node.subtreeEndIndex; k++) {
        const nid = renderScene.nodes[k].id;
        if (!specialSvgIds || !specialSvgIds.has(nid)) {
          out.add(nid);
        }
      }
    }
    return out.size > 0 ? out : null;
  }, [isDraggingElement, renderScene, selectedIds, specialSvgIds]);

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
        isCanvasOnlyView
          ? (e: any) => {
              if (openLinkFromEvent(e)) return;
              const scene = renderSceneRef.current;
              const container = canvasContainerRef.current;
              if (!scene || !container) return;
              const rect = container.getBoundingClientRect();
              const ox = effectiveOrigin ? effectiveOrigin.x : 0;
              const oy = effectiveOrigin ? effectiveOrigin.y : 0;
              let hit = hitTestScene(scene, e.clientX - rect.left + ox, e.clientY - rect.top + oy, { zoom: 1 });
              while (hit) {
                const ints = (hit.el as { interactions?: import("../../core/dsl/types").Interaction[] }).interactions;
                const url = ints ? staticExportUrlOf(ints) : undefined;
                if (url) {
                  openLinkInNewTab(url);
                  return;
                }
                hit = hit.parentIndex >= 0 ? scene.nodes[hit.parentIndex] : null;
              }
            }
          : onCanvasClick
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
          scene={renderScene}
          zoom={isCanvasOnlyView ? 1 : zoom}
          pan={isCanvasOnlyView ? (effectiveOrigin ? { x: -effectiveOrigin.x, y: -effectiveOrigin.y } : { x: 0, y: 0 }) : pan}
          isGesturing={isViewportGesturing}
          backgroundColor={isCanvasOnlyView ? canvasBgColor : editorBgColor}
          editingCanvasTextId={editingCanvasTextId}
          hiddenIds={baseHiddenIds}
          excludedIds={dragExcludedIds}
          selectedIds={isCanvasOnlyView ? null : selectedIds}
          booleanPreview={booleanPreview}
          onElementMouseDown={isCanvasOnlyView ? noop : onElementMouseDown}
          onDoubleClickElement={
            isCanvasOnlyView
              ? undefined
              : (e, el) => {
                  e.stopPropagation();
                  if (
                    el.type !== "text" &&
                    !isContainer(el) &&
                    el.type !== "instance" &&
                    !(el as { __instanceId?: string }).__instanceId
                  ) {
                    setSelectedIds(new Set([el.id]));
                  }
                }
          }
          overlaySvgRef={rootSvgRef}
          onSceneReady={(scene) => {
            renderSceneRef.current = scene;
          }}
        />
      )}
      {useCanvasEngine && !presentActive && renderScene?.hasMediaNodes && (
        <EmbeddedMediaOverlay
          elements={stageElements}
          doc={doc}
          docRef={docRef}
          pan={
            isCanvasOnlyView
              ? effectiveOrigin
                ? { x: -effectiveOrigin.x, y: -effectiveOrigin.y }
                : { x: 0, y: 0 }
              : pan
          }
          zoom={isCanvasOnlyView ? 1 : zoom}
          lodZoom={isCanvasOnlyView ? 1 : settledZoom}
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
      {useCanvasEngine && !presentActive && mediaSplit && (
        <CanvasStage
          elements={stageElements}
          doc={doc}
          docRef={docRef}
          scene={renderScene}
          zoom={isCanvasOnlyView ? 1 : zoom}
          pan={isCanvasOnlyView ? (effectiveOrigin ? { x: -effectiveOrigin.x, y: -effectiveOrigin.y } : { x: 0, y: 0 }) : pan}
          isGesturing={isViewportGesturing}
          backgroundColor="transparent"
          editingCanvasTextId={editingCanvasTextId}
          hiddenIds={overlayHiddenIds}
          excludedIds={dragExcludedIds}
          selectedIds={isCanvasOnlyView ? null : selectedIds}
          booleanPreview={booleanPreview}
          isOverlayLayer={true}
          onElementMouseDown={noop}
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
        className="absolute inset-0 w-full h-full pointer-events-none"
      >
        <g
          ref={pageHost}
          transform={stageTransform}
          data-stage-transform="true"
          style={useCanvasEngine ? { pointerEvents: "auto" } : undefined}
        >


          {useCanvasEngine && !presentActive && !isCanvasOnlyView && (
            <CanvasChromeAndSpecialOverlay
              elements={stageElements}
              allElements={allElements}
              doc={doc}
              docRef={docRef}
              scene={renderScene}
              promotedIds={promotedOverlayIds}
              zoom={settledZoom}
              tiltGesture={tiltGesture}
              viewportBox={viewportBox}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              activeTool={activeTool}
              dragOverFrameId={dragOverFrameId}
              isDraggingElement={isDraggingElement}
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
            <CanvasOverlays
              doc={doc}
              docRef={docRef}
              allElements={allElements}
              canvasContainerRef={canvasContainerRef}
              zoom={zoom}
              pan={pan}
              isPanMode={isPanMode}
              activeTool={activeTool}
              selectedIds={selectedIds}
              selectedElements={selectedElements}
              primarySelected={primarySelected}
              multiBounds={multiBounds}
              activeGuides={activeGuides}
              marqueeRect={marqueeRect}
              shapeDraft={shapeDraft}
              dropSlot={dropSlot}
              measurement={measurement}
              smartSelection={smartSelection}
              isDraggingElement={isDraggingElement}
              isSmartDragActive={isSmartDragActive}
              isGapDragActive={isGapDragActive}
              overlaySuppressed={overlaySuppressed}
              presentActive={presentActive}
              prototypeMode={prototypeMode}
              showMorphLines={showMorphLines}
              morphHighlightId={morphHighlightId}
              morphPairs={morphPairs}
              flowConnectSource={flowConnectSource}
              swapDropBox={swapDropBox}
              frameResizeKey={frameResizeKey}
              transformLocked={transformLocked}
              smartHover={smartHover}
              hoverSelectId={hoverSelectId}
              editingCanvasTextId={editingCanvasTextId}
              editingPathElement={editingPathElement}
              editingPathShapeMatrix={editingPathShapeMatrix}
              vectorTool={vectorTool}
              activeVertexId={activeVertexId}
              activeOutTangent={activeOutTangent}
              selectedVertexIds={selectedVertexIds}
              selectedSegmentIds={selectedSegmentIds}
              selectedRegionIdxs={selectedRegionIdxs}
              cropTarget={cropTarget}
              cropElement={cropElement}
              gridOverlayIds={gridOverlayIds}
              onSelectOnlyVertex={onSelectOnlyVertex}
              onToggleVertex={onToggleVertex}
              onSelectOnlySegment={onSelectOnlySegment}
              onToggleSegment={onToggleSegment}
              onSelectOnlyRegion={onSelectOnlyRegion}
              onToggleRegion={onToggleRegion}
              onSetActiveVertex={onSetActiveVertex}
              onStartPenAt={onStartPenAt}
              onCommitNetwork={onCommitNetwork}
              onCommitNetworkById={onCommitNetworkById}
              onDeleteSelection={onDeleteSelection}
              onHealDeleteSelection={onHealDeleteSelection}
              onJoinSelection={onJoinSelection}
              onNudgeSelection={onNudgeSelection}
              onPathDragStart={onPathDragStart}
              onPathDragEnd={onPathDragEnd}
              onExitPathEdit={onExitPathEdit}
              onFlowConnect={onFlowConnect}
              onFlowEdgeSelect={onFlowEdgeSelect}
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
              onCropMovePointerDown={onCropMovePointerDown}
              onCropHandlePointerDown={onCropHandlePointerDown}
              onCropRotatePointerDown={onCropRotatePointerDown}
              onCustomOverlayDragStart={onCustomOverlayDragStart}
              onCustomOverlayDragEnd={onCustomOverlayDragEnd}
              onCustomOverlayOffsetChange={onCustomOverlayOffsetChange}
              onCustomOverlayResize={onCustomOverlayResize}
            />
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
