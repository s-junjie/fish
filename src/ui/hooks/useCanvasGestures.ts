import { useState, useRef } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignDocument, DesignElement, TextElement, ContainerElement, Paint } from "../../core/dsl/types";
import { updateActivePageElements } from "../../core/dsl/document-ops";
import { applyAutoLayout, relayoutDocumentTree, sortChildrenByLayoutOrder, applyDropSlot, DropSlot } from "../../core/compile";
import { applyGridDropCell, gridCellAtPoint } from "../../core/interactions/drop-slot";
import { layoutOf } from "../../core/dsl/layout-flat";
import { GuideLine } from "../../core/geometry/snap-guides";
import { marqueeSelection } from "../../core/geometry/marquee-select";
import type { ReparentRefusal } from "../../core/geometry/tree-ops";
import { t } from "../../i18n";
import { ToolType } from "../../core/tools";
import { createRafCoalescer } from "../raf";
import { measureSpan } from "../../core/perf";
import { findElementById, mapElements, isContainer, findParentById, reparentOnCanvasDrop, computeParentOrigin } from "../../core/geometry/tree-ops";
import { findActiveBooleanChildAtPoint, hasBooleanAncestor } from "../../core/geometry/boolean-hit";
import { MeasureResult } from "../../core/geometry/measure-guides";
import {
  isCreatableTool,
  computeShapeDraftBounds,
  getDefaultShapeBounds,
  isSelectingTool,
  ShapeDraftGeometry
} from "../../core/geometry/shape-creation";
import { createElementClick } from "./canvas-gestures/element-click";
import { createGeometryGestures } from "./canvas-gestures/geometry-gestures";
import { createLineEndpointGesture } from "./canvas-gestures/line-endpoint-gesture";
import { createGradientGesture } from "./canvas-gestures/gradient-gesture";
import { createImageCropGesture, type CropPinFrame } from "./canvas-gestures/image-crop-gesture";
import { requestImagePaintOpen } from "./image-paint-open";
import { setImageCropTarget } from "./image-crop-edit";
import { createMultiResizeGesture } from "./canvas-gestures/multi-resize-gesture";
import { createDragApply, DuplicateUndo, type SnapCandidateCache } from "./canvas-gestures/drag-apply";
import { createCanvasHover } from "./canvas-gestures/canvas-hover";
import { commitCreatedShape } from "./canvas-gestures/shape-creation";
import { activeMediaId } from "../workspace-state";

interface UseCanvasGesturesOptions {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  primarySelected: DesignElement | null;
  activeTool: ToolType;
  setActiveTool: (tool: ToolType) => void;
  zoom: number;
  pan: { x: number; y: number };
  isPanMode: boolean;
  isPanModeRef: { current: boolean };
  startCanvasPan: (x: number, y: number) => void;
  updateCanvasPan: (x: number, y: number) => boolean;
  endCanvasPan: () => void;
  canvasContainerRef: { current: HTMLDivElement | null };
  startDragGesture: () => void;
  endDragGesture: () => void;
  commitSnapshot: (doc: DesignDocument) => void;
  setHintMessage: (msg: string) => void;
  startCanvasTextEdit: (el: TextElement) => void;
  startPathEdit?: (el: DesignElement) => void;
  editingPathId?: string | null;
  onAnchorMarquee?: (
    box: { minX: number; minY: number; maxX: number; maxY: number },
    modifiers: { shiftKey: boolean; altKey: boolean },
    isClick: boolean
  ) => void;
  onCommentAtElement?: (el: DesignElement, point: { x: number; y: number }) => void;
  onCommentAtCanvas?: (point: { x: number; y: number }) => void;
}

const isScalingTool = (tool: ToolType): boolean => tool === "scale";

export interface MarqueeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  subtract: boolean;
}

const without = (selection: Set<string>, remove: Set<string>): Set<string> => {
  if (remove.size === 0) return new Set(selection);
  const next = new Set(selection);
  for (const id of remove) next.delete(id);
  return next;
};

const with_ = (selection: Set<string>, add: Set<string>): Set<string> => {
  if (add.size === 0) return new Set(selection);
  return new Set([...selection, ...add]);
};

export function useCanvasGestures({
  docRef,
  setDoc,
  selectedIds,
  setSelectedIds,
  primarySelected,
  activeTool,
  setActiveTool,
  zoom,
  pan,
  isPanMode,
  isPanModeRef,
  startCanvasPan,
  updateCanvasPan,
  endCanvasPan,
  canvasContainerRef,
  startDragGesture,
  endDragGesture,
  commitSnapshot,
  setHintMessage,
  startCanvasTextEdit,
  startPathEdit,
  editingPathId,
  onAnchorMarquee,
  onCommentAtElement,
  onCommentAtCanvas
}: UseCanvasGesturesOptions) {
  const [dragOverFrameId, setDragOverFrameId] = useState<string | null>(null);
  const [dropSlot, setDropSlot] = useState<DropSlot | null>(null);
  const [activeGuides, setActiveGuides] = useState<GuideLine[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);
  const [measurement, setMeasurement] = useState<MeasureResult | null>(null);
  const [shapeDraft, setShapeDraft] = useState<ShapeDraftGeometry | null>(null);
  const [hoverSelectId, setHoverSelectId] = useState<string | null>(null);
  const hoverSelectIdRef = useRef<string | null>(null);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const editingPathIdRef = useRef(editingPathId);
  editingPathIdRef.current = editingPathId;

  const isDraggingElements = useRef(false);
  const hasMovedBeyondThreshold = useRef(false);
  const isMarqueeActive = useRef(false);
  const marqueeStartSelection = useRef<Set<string>>(new Set());
  const marqueeBox = useRef<{ startX: number; startY: number; curX: number; curY: number } | null>(null);
  const dragStartMouse = useRef({ x: 0, y: 0 });
  const dragStartElements = useRef<Map<string, { x: number; y: number; startOffset?: number }>>(new Map());
  const dragPrimary = useRef<{ id: string; box: { x: number; y: number; width: number; height: number } } | null>(null);
  const dragSelectionRef = useRef<Set<string>>(new Set());
  const dragSnapExcludeRef = useRef<Set<string>>(new Set());
  const snapCacheRef = useRef<SnapCandidateCache | null>(null);
  const duplicateUndoRef = useRef<DuplicateUndo | null>(null);
  const lastDragPointerRef = useRef<{ x: number; y: number; shiftKey: boolean } | null>(null);
  const dropSlotRef = useRef<DropSlot | null>(null);
  const dropSlotParentRef = useRef<string | null>(null);
  const pendingDragDeltaRef = useRef<{ dx: number; dy: number } | null>(null);

  const isDrawingShape = useRef(false);
  const shapeDrawStart = useRef<{ x: number; y: number } | null>(null);
  const shapeDrawCurrent = useRef<{ x: number; y: number } | null>(null);

  const dragApplyRef = useRef<(clientX: number, clientY: number, shiftKey: boolean, altKey: boolean) => void>(() => { });
  const dragCoalescerRef = useRef<ReturnType<
    typeof createRafCoalescer<{ x: number; y: number; shiftKey: boolean; altKey: boolean }>
  > | null>(null);
  if (!dragCoalescerRef.current) {
    dragCoalescerRef.current = createRafCoalescer<{ x: number; y: number; shiftKey: boolean; altKey: boolean }>((v) =>
      measureSpan("fish.dragFrame", () => dragApplyRef.current(v.x, v.y, v.shiftKey, v.altKey))
    );
  }

  const revertDuplicatesRef = useRef<() => boolean>(() => false);
  const flushPendingDragRef = useRef<() => void>(() => {});

  const containerRectRef = useRef<DOMRect | null>(null);
  const measureContainer = () => {
    const container = canvasContainerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    containerRectRef.current = rect;
    return rect;
  };
  const currentContainerRect = () => containerRectRef.current ?? measureContainer();

  useHostLifecycle(() => {
    const handleAltChange = (e: KeyboardEvent) => {
      if (e.key !== "Alt" || e.repeat) return;
      if (!e.altKey) setMeasurement(null);
      if (!isDraggingElements.current || !hasMovedBeyondThreshold.current) return;
      const pointer = lastDragPointerRef.current;
      if (!pointer) return;
      dragCoalescerRef.current?.flush();
      dragApplyRef.current(pointer.x, pointer.y, pointer.shiftKey, e.altKey);
    };
    window.addEventListener("keydown", handleAltChange);
    window.addEventListener("keyup", handleAltChange);
    return () => {
      window.removeEventListener("keydown", handleAltChange);
      window.removeEventListener("keyup", handleAltChange);
    };
  });

  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  useHostLifecycle(() => {
    const handleKeyChange = (e: KeyboardEvent) => {
      if (e.isComposing || (e as any).keyCode === 229) return;
      if (e.key === "Escape" && isDrawingShape.current) {
        isDrawingShape.current = false;
        shapeDrawStart.current = null;
        shapeDrawCurrent.current = null;
        setShapeDraft(null);
        setDragOverFrameId(null);
        return;
      }
      const tool = activeToolRef.current;
      if (
        isDrawingShape.current &&
        shapeDrawStart.current &&
        shapeDrawCurrent.current &&
        isCreatableTool(tool)
      ) {
        const draft = computeShapeDraftBounds(
          tool,
          shapeDrawStart.current,
          shapeDrawCurrent.current,
          { shiftKey: e.shiftKey, altKey: e.altKey }
        );
        setShapeDraft(draft);
      }
    };
    window.addEventListener("keydown", handleKeyChange);
    window.addEventListener("keyup", handleKeyChange);
    return () => {
      window.removeEventListener("keydown", handleKeyChange);
      window.removeEventListener("keyup", handleKeyChange);
    };
  });

  const handleGlobalMouseUp = (e: MouseEvent) => {
      if (isDraggingElements.current) {
        dragCoalescerRef.current?.flush();
        if (!e.altKey && revertDuplicatesRef.current()) {
          dragApplyRef.current(e.clientX, e.clientY, e.shiftKey, false);
        }
        flushPendingDragRef.current();
        const draggedIds = dragSelectionRef.current;
        let currentElements = getActivePage(docRef.current).children;
        let structuralChange = false;

        if (hasMovedBeyondThreshold.current) {
          let refused: ReparentRefusal | null = null;
          for (const id of draggedIds) {
            const res = reparentOnCanvasDrop(currentElements, id);
            if (res.reparented) {
              currentElements = res.elements;
              structuralChange = true;
            }
            if (res.refused) refused = res.refused;
          }
          if (refused === "instance-in-own-master") setHintMessage(t("component.selfNestingInstance"));
          else if (refused === "component-in-component") setHintMessage(t("component.nestedMaster"));
          else if (refused === "variant-out-of-set") setHintMessage(t("component.variantOutOfSet"));
          else if (refused === "section-in-frame") setHintMessage(t("section.intoFrame"));

          if (structuralChange && dropSlotParentRef.current) {
            const target = findElementById(currentElements, dropSlotParentRef.current);
            const draggedId = Array.from(draggedIds)[0];
            const dragged = draggedId ? findElementById(currentElements, draggedId) : null;
            if (target && isContainer(target) && dragged) {
              const pinned = dropSlotRef.current?.cell;
              let hit: { row: number; column: number; columns: number } | null = pinned
                ? { ...pinned, columns: dropSlotRef.current?.columns ?? 1 }
                : null;
              if (!hit) {
                const parent = findParentById(currentElements, dragged.id);
                const origin = parent ? computeParentOrigin(currentElements, parent.id) : { x: 0, y: 0 };
                const worldOrigin = { x: origin.x + target.x, y: origin.y + target.y };
                hit = gridCellAtPoint(
                  target,
                  {
                    x: worldOrigin.x + dragged.x + dragged.width / 2,
                    y: worldOrigin.y + dragged.y + dragged.height / 2
                  },
                  worldOrigin
                );
              }
              if (hit) {
                const kids = target.children ?? [];
                const movedKids = kids.filter((c) => draggedIds.has(c.id));
                const restKids = kids.filter((c) => !draggedIds.has(c.id));
                if (movedKids.length > 0) {
                  currentElements = mapElements(currentElements, (el) =>
                    el.id === target.id
                      ? ({ ...el, children: [...movedKids, ...restKids] } as DesignElement)
                      : el
                  );
                }
                currentElements = applyGridDropCell(currentElements, draggedIds, hit, hit.columns);
              }
            }
          }
        }

        if (!structuralChange && hasMovedBeyondThreshold.current) {
          for (const id of draggedIds) {
            if (hasBooleanAncestor(currentElements, id)) {
              structuralChange = true;
              break;
            }
          }
        }

        if (!structuralChange) {
          const movedAny = Array.from(draggedIds).some((id) => {
            const nowEl = findElementById(currentElements, id);
            const origin = dragStartElements.current?.get(id);
            return !!nowEl && !!origin && Math.hypot(nowEl.x - origin.x, nowEl.y - origin.y) > 2;
          });
          const slot = dropSlotRef.current;
          const slotParent = dropSlotParentRef.current
            ? findElementById(currentElements, dropSlotParentRef.current)
            : null;
          const fallbackParent = slotParent ?? (() => {
            for (const id of draggedIds) {
              const p = findParentById(currentElements, id);
              if (p && layoutOf(p)) return p;
            }
            return null;
          })();
          const parentFrame = fallbackParent && isContainer(fallbackParent) ? fallbackParent : null;

          if (movedAny && parentFrame && layoutOf(parentFrame)) {
            const children = parentFrame.children ?? [];
            const moving = children.filter((c) => draggedIds.has(c.id) && c.position !== "absolute");
            if (moving.length > 0 && moving.length < children.length) {
              let nextChildren: DesignElement[];
              if (slot && slotParent) {
                nextChildren = applyDropSlot(parentFrame, draggedIds, slot.index);
                if (slot.cell) {
                  nextChildren = applyGridDropCell(nextChildren, draggedIds, slot.cell, slot.columns ?? 1);
                }
              } else {
                nextChildren = sortChildrenByLayoutOrder({ ...parentFrame, children } as ContainerElement);
              }
              currentElements = mapElements(currentElements, (e) =>
                e.id === parentFrame.id ? ({ ...parentFrame, children: nextChildren } as DesignElement) : e
              );
              structuralChange = true;
            }
          }
        }

        if (structuralChange) {
          const nextDoc = updateActivePageElements(docRef.current, relayoutDocumentTree(currentElements));
          setDoc(() => nextDoc);
        }

        setDragOverFrameId(null);
        setDropSlot(null);
        dropSlotRef.current = null;
        dropSlotParentRef.current = null;
        endDragGesture();

        if (!hasMovedBeyondThreshold.current && draggedIds.size === 1) {
          const onlyId = Array.from(draggedIds)[0];
          const onlyEl = onlyId ? findElementById(currentElements, onlyId) : null;
          if (onlyEl && (onlyEl.type === "html" || onlyEl.type === "video")) {
            activeMediaId.value = onlyEl.id;
          }
        } else if (hasMovedBeyondThreshold.current) {
          activeMediaId.value = null;
        }
      }

      endCanvasPan();
      isDraggingElements.current = false;
      hasMovedBeyondThreshold.current = false;
      dragPrimary.current = null;
      duplicateUndoRef.current = null;
      lastDragPointerRef.current = null;
      snapCacheRef.current = null;
      setActiveGuides([]);

      if (isMarqueeActive.current && marqueeBox.current) {
        isMarqueeActive.current = false;
        const box = marqueeBox.current;
        const minX = Math.min(box.startX, box.curX);
        const maxX = Math.max(box.startX, box.curX);
        const minY = Math.min(box.startY, box.curY);
        const maxY = Math.max(box.startY, box.curY);

        const currentZoom = zoomRef.current;
        const dragPx = Math.max(maxX - minX, maxY - minY) * currentZoom;
        if (editingPathIdRef.current) {
          marqueeBox.current = null;
          setMarqueeRect(null);
          onAnchorMarquee?.(
            { minX, minY, maxX, maxY },
            { shiftKey: e.shiftKey, altKey: e.altKey },
            dragPx < 3
          );
          return;
        }
        if (dragPx < 3) {
          marqueeBox.current = null;
          setMarqueeRect(null);
        } else {
          const enclosed = marqueeSelection(getActivePage(docRef.current).children, {
            minX,
            minY,
            maxX,
            maxY
          });
          const start = marqueeStartSelection.current;
          const next = e.altKey && start.size > 0
            ? without(start, enclosed)
            : e.shiftKey
              ? with_(start, enclosed)
              : enclosed;
          setSelectedIds(next);
          marqueeBox.current = null;
          setMarqueeRect(null);
        }
      }
      if (isDrawingShape.current && shapeDrawStart.current && isCreatableTool(activeTool)) {
        const container = canvasContainerRef.current;
        let cur = shapeDrawCurrent.current || shapeDrawStart.current;
        if (container && typeof e.clientX === "number" && typeof e.clientY === "number") {
          const rect = container.getBoundingClientRect();
          const worldX = Math.round(((e.clientX - rect.left) - panRef.current.x) / zoomRef.current);
          const worldY = Math.round(((e.clientY - rect.top) - panRef.current.y) / zoomRef.current);
          cur = { x: worldX, y: worldY };
        }
        const start = shapeDrawStart.current;
        isDrawingShape.current = false;
        shapeDrawStart.current = null;
        shapeDrawCurrent.current = null;
        setShapeDraft(null);
        setDragOverFrameId(null);

        const dist = Math.hypot(cur.x - start.x, cur.y - start.y);
        const finalGeom = dist >= 3
          ? computeShapeDraftBounds(activeTool, start, cur, { shiftKey: Boolean(e.shiftKey), altKey: Boolean(e.altKey) })
          : getDefaultShapeBounds(activeTool, start);

        commitCreatedShape({
          finalGeom,
          dist,
          docRef,
          commitSnapshot,
          setSelectedIds,
          setActiveTool,
          startCanvasTextEdit
        });
      }
      containerRectRef.current = null;
    };

  const mouseUpRef = useRef<(e: MouseEvent) => void>(() => {});
  mouseUpRef.current = handleGlobalMouseUp;

  useHostLifecycle(() => {
    const handleUp = (e: MouseEvent) => mouseUpRef.current(e);
    window.addEventListener("mouseup", handleUp);
    return () => window.removeEventListener("mouseup", handleUp);
  });

  const handleCanvasMouseDown = (e: MouseEvent) => {
    if (hoverSelectIdRef.current) {
      hoverSelectIdRef.current = null;
      setHoverSelectId(null);
    }
    if (isPanMode || e.button === 1 || (e as any).spaceKey) {
      if (e.button === 1) e.preventDefault();
      startCanvasPan(e.clientX, e.clientY);
      return;
    }

    if (e.button !== 0) return;
    if (editingPathIdRef.current) {
      const rect = measureContainer();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - panRef.current.x) / zoomRef.current);
      const worldY = Math.round(((e.clientY - rect.top) - panRef.current.y) / zoomRef.current);

      isMarqueeActive.current = true;
      marqueeBox.current = { startX: worldX, startY: worldY, curX: worldX, curY: worldY };
      return;
    }

    if (activeTool === "comment") {
      const rect = measureContainer();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - panRef.current.x) / zoomRef.current);
      const worldY = Math.round(((e.clientY - rect.top) - panRef.current.y) / zoomRef.current);
      onCommentAtCanvas?.({ x: worldX, y: worldY });
      return;
    }

    if (isCreatableTool(activeTool)) {
      const rect = measureContainer();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - panRef.current.x) / zoomRef.current);
      const worldY = Math.round(((e.clientY - rect.top) - panRef.current.y) / zoomRef.current);

      isDrawingShape.current = true;
      shapeDrawStart.current = { x: worldX, y: worldY };
      shapeDrawCurrent.current = { x: worldX, y: worldY };
      const draft = computeShapeDraftBounds(
        activeTool,
        shapeDrawStart.current,
        shapeDrawCurrent.current,
        { shiftKey: e.shiftKey, altKey: e.altKey }
      );
      setShapeDraft(draft);
      return;
    }

    if (isSelectingTool(activeTool)) {
      const rect = measureContainer();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - panRef.current.x) / zoomRef.current);
      const worldY = Math.round(((e.clientY - rect.top) - panRef.current.y) / zoomRef.current);

      if (!e.shiftKey && !e.altKey) {
        const allowDrill = (e.detail ?? 0) >= 2 || e.metaKey || e.ctrlKey;
        const scopeSelection =
          selectedIdsRef.current.size > 0
            ? selectedIdsRef.current
            : allowDrill
              ? marqueeStartSelection.current
              : selectedIdsRef.current;
        const boolHit = findActiveBooleanChildAtPoint(
          docRef.current,
          scopeSelection,
          worldX,
          worldY,
          allowDrill
        );
        if (boolHit) {
          handleElementMouseDown(e, boolHit);
          return;
        }
      }

      isMarqueeActive.current = true;
      marqueeBox.current = { startX: worldX, startY: worldY, curX: worldX, curY: worldY };
      marqueeStartSelection.current = new Set(selectedIdsRef.current);
      if (!e.shiftKey && !e.altKey) {
        setSelectedIds(new Set());
      }
    }
  };

  const handleCanvasMouseLeave = () => {
    if (hoverSelectIdRef.current) {
      hoverSelectIdRef.current = null;
      setHoverSelectId(null);
    }
    setMeasurement(null);
  };

  const { handleCanvasMouseMove: rawCanvasMouseMove } = createCanvasHover({
    docRef,
    zoom,
    zoomRef,
    pan,
    panRef,
    selectedIds,
    primarySelected,
    activeTool,
    editingPathId,
    measurement,
    updateCanvasPan,
    currentContainerRect,
    setMarqueeRect,
    setMeasurement,
    setHoverSelectId,
    setShapeDraft,
    hoverSelectIdRef,
    isMarqueeActive,
    marqueeBox,
    isDraggingElements,
    dragStartElements,
    dragCoalescerRef,
    lastDragPointerRef,
    isDrawingShape,
    shapeDrawStart,
    shapeDrawCurrent
  });

  const handleCanvasMouseMove = (e: MouseEvent) => {
    if (isDraggingElements.current && typeof e.buttons === "number" && (e.buttons & 1) === 0) {
      mouseUpRef.current(e);
      return;
    }
    rawCanvasMouseMove(e);
  };

  const handleCanvasClick = () => {
    if (isPanMode) return;
    if (activeTool === "text-on-path") {
      setHintMessage("Click on any shape or path on the canvas to bind text to it.");
      return;
    }
  };

  const openImageFillPanel = (el: DesignElement): boolean => {
    const fills = (el.fills ?? []) as Paint[];
    for (let i = fills.length - 1; i >= 0; i--) {
      const fill = fills[i];
      if (fill.type !== "image") continue;
      if (fill.fit === "crop") setImageCropTarget({ elId: el.id, paintIndex: i });
      requestImagePaintOpen(el.id, i);
      return true;
    }
    return false;
  };

  const rawElementMouseDown = createElementClick({
    docRef,
    selectedIds,
    selectedIdsRef,
    setSelectedIds,
    activeTool,
    setActiveTool,
    isPanModeRef,
    editingPathId,
    editingPathIdRef,
    pan,
    panRef,
    zoom,
    zoomRef,
    canvasContainerRef,
    commitSnapshot,
    startCanvasTextEdit,
    startPathEdit,
    openImageFillPanel,
    setShapeDraft,
    setHoverSelectId,
    hoverSelectIdRef,
    isDrawingShape,
    shapeDrawStart,
    shapeDrawCurrent,
    startDragGesture,
    isDraggingElements,
    dragStartMouse,
    dragStartElements,
    dragSelectionRef,
    dragPrimary,
    dragSnapExcludeRef,
    isMarqueeActive,
    marqueeBox,
    onCommentAtElement
  });

  const handleElementMouseDown = rawElementMouseDown;

  const handleLineEndpointPointerDown = createLineEndpointGesture({
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    setHintMessage,
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides)
  });

  const {
    handleResizePointerDown,
    handleRotatePointerDown,
    handleRadiusPointerDown,
    handleStartOffsetPointerDown
  } = createGeometryGestures({
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    scaleMode: isScalingTool(activeTool),
    setHintMessage,
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides)
  });

  const {
    handleGradientHandlePointerDown,
    handleGradientStopPointerDown,
    handleGradientStopInsert,
    handleGradientStopDelete
  } = createGradientGesture({
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    setHintMessage,
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides)
  });

  const cropFramePinRef = useRef<CropPinFrame | null>(null);

  const {
    handleCropMovePointerDown,
    handleCropHandlePointerDown,
    handleCropRotatePointerDown
  } = createImageCropGesture({
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    setHintMessage,
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides),
    framePinRef: cropFramePinRef
  });

  const { handleMultiResizePointerDown } = createMultiResizeGesture({
    docRef,
    setDoc,
    pan,
    zoom,
    startDragGesture,
    endDragGesture,
    scaleMode: isScalingTool(activeTool),
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides)
  });

  const { applyDragFrame, revertDragDuplicates, flushPendingDrag } = createDragApply({
    docRef,
    setDoc,
    zoom,
    pan,
    currentContainerRect,
    setActiveGuides: (guides) => setActiveGuides(guides),
    setDragOverFrameId,
    setDropSlot,
    setSelectedIds,
    duplicateUndoRef,
    dragStartElements,
    dragSelectionRef,
    dragSnapExcludeRef,
    snapCacheRef,
    dragPrimary,
    dragStartMouse,
    hasMovedBeyondThreshold,
    dropSlotRef,
    dropSlotParentRef,
    pendingDragDeltaRef
  });
  dragApplyRef.current = applyDragFrame;
  revertDuplicatesRef.current = revertDragDuplicates;
  flushPendingDragRef.current = flushPendingDrag;

  return {
    dragOverFrameId,
    dropSlot,
    activeGuides,
    marqueeRect,
    shapeDraft,
    measurement,
    hoverSelectId,
    handleCanvasMouseDown,
    handleCanvasMouseMove,
    handleCanvasMouseLeave,
    handleCanvasClick,
    handleElementMouseDown,
    handleResizePointerDown,
    handleMultiResizePointerDown,
    handleRotatePointerDown,
    handleLineEndpointPointerDown,
    handleRadiusPointerDown,
    handleStartOffsetPointerDown,
    handleGradientHandlePointerDown,
    handleGradientStopPointerDown,
    handleGradientStopInsert,
    handleGradientStopDelete,
    handleCropMovePointerDown,
    handleCropHandlePointerDown,
    handleCropRotatePointerDown
  };
}
