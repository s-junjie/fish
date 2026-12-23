import type { DesignDocument, DesignElement, PathElement, VectorNetwork, VectorPt } from "../../core/dsl/types";
import type { GuideLine } from "../../core/geometry/snap-guides";
import type { MeasureResult } from "../../core/geometry/measure-guides";
import type { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import type { PaddingSide } from "../../core/geometry/padding-handles";
import type { ShapeDraftGeometry } from "../../core/geometry/shape-creation";
import type { CropCorner, CropHandle } from "../../core/geometry/image-crop";
import type { VectorEditTool } from "../../core/tools";
import type { Matrix2D } from "../../core/geometry/matrix";
import type { MorphMatch } from "../../core/presentation/morph";
import { identityMatrix } from "../../core/geometry/matrix";
import { findElementById, isContainer } from "../../core/geometry/tree-ops";
import type { GradientHandle } from "../hooks/canvas-gestures/gradient-gesture";
import type { MarqueeRect } from "../hooks/useCanvasGestures";
import { useInspectorOverlayHidden } from "../hooks/inspector-activity";
import { CANVAS_SELECT, withAlpha } from "./canvas-colors";
import { FlowConnectionsOverlay } from "./FlowConnectionsOverlay";
import { GridCellOverlay } from "./GridCellOverlay";
import { HoverOutlineOverlay } from "./HoverOutlineOverlay";
import { ImageCropOverlay } from "./ImageCropOverlay";
import { LayoutGuideLayer } from "./LayoutGuideLayer";
import { MeasurementOverlay } from "./MeasurementOverlay";
import { MorphPairOverlay } from "./MorphPairOverlay";
import { OverlayPositionOverlay } from "./OverlayPositionOverlay";
import { SelectionOverlay } from "./SelectionOverlay";
import { ShapeDrawOverlay } from "./ShapeDrawOverlay";
import { SpacingOverlay } from "./SpacingOverlay";
import { VectorEditOverlay } from "./vector-edit/VectorEditOverlay";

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

export interface CanvasOverlaysProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  allElements: DesignElement[];
  canvasContainerRef: { current: HTMLDivElement | null };
  zoom: number;
  pan: { x: number; y: number };
  isPanMode: boolean;
  activeTool: string;
  selectedIds: Set<string>;
  selectedElements: DesignElement[];
  primarySelected: DesignElement | null;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  activeGuides: GuideLine[];
  marqueeRect: MarqueeRect | null;
  shapeDraft?: ShapeDraftGeometry | null;
  dropSlot?: { parentId?: string; x: number; y: number; width: number; height: number } | null;
  measurement?: MeasureResult | null;
  smartSelection?: SmartSelectionInfo | null;
  isDraggingElement?: boolean;
  isSmartDragActive?: boolean;
  isGapDragActive?: boolean;
  overlaySuppressed?: boolean;
  presentActive?: boolean;
  prototypeMode?: boolean;
  showMorphLines?: boolean;
  morphHighlightId?: string | null;
  morphPairs: {
    match: MorphMatch;
    fromOrigin: { x: number; y: number };
    toOrigin: { x: number; y: number };
  } | null;
  flowConnectSource: DesignElement | null;
  swapDropBox?: { x: number; y: number; width: number; height: number } | null;
  frameResizeKey?: boolean;
  transformLocked: boolean;
  smartHover: boolean;
  hoverSelectId: string | null;
  editingCanvasTextId: string | null;
  editingPathElement?: PathElement | null;
  editingPathShapeMatrix: Matrix2D | null;
  vectorTool: VectorEditTool;
  activeVertexId: number | null;
  activeOutTangent: VectorPt | null;
  selectedVertexIds?: Set<number>;
  selectedSegmentIds?: Set<number>;
  selectedRegionIdxs?: Set<number>;
  cropTarget: { elId: string; paintIndex: number } | null;
  cropElement: DesignElement | null;
  gridOverlayIds: Set<string>;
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
  onPathDragStart?: () => void;
  onPathDragEnd?: () => void;
  onExitPathEdit?: (forceExit?: boolean) => void;
  onFlowConnect?: (targetFrameId: string, action: "navigate" | "open-overlay") => void;
  onFlowEdgeSelect?: (sourceId: string, index: number) => void;
  onGapDragStart?: (e: any, handleId: string) => void;
  onPaddingDragStart?: (e: any, frameId: string, side: PaddingSide) => void;
  onTidySpacing?: (axis: "x" | "y") => void;
  onDotDragStart?: (e: any, dot: any) => void;
  onResizePointerDown: (e: any, type: any, el: DesignElement) => void;
  onElementMouseDown: (e: any, el: DesignElement) => void;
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
}

export function CanvasOverlays(p: CanvasOverlaysProps) {
  const isMeasuring = Boolean(p.measurement);

  return (
    <>
      {((p.editingPathElement && p.editingPathShapeMatrix) || p.activeTool === "path") && (
        <g data-overlay="true" data-vector-tool={p.editingPathElement ? p.vectorTool : "pen"}>
          <VectorEditOverlay
            pathElement={p.editingPathElement ?? null}
            zoom={p.zoom}
            pan={p.pan}
            shapeMatrix={p.editingPathShapeMatrix ?? identityMatrix()}
            docRef={p.docRef}
            containerRef={p.canvasContainerRef}
            vectorTool={p.editingPathElement ? p.vectorTool : "pen"}
            isPanMode={p.isPanMode}
            activeVertexId={p.activeVertexId}
            activeOutTangent={p.activeOutTangent}
            selectedVertexIds={p.selectedVertexIds ?? EMPTY_ANCHOR_SELECTION}
            selectedSegmentIds={p.selectedSegmentIds ?? EMPTY_ANCHOR_SELECTION}
            selectedRegionIdxs={p.selectedRegionIdxs ?? EMPTY_ANCHOR_SELECTION}
            onSelectOnlyVertex={p.onSelectOnlyVertex ?? noop}
            onToggleVertex={p.onToggleVertex ?? noop}
            onSelectOnlySegment={p.onSelectOnlySegment ?? noop}
            onToggleSegment={p.onToggleSegment ?? noop}
            onSelectOnlyRegion={p.onSelectOnlyRegion ?? noop}
            onToggleRegion={p.onToggleRegion ?? noop}
            onSetActiveVertex={p.onSetActiveVertex ?? noop}
            onStartPenAt={p.onStartPenAt}
            onCommitNetwork={p.onCommitNetwork ?? noop}
            onCommitNetworkById={p.onCommitNetworkById}
            onDeleteSelection={p.onDeleteSelection ?? noop}
            onHealDeleteSelection={p.onHealDeleteSelection ?? noop}
            onJoinSelection={p.onJoinSelection ?? noop}
            onNudgeSelection={p.onNudgeSelection ?? noop}
            onDragStart={p.onPathDragStart}
            onDragEnd={p.onPathDragEnd}
            onExit={p.onExitPathEdit ?? noop}
          />
        </g>
      )}

      {p.shapeDraft && <ShapeDrawOverlay draft={p.shapeDraft} zoom={p.zoom} />}

      {p.dropSlot && (
        <rect
          data-overlay="true"
          data-drop-slot="true"
          x={p.dropSlot.x}
          y={p.dropSlot.y}
          width={p.dropSlot.width <= 2 ? Math.max(p.dropSlot.width, 2 / p.zoom) : p.dropSlot.width}
          height={p.dropSlot.height <= 2 ? Math.max(p.dropSlot.height, 2 / p.zoom) : p.dropSlot.height}
          fill={withAlpha(CANVAS_SELECT, 0.3)}
          stroke={CANVAS_SELECT}
          strokeWidth={1 / p.zoom}
          rx={2 / p.zoom}
          style={{ pointerEvents: "none" }}
        />
      )}

      {p.prototypeMode && !isMeasuring && (
        <g data-overlay="true" data-flow-overlay="true">
          <FlowConnectionsOverlay
            doc={p.doc}
            zoom={p.zoom}
            pan={p.pan}
            containerRef={p.canvasContainerRef}
            selection={p.selectedElements}
            connectSource={p.flowConnectSource}
            onConnect={p.onFlowConnect}
            onSelectEdge={p.onFlowEdgeSelect}
          />
        </g>
      )}

      {!isMeasuring && (
        <SelectionOverlayGate suppressed={p.overlaySuppressed}>
          <SelectionOverlay
            doc={p.doc}
            primarySelected={p.primarySelected}
            selectedElements={p.selectedElements}
            activeTool={p.activeTool}
            zoom={p.zoom}
            frameResizeKey={p.frameResizeKey}
            handlesHidden={p.prototypeMode}
            multiBounds={p.multiBounds}
            activeGuides={p.activeGuides}
            marqueeRect={p.marqueeRect}
            smartSelection={p.smartSelection}
            isEditingPath={Boolean(p.editingPathElement)}
            isEditingText={Boolean(p.editingCanvasTextId)}
            isDragging={Boolean(p.isDraggingElement)}
            transformLocked={p.transformLocked}
            hideSmart={Boolean(p.isSmartDragActive) || p.transformLocked}
            smartHoverActive={p.smartHover}
            gapDragActive={Boolean(p.isGapDragActive)}
            dropBox={p.swapDropBox}
            onGapDragStart={p.onGapDragStart}
            onPaddingDragStart={p.onPaddingDragStart}
            onTidySpacing={p.onTidySpacing}
            onDotDragStart={p.onDotDragStart}
            onResizePointerDown={p.onResizePointerDown}
            onElementMouseDown={p.onElementMouseDown}
            onMultiResizePointerDown={p.onMultiResizePointerDown}
            onRotatePointerDown={p.onRotatePointerDown}
            onEndpointPointerDown={p.onEndpointPointerDown}
            onRadiusPointerDown={p.onRadiusPointerDown}
            onStartOffsetPointerDown={p.onStartOffsetPointerDown}
            onGradientHandlePointerDown={p.onGradientHandlePointerDown}
            onGradientStopPointerDown={p.onGradientStopPointerDown}
            onGradientStopInsert={p.onGradientStopInsert}
            onGradientStopDelete={p.onGradientStopDelete}
          />
        </SelectionOverlayGate>
      )}

      {!isMeasuring && p.cropTarget && p.cropElement && p.onCropMovePointerDown && p.onCropHandlePointerDown && (
        <ImageCropOverlay
          doc={p.doc}
          el={p.cropElement}
          paintIndex={p.cropTarget.paintIndex}
          zoom={p.zoom}
          onMovePointerDown={p.onCropMovePointerDown}
          onHandlePointerDown={p.onCropHandlePointerDown}
          onRotatePointerDown={p.onCropRotatePointerDown}
        />
      )}

      <LayoutGuideLayer doc={p.doc} zoom={p.zoom} />

      {!isMeasuring && !p.cropTarget && [...p.gridOverlayIds].map((id) => {
        const frame = findElementById(p.allElements, id);
        return frame && isContainer(frame)
          ? <GridCellOverlay key={id} doc={p.doc} frame={frame} zoom={p.zoom} />
          : null;
      })}

      <SpacingOverlay doc={p.doc} zoom={p.zoom} />

      {!p.presentActive && !p.isDraggingElement && (
        <HoverOutlineOverlay
          doc={p.doc}
          allElements={p.allElements}
          zoom={p.zoom}
          activeTool={p.activeTool}
          selectedIds={p.selectedIds}
          hoverSelectId={p.hoverSelectId}
        />
      )}

      {p.prototypeMode && !isMeasuring && p.selectedElements.length === 1 && p.primarySelected && (
        <OverlayPositionOverlay
          doc={p.doc}
          source={p.primarySelected}
          zoom={p.zoom}
          onDragStart={p.onCustomOverlayDragStart}
          onDragEnd={p.onCustomOverlayDragEnd}
          onUpdateOffset={p.onCustomOverlayOffsetChange}
          onResizeOverlay={p.onCustomOverlayResize}
        />
      )}

      {p.prototypeMode && p.morphPairs && p.showMorphLines && (
        <MorphPairOverlay
          pairs={p.morphPairs.match.pairs}
          fromOrigin={p.morphPairs.fromOrigin}
          toOrigin={p.morphPairs.toOrigin}
          zoom={p.zoom}
          highlightId={p.morphHighlightId}
        />
      )}

      {p.measurement && (
        <g data-overlay="true">
          <MeasurementOverlay measurement={p.measurement} zoom={p.zoom} />
        </g>
      )}
    </>
  );
}
