import { Fragment } from "preact";
import { useMemo } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignDocument, DesignElement, FrameElement, Paint, RectElement, TextElement } from "../../core/dsl/types";
import { layoutOf } from "../../core/dsl/layout-flat";
import type { PaddingSide } from "../../core/geometry/padding-handles";
import { PaddingHandlesOverlay } from "./PaddingHandlesOverlay";
import { cornerRadiiOf } from "../../core/geometry/shape-path";
import { GuideLine } from "../../core/geometry/snap-guides";
import { getRotateCursor, getScaleCursor } from "../../core/geometry/transforms";
import { tiltOutlinePoints } from "../../core/geometry/projection";
import { isLineElement, elementAABB } from "../../core/geometry/element-bounds";
import { matrixRotationDeg, matrixToSvg } from "../../core/geometry/matrix";
import { getGradientStops, isGradientPaint, linearLeverEndpoints } from "../../core/geometry/gradient-utils";
import {
  gradientDrag as gradientDragSignal,
  gradientEditTarget,
  gradientStopIndex as gradientStopIndexSignal,
  setGradientStopIndex
} from "../hooks/gradient-edit";
import { imageCropTarget } from "../hooks/image-crop-edit";
import { lineEndpointHud as lineEndpointHudSignal } from "../hooks/line-endpoint-hud";
import { activeMediaId } from "../workspace-state";
import { useSignalValue } from "../hooks/useSignalValue";
import { useFrameResizeModifier } from "../hooks/useFrameResizeModifier";
import { buildGradientGizmo } from "./GradientGizmo";
import { GradientHud } from "./GradientHud";
import { gradientReadout } from "./gradient-readout";
import { t } from "../../i18n";
import { cropPlacementOf } from "./ImageCropOverlay";
import type { GradientHandle } from "../hooks/canvas-gestures/gradient-gesture";
import type { MarqueeRect } from "../hooks/useCanvasGestures";
import { findParentById } from "../../core/geometry/tree-ops";
import { resolveOnPathSvgGuide } from "../../core/engine/canvas2d-on-path";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { modifierResizesOwnBox, resolveAxis } from "../../core/geometry/resolve-axis";
import { scalableAxes } from "../../core/interactions/scale-ops";
import { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import { SmartSelectionOverlay } from "./SmartSelectionOverlay";
import { BooleanChildOverlay } from "./BooleanOverlay";
import { isSelectingTool } from "../../core/geometry/shape-creation";
import { runEditorCommand } from "../commands/editor-commands";
import { ShaderPlayBadge, resolveElementShaderState } from "./ShaderPlayBadge";
import type { ToolType } from "../../core/tools";
import {
  CANVAS_CORAL,
  CANVAS_GUIDE,
  CANVAS_PREVIEW,
  CANVAS_SELECT,
  CANVAS_CODE,
  CANVAS_COMPONENT,
  CANVAS_ON_SELECT,
  CANVAS_SMART_SELECT,
  withAlpha
} from "./canvas-colors";

const CORNER_HANDLES: readonly string[] = ["tl", "tr", "br", "bl"];

type ResizeHandleType = "tl" | "tr" | "br" | "bl" | "tm" | "mr" | "bm" | "ml";
type RotateCorner = "tl" | "tr" | "br" | "bl";

export const MAX_INDIVIDUAL_SELECTION_OUTLINES = 80;

interface SelectionOverlayProps {
  doc: DesignDocument;
  primarySelected: DesignElement | null;
  selectedElements: DesignElement[];
  activeTool: string;
  zoom: number;
  frameResizeKey?: boolean;
  multiBounds: { minX: number; minY: number; width: number; height: number } | null;
  activeGuides: GuideLine[];
  marqueeRect: MarqueeRect | null;
  smartSelection?: SmartSelectionInfo | null;
  isEditingPath?: boolean;
  isEditingText?: boolean;
  isDragging?: boolean;
  transformLocked?: boolean;
  handlesHidden?: boolean;
  hideSmart?: boolean;
  smartHoverActive?: boolean;
  gapDragActive?: boolean;
  dropBox?: { x: number; y: number; width: number; height: number } | null;
  onGapDragStart?: (e: any, handleId: string) => void;
  onPaddingDragStart?: (e: any, frameId: string, side: PaddingSide) => void;
  onTidySpacing?: (axis: "x" | "y") => void;
  onDotDragStart?: (e: any, dot: any) => void;
  onResizePointerDown: (e: any, type: ResizeHandleType, el: DesignElement) => void;
  onElementMouseDown?: (e: any, el: DesignElement) => void;
onMultiResizePointerDown?: (e: any, type: ResizeHandleType, ids: Set<string>) => void;
  onRotatePointerDown: (e: any, corner: RotateCorner, el: DesignElement, angleOffset: number) => void;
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
}

export function SelectionOverlay({
  doc,
  primarySelected,
  selectedElements,
  activeTool,
  zoom,
  frameResizeKey: frameResizeKeyProp,
  multiBounds,
  activeGuides,
  marqueeRect,
  smartSelection,
  isEditingPath,
  isEditingText,
  isDragging,
  transformLocked,
  handlesHidden,
  hideSmart,
  smartHoverActive,
  gapDragActive,
  dropBox,
  onGapDragStart,
  onPaddingDragStart,
  onTidySpacing,
  onDotDragStart,
  onResizePointerDown,
  onElementMouseDown,
  onMultiResizePointerDown,
  onRotatePointerDown,
  onEndpointPointerDown,
  onRadiusPointerDown,
  onStartOffsetPointerDown,
  onGradientHandlePointerDown,
  onGradientStopPointerDown,
  onGradientStopInsert,
  onGradientStopDelete
}: SelectionOverlayProps) {
const visibleSelected = useMemo(
    () => selectedElements.filter((el) => el.visible !== false),
    [selectedElements]
  );
  const multiSelectionIds = useMemo(
    () => new Set(visibleSelected.map((el) => el.id)),
    [visibleSelected]
  );
const selectionBoxes = useMemo(() => {
    if (visibleSelected.length <= 1 || visibleSelected.length > MAX_INDIVIDUAL_SELECTION_OUTLINES) {
      return [];
    }
    return visibleSelected.map((el) => ({
      id: el.id,
      box: elementAABB(el),
      transform: matrixToSvg(worldMatrixOf(doc, el)),
      points: tiltOutlinePoints(el)
    }));
  }, [visibleSelected, doc]);
const handleStroke = 1.5 / zoom;
  const gradientEdit = useSignalValue(gradientEditTarget);
  const gradientDrag = useSignalValue(gradientDragSignal);
  const gradientStopIndex = useSignalValue(gradientStopIndexSignal);
  const cropEdit = useSignalValue(imageCropTarget);
  const endpointHud = useSignalValue(lineEndpointHudSignal);
  const activeMedia = useSignalValue(activeMediaId);
  const modifierHeld = useFrameResizeModifier();
  const frameResizeKey = frameResizeKeyProp ?? modifierHeld;
  const paddingFrame =
    !isDragging &&
    !isEditingPath &&
    !isEditingText &&
    !hideSmart &&
    !handlesHidden &&
    !transformLocked &&
    smartHoverActive &&
    selectedElements.length === 1 &&
    visibleSelected.length === 1 &&
    isSelectingTool(activeTool as ToolType) &&
    primarySelected &&
    primarySelected.visible !== false &&
    primarySelected.type === "frame" &&
    primarySelected.locked !== true &&
    layoutOf(primarySelected) != null &&
    !(gradientEdit && gradientEdit.elId === primarySelected.id) &&
    !(cropEdit && cropEdit.elId === primarySelected.id)
      ? (primarySelected as FrameElement)
      : null;
  return (
    <>
      {!isDragging && !isEditingPath && !isEditingText && visibleSelected.length > 0 && isSelectingTool(activeTool as ToolType) && (
        <BooleanChildOverlay doc={doc} elements={visibleSelected} zoom={zoom} />
      )}
      {(!isDragging ||
        (gradientDrag && gradientDrag.elId === primarySelected?.id) ||
        (endpointHud && endpointHud.elId === primarySelected?.id)) &&
        primarySelected &&
        primarySelected.visible !== false &&
        selectedElements.length === 1 &&
        isSelectingTool(activeTool as ToolType) &&
        !isEditingPath && (() => {
        const el = primarySelected;
const worldM = worldMatrixOf(doc, el);
        const worldX = el.x;
        const worldY = el.y;
        const strokeW = 1.5 / zoom;
        const isCompOrInst =
          el.type === "component" || el.type === "instance" || el.type === "componentSet";
        const accentColor = el.type === "code" ? CANVAS_CODE : isCompOrInst ? CANVAS_COMPONENT : CANVAS_SELECT;

const lockedEl =
          el.locked === true || transformLocked === true;

const tiltOutline = tiltOutlinePoints(el);
        const transformHandlesHidden = lockedEl || tiltOutline !== null || handlesHidden === true;
        const shaderState = resolveElementShaderState(doc, el);

const gradientTarget =
          gradientEdit && gradientEdit.elId === el.id && !lockedEl && !isEditingText
            ? gradientEdit
            : null;
        const gizmoPaint = gradientTarget
          ? gradientTarget.stack === "strokes"
            ? el.strokes?.[gradientTarget.paintIndex]?.paint
            : el.fills?.[gradientTarget.paintIndex]
          : undefined;
        const gizmoGrad =
          gizmoPaint && gizmoPaint.enabled !== false && isGradientPaint(gizmoPaint) ? gizmoPaint : null;

const gradientGizmo =
          gizmoGrad &&
          el.type !== "text" &&
          onGradientHandlePointerDown &&
          onGradientStopPointerDown &&
          onGradientStopInsert &&
          onGradientStopDelete
            ? buildGradientGizmo({
                el,
                paint: gizmoGrad,
                paintIndex: gradientTarget?.paintIndex ?? 0,
                stack: gradientTarget?.stack ?? "fills",
                selectedStop: gradientStopIndex,
                x: worldX,
                y: worldY,
                zoom,
                strokeW,
                accentColor,
                onSelectStop: setGradientStopIndex,
                onPointerDown: onGradientHandlePointerDown,
                onStopPointerDown: onGradientStopPointerDown,
                onStopInsert: onGradientStopInsert,
                onStopDelete: onGradientStopDelete
              })
            : null;

const cropTarget =
          cropEdit && cropEdit.elId === el.id && !lockedEl && !isEditingText && cropPlacementOf(doc, el, cropEdit.paintIndex)
            ? cropEdit
            : null;

        if (isLineElement(el)) {
          if (isEditingText) return null;
          const visualR = 3.5 / zoom;
          const hitR = 8 / zoom;
          const showEndpoints = !transformHandlesHidden && !gradientTarget && !cropTarget;
          const activeWhich = endpointHud && endpointHud.elId === el.id ? endpointHud.which : null;
          return (
            <>
              <g transform={matrixToSvg(worldM)} strokeWidth={strokeW}>
                {showEndpoints &&
                  [
                    { which: "start" as const, hx: el.x, hy: el.y },
                    { which: "end" as const, hx: el.x + el.dx, hy: el.y + el.dy }
                  ].map(({ which, hx, hy }) => {
                    const isActive = activeWhich === which;
                    return (
                      <Fragment key={`endpoint_${which}`}>
                        <circle
                          data-line-endpoint={which}
                          cx={hx}
                          cy={hy}
                          r={hitR}
                          fill="transparent"
                          style={{ cursor: "default" }}
                          onPointerDown={(e) => onEndpointPointerDown(e, el, which)}
                        />
                        <circle
                          data-line-endpoint-dot={which}
                          data-line-endpoint-active={isActive ? "true" : undefined}
                          cx={hx}
                          cy={hy}
                          r={visualR}
                          fill={isActive ? accentColor : CANVAS_ON_SELECT}
                          stroke={isActive ? CANVAS_ON_SELECT : accentColor}
                          pointerEvents="none"
                        />
                      </Fragment>
                    );
                  })}
                {gradientGizmo}
                {gradientDrag &&
                  gizmoGrad &&
                  gradientDrag.elId === el.id &&
                  gradientDrag.paintIndex === gradientTarget?.paintIndex &&
                  (() => {
                    const text = gradientReadout(gizmoGrad, gradientDrag.handle);
                    return text ? (
                      <GradientHud
                        x={gradientDrag.x}
                        y={gradientDrag.y}
                        text={text}
                        zoom={zoom}
                        box={{ width: el.width, height: el.height }}
                      />
                    ) : null;
                  })()}
              </g>
              {endpointHud && endpointHud.elId === el.id && endpointHud.showHud && (
                <GradientHud
                  x={endpointHud.x}
                  y={endpointHud.y}
                  text={`${endpointHud.length}px, ${endpointHud.angleDeg}°`}
                  zoom={zoom}
                />
              )}
            </>
          );
        }

const rot = matrixRotationDeg(worldM);
        const handleSize = 8 / zoom;
        const half = handleSize / 2;
        const rotOffset = 14 / zoom;


let offsetHandle: { x: number; y: number } | null = null;
        if (el.type === "text" && (el as TextElement).onPath?.pathId && !isEditingText && !transformHandlesHidden) {
          const onPath = (el as TextElement).onPath!;
          const resolved = resolveOnPathSvgGuide(getActivePage(doc).children, el as TextElement);
          if (resolved) {
            try {
              const p = resolved.pathEl.getPointAtLength(
                (resolved.totalLength * Math.max(0, Math.min(100, onPath.startOffset || 0))) / 100
              );
              offsetHandle = { x: p.x + resolved.targetX, y: p.y + resolved.targetY };
            } catch {
            }
          }
        }

        const sizingParent = findParentById(getActivePage(doc).children, el.id);
const scaleAxes = activeTool === "scale" ? scalableAxes(el, sizingParent) : null;
        const wLocked = scaleAxes ? !scaleAxes.x : resolveAxis(el, sizingParent, "width") !== "fixed";
        const hLocked = scaleAxes ? !scaleAxes.y : resolveAxis(el, sizingParent, "height") !== "fixed";
const frameOnly = Boolean(frameResizeKey) && modifierResizesOwnBox(el);
        const canResize = frameOnly || !wLocked || !hLocked;
        const edgeVisible = (locked: boolean) => frameOnly || !locked;
const cornerCursor = (base: string) => {
          if (wLocked && !hLocked) return "ns-resize";
          if (hLocked && !wLocked) return "ew-resize";
          if (activeTool !== "scale") return base;
          return getScaleCursor(base === "nwse-resize" ? "nwse" : "nesw");
        };
        const outlineProps = {
          fill: "none",
          stroke: accentColor,
          strokeDasharray:
            frameOnly || wLocked || hLocked || transformLocked ? `${4 / zoom} ${3 / zoom}` : undefined,
          pointerEvents: "none"
        };

        const isInteractiveMedia = el.type === "video" || el.type === "code";
        const showMediaDragChrome =
          isInteractiveMedia &&
          activeMedia === el.id &&
          !isEditingText &&
          !transformHandlesHidden &&
          !gradientTarget &&
          !cropTarget &&
          Boolean(onElementMouseDown);
        const startMediaDrag = (e: any) => {
          e.stopPropagation();
          e.preventDefault();
          onElementMouseDown?.(e, el);
        };

        return (
          <g
            data-frame-resize={frameOnly ? "true" : undefined}
            transform={matrixToSvg(worldM)}
            strokeWidth={strokeW}
          >
            {showMediaDragChrome && (
              <>
                <rect
                  data-media-drag-border={el.id}
                  x={worldX - 4 / zoom}
                  y={worldY - 4 / zoom}
                  width={el.width + 8 / zoom}
                  height={el.height + 8 / zoom}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={12 / zoom}
                  pointerEvents="stroke"
                  style={{ cursor: "grab" }}
                  onMouseDown={startMediaDrag}
                />
                <g
                  data-media-drag-handle={el.id}
                  role="button"
                  aria-label={t("common.dragToMove")}
                  transform={`translate(${worldX + el.width / 2}, ${worldY - 18 / zoom})`}
                  style={{ cursor: "grab" }}
                  onMouseDown={startMediaDrag}
                >
                  <title>{t("common.dragToMove")}</title>
                  <rect
                    x={-18 / zoom}
                    y={-8 / zoom}
                    width={36 / zoom}
                    height={16 / zoom}
                    rx={8 / zoom}
                    ry={8 / zoom}
                    fill={accentColor}
                    stroke={CANVAS_ON_SELECT}
                    strokeWidth={1 / zoom}
                  />
                  {[-6, 0, 6].map((dx) => (
                    <Fragment key={`grip_${dx}`}>
                      <circle cx={dx / zoom} cy={-2.2 / zoom} r={1.25 / zoom} fill={CANVAS_ON_SELECT} stroke="none" pointerEvents="none" />
                      <circle cx={dx / zoom} cy={2.2 / zoom} r={1.25 / zoom} fill={CANVAS_ON_SELECT} stroke="none" pointerEvents="none" />
                    </Fragment>
                  ))}
                </g>
              </>
            )}

            {!gradientTarget && !cropTarget && (tiltOutline ? (
              <polygon {...outlineProps} data-selection-tilt="true" points={tiltOutline} />
            ) : (
              <rect
                {...outlineProps}
                data-transform-locked={transformLocked ? "true" : undefined}
                x={worldX}
                y={worldY}
                width={el.width}
                height={el.height}
              />
            ))}

            {!isEditingText && !transformHandlesHidden && !gradientTarget && !cropTarget &&
              ((el.type === "componentSet" && (el.children?.length ?? 0) > 0) ||
                (el.type === "component" && sizingParent?.type === "componentSet")) && (
                <g
                  data-canvas-add-variant={el.id}
                  role="button"
                  aria-label={t("component.addVariant")}
                  transform={`translate(${worldX + el.width / 2}, ${worldY + el.height + 15 / zoom})`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    runEditorCommand("addVariant");
                  }}
                  style={{ cursor: "pointer" }}
                >
                  <title>{t("component.addVariant")}</title>
                  <rect
                    x={-7 / zoom}
                    y={-7 / zoom}
                    width={14 / zoom}
                    height={14 / zoom}
                    rx={3 / zoom}
                    ry={3 / zoom}
                    fill={CANVAS_COMPONENT}
                  />
                  <path
                    d={`M ${-3 / zoom} 0 H ${3 / zoom} M 0 ${-3 / zoom} V ${3 / zoom}`}
                    stroke={CANVAS_ON_SELECT}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                </g>
              )}

            {!isEditingText && canResize && !transformHandlesHidden && !gradientTarget && !cropTarget && [
              { type: "tl" as const, hx: worldX, hy: worldY, cursor: "nwse-resize" },
              { type: "tr" as const, hx: worldX + el.width, hy: worldY, cursor: "nesw-resize" },
              { type: "br" as const, hx: worldX + el.width, hy: worldY + el.height, cursor: "nwse-resize" },
              { type: "bl" as const, hx: worldX, hy: worldY + el.height, cursor: "nesw-resize" }
            ].map(({ type, hx, hy, cursor }) => (
              <rect
                key={`corner_${type}`}
                data-resize-handle={type}
                x={hx - half}
                y={hy - half}
                width={handleSize}
                height={handleSize}
                fill={CANVAS_ON_SELECT}
                stroke={accentColor}
                rx={1 / zoom}
                ry={1 / zoom}
                style={{ cursor: cornerCursor(cursor) }}
                onPointerDown={(e) => onResizePointerDown(e, type, el)}
              />
            ))}

            {!isEditingText && !transformHandlesHidden && !gradientTarget && !cropTarget && ([
              { type: "tm" as const, hx: worldX + el.width / 2, hy: worldY, cursor: "ns-resize", locked: hLocked },
              { type: "mr" as const, hx: worldX + el.width, hy: worldY + el.height / 2, cursor: "ew-resize", locked: wLocked },
              { type: "bm" as const, hx: worldX + el.width / 2, hy: worldY + el.height, cursor: "ns-resize", locked: hLocked },
              { type: "ml" as const, hx: worldX, hy: worldY + el.height / 2, cursor: "ew-resize", locked: wLocked }
            ] as const)
              .filter((h) => edgeVisible(h.locked))
              .map(({ type, hx, hy, cursor }) => (
                <rect
                  key={`edge_${type}`}
                  data-resize-handle={type}
                  x={hx - half}
                  y={hy - half}
                  width={handleSize}
                  height={handleSize}
                  fill={CANVAS_ON_SELECT}
                  stroke={accentColor}
                  rx={1 / zoom}
                  ry={1 / zoom}
                  style={{ cursor }}
                  onPointerDown={(e) => onResizePointerDown(e, type, el)}
                />
              ))}

            {!isEditingText && !transformHandlesHidden && !gradientTarget && !cropTarget && [
              { corner: "tl" as const, hx: worldX - rotOffset, hy: worldY - rotOffset, angle: 0 },
              { corner: "tr" as const, hx: worldX + el.width + rotOffset, hy: worldY - rotOffset, angle: 90 },
              { corner: "br" as const, hx: worldX + el.width + rotOffset, hy: worldY + el.height + rotOffset, angle: 180 },
              { corner: "bl" as const, hx: worldX - rotOffset, hy: worldY + el.height + rotOffset, angle: 270 }
            ].map(({ corner, hx, hy, angle }) => (
                <circle
                  key={`rot_${corner}`}
                  data-rotate-handle={corner}
                  cx={hx}
                cy={hy}
                r={half * 2.2}
                fill="transparent"
                style={{ cursor: getRotateCursor(rot + angle) }}
                onPointerDown={(e) => onRotatePointerDown(e, corner, el, angle)}
              />
            ))}

            {!isEditingText &&
              !gradientTarget &&
              !cropTarget &&
              !handlesHidden &&
              shaderState.hasShader &&
              (!lockedEl || shaderState.hasSpeed) && (
                <ShaderPlayBadge
                  elId={el.id}
                  x={worldX}
                  y={worldY}
                  width={el.width}
                  zoom={zoom}
                  accentColor={accentColor}
                  hasSpeed={shaderState.hasSpeed}
                  onToggle={() => runEditorCommand("toggleShaderPreview", el.id)}
                />
              )}

            {!isEditingText && !transformHandlesHidden && !gradientTarget && !cropTarget && el.type === "rect" && (() => {
              const [tl] = cornerRadiiOf((el as RectElement).borderRadius, el.width, el.height);
const inset = Math.min(Math.max(tl, 10 / zoom), Math.min(el.width, el.height) / 2);
              const radiusCursor = { cursor: "nwse-resize" };
              const startRadiusDrag = (e: any) => onRadiusPointerDown(e, el);
              return (
                <g style={radiusCursor} onPointerDown={startRadiusDrag}>
                  <circle
                    data-radius-handle="tl"
                    cx={worldX + inset}
                    cy={worldY + inset}
                    r={9 / zoom}
                    fill="transparent"
                  />
                  <circle
                    cx={worldX + inset}
                    cy={worldY + inset}
                    r={3.5 / zoom}
                    fill={CANVAS_ON_SELECT}
                    stroke={accentColor}
                  />
                </g>
              );
            })()}

            {offsetHandle && onStartOffsetPointerDown && !gradientTarget && !cropTarget && (
              <g data-offset-handle="true" style={{ cursor: "grab" }} onPointerDown={(e) => onStartOffsetPointerDown(e, el)}>
                <circle cx={offsetHandle.x} cy={offsetHandle.y} r={9 / zoom} fill="transparent" />
                <rect
                  x={offsetHandle.x - 3.5 / zoom}
                  y={offsetHandle.y - 3.5 / zoom}
                  width={7 / zoom}
                  height={7 / zoom}
                  rx={1 / zoom}
                  fill={accentColor}
                  stroke={CANVAS_ON_SELECT}
                  transform={`rotate(45 ${offsetHandle.x} ${offsetHandle.y})`}
                />
              </g>
            )}

            {gradientGizmo}

            {gradientDrag &&
              gizmoGrad &&
              gradientDrag.elId === el.id &&
              gradientDrag.paintIndex === gradientTarget?.paintIndex &&
              (() => {
                const text = gradientReadout(gizmoGrad, gradientDrag.handle);
                return text ? (
                  <GradientHud
                    x={gradientDrag.x}
                    y={gradientDrag.y}
                    text={text}
                    zoom={zoom}
                    box={{ width: el.width, height: el.height }}
                  />
                ) : null;
              })()}
          </g>
        );
      })()}

      {paddingFrame && onPaddingDragStart && (
        <PaddingHandlesOverlay
          doc={doc}
          frame={paddingFrame}
          zoom={zoom}
          onDragStart={onPaddingDragStart}
        />
      )}

      {!isDragging && visibleSelected.length > 1 && (
        <>
          {selectionBoxes.length > 0 && (
            <g
              stroke={CANVAS_SELECT}
              strokeWidth={1 / zoom}
              strokeDasharray={`${2 / zoom} ${2 / zoom}`}
              fill="none"
              pointerEvents="none"
            >
              {selectionBoxes.map(({ id, box, transform, points }) => (points ? (
                <polygon key={`sel_${id}`} transform={transform} points={points} />
              ) : (
                <rect
                  key={`sel_${id}`}
                  transform={transform}
                  x={box.x}
                  y={box.y}
                  width={box.width}
                  height={box.height}
                />
              )))}
            </g>
          )}
          {multiBounds && (
            <g strokeWidth={handleStroke}>
              <rect
                x={multiBounds.minX}
                y={multiBounds.minY}
                width={multiBounds.width}
                height={multiBounds.height}
                fill="none"
                stroke={CANVAS_PREVIEW}
                pointerEvents="none"
              />
              {onMultiResizePointerDown &&
                ([
                  { type: "tl" as const, hx: multiBounds.minX, hy: multiBounds.minY, cursor: "nwse-resize" },
                  { type: "tr" as const, hx: multiBounds.minX + multiBounds.width, hy: multiBounds.minY, cursor: "nesw-resize" },
                  { type: "br" as const, hx: multiBounds.minX + multiBounds.width, hy: multiBounds.minY + multiBounds.height, cursor: "nwse-resize" },
                  { type: "bl" as const, hx: multiBounds.minX, hy: multiBounds.minY + multiBounds.height, cursor: "nesw-resize" },
                  { type: "tm" as const, hx: multiBounds.minX + multiBounds.width / 2, hy: multiBounds.minY, cursor: "ns-resize" },
                  { type: "mr" as const, hx: multiBounds.minX + multiBounds.width, hy: multiBounds.minY + multiBounds.height / 2, cursor: "ew-resize" },
                  { type: "bm" as const, hx: multiBounds.minX + multiBounds.width / 2, hy: multiBounds.minY + multiBounds.height, cursor: "ns-resize" },
                  { type: "ml" as const, hx: multiBounds.minX, hy: multiBounds.minY + multiBounds.height / 2, cursor: "ew-resize" }
                ] as const).map(({ type, hx, hy, cursor }) => {
                  const size = 8 / zoom;
                  return (
                    <rect
                      key={`multi_handle_${type}`}
                      data-multi-resize-handle={type}
                      x={hx - size / 2}
                      y={hy - size / 2}
                      width={size}
                      height={size}
                      fill={CANVAS_ON_SELECT}
                      stroke={CANVAS_SELECT}
                      rx={1 / zoom}
                      ry={1 / zoom}
                      style={{
                        cursor:
                          activeTool === "scale" && CORNER_HANDLES.includes(type)
                            ? getScaleCursor(cursor === "nwse-resize" ? "nwse" : "nesw")
                            : cursor
                      }}
                      onPointerDown={(e) => onMultiResizePointerDown(e, type, multiSelectionIds)}
                    />
                  );
                })}
            </g>
          )}
        </>
      )}

      {!hideSmart && activeGuides.length > 0 && (
        <g stroke={CANVAS_SMART_SELECT} strokeWidth={1 / zoom} strokeDasharray={`${3 / zoom} ${3 / zoom}`} pointerEvents="none">
          {activeGuides.map((guide, idx) => (
            <line
              key={`guide_line_${idx}`}
              x1={guide.orientation === "vertical" ? guide.position : guide.start}
              y1={guide.orientation === "horizontal" ? guide.position : guide.start}
              x2={guide.orientation === "vertical" ? guide.position : guide.end}
              y2={guide.orientation === "horizontal" ? guide.position : guide.end}
            />
          ))}
        </g>
      )}

      {marqueeRect && (
        <rect
          x={marqueeRect.x}
          y={marqueeRect.y}
          width={marqueeRect.width}
          height={marqueeRect.height}
          data-marquee-subtract={marqueeRect.subtract ? "true" : undefined}
          fill={withAlpha(marqueeRect.subtract ? CANVAS_CORAL : CANVAS_SELECT, 0.15)}
          stroke={marqueeRect.subtract ? CANVAS_CORAL : CANVAS_SELECT}
          strokeWidth={1 / zoom}
          strokeDasharray={`${3 / zoom} ${3 / zoom}`}
          pointerEvents="none"
        />
      )}

      {dropBox && (
        <rect
          data-smart-drop-box="1"
          x={dropBox.x}
          y={dropBox.y}
          width={dropBox.width}
          height={dropBox.height}
          fill={withAlpha(CANVAS_SELECT, 0.1)}
          stroke={CANVAS_SELECT}
          strokeWidth={1 / zoom}
          strokeDasharray={`${4 / zoom} ${3 / zoom}`}
          pointerEvents="none"
        />
      )}

      {(gapDragActive || (!isDragging && !hideSmart && smartHoverActive)) && smartSelection && (onGapDragStart || onTidySpacing) && (
        <SmartSelectionOverlay
          smartSelection={smartSelection}
          zoom={zoom}
          onGapDragStart={onGapDragStart ?? (() => {})}
          onTidySpacing={onTidySpacing}
          onDotDragStart={onDotDragStart}
          gapDragActive={gapDragActive}
        />
      )}
    </>
  );
}
