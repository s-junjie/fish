import { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { getActivePage } from "../../../core/dsl/document-ops";
import { getActiveRenderScene } from "../../../core/engine/active-scene";
import { hitTestElement } from "../../../core/engine/hit-test";
import {
  findElementAtPoint,
  findElementById
} from "../../../core/geometry/tree-ops";
import { elementAABB } from "../../../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../../../core/geometry/bounds";
import { worldMatrixOf } from "../../../core/interactions/component-swap";
import { computeMeasurement, MeasureResult } from "../../../core/geometry/measure-guides";
import { isCreatableTool, computeShapeDraftBounds, ShapeDraftGeometry } from "../../../core/geometry/shape-creation";
import { guideSnapLines, snapPointToGuides } from "../../../core/layout/layout-guides";
import { findFrameAtPoint } from "../../../core/geometry/tree-hit";
import { SNAP_REACH_PX } from "../../../core/geometry/snap-guides";
import { ToolType } from "../../../core/tools";
import { resolveSingleClickTarget } from "./targeting";
import { selectionCommonParent, selectionWorldBox } from "./selection-measure";
import type { MarqueeRect } from "../useCanvasGestures";

export interface CanvasHoverContext {
  docRef: { current: DesignDocument };
  zoom: number;
  zoomRef?: { current: number };
  pan: { x: number; y: number };
  panRef?: { current: { x: number; y: number } };
  selectedIds: Set<string>;
  primarySelected: DesignElement | null;
  activeTool: ToolType;
  editingPathId?: string | null;
  measurement: MeasureResult | null;
  updateCanvasPan: (x: number, y: number) => boolean;
  currentContainerRect: () => DOMRect | null;
  setMarqueeRect: (r: MarqueeRect | null) => void;
  setMeasurement: (m: MeasureResult | null) => void;
  setHoverSelectId: (id: string | null) => void;
  setShapeDraft: (g: ShapeDraftGeometry | null) => void;
  hoverSelectIdRef: { current: string | null };
  isMarqueeActive: { current: boolean };
  marqueeBox: { current: { startX: number; startY: number; curX: number; curY: number } | null };
  isDraggingElements: { current: boolean };
  dragStartElements: { current: Map<string, { x: number; y: number; startOffset?: number }> };
  dragCoalescerRef: { current: { push: (v: { x: number; y: number; shiftKey: boolean; altKey: boolean }) => void } | null };
  lastDragPointerRef: { current: { x: number; y: number; shiftKey: boolean } | null };
  isDrawingShape: { current: boolean };
  shapeDrawStart: { current: { x: number; y: number } | null };
  shapeDrawCurrent: { current: { x: number; y: number } | null };
}

export function createCanvasHover(ctx: CanvasHoverContext) {
  const {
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
  } = ctx;

  const currentPan = panRef?.current ?? pan;
  const currentZoom = zoomRef?.current ?? zoom;

  const hitAtWorld = (
    worldX: number,
    worldY: number,
    excludeIds?: ReadonlySet<string>,
    allowDerived = true
  ): DesignElement | null => {
    const activeScene = getActiveRenderScene();
    if (activeScene) {
      return hitTestElement(activeScene, worldX, worldY, { zoom: currentZoom, excludeIds, allowDerived });
    }
    return findElementAtPoint(getActivePage(docRef.current).children, worldX, worldY, excludeIds ? { excludeIds } : undefined);
  };

  const altOverDuplicateTarget = (clientX: number, clientY: number): boolean => {
    if (isDraggingElements.current || activeTool !== "select" || editingPathId) return false;
    const rect = currentContainerRect();
    if (!rect) return false;
    const worldX = Math.round(((clientX - rect.left) - currentPan.x) / currentZoom);
    const worldY = Math.round(((clientY - rect.top) - currentPan.y) / currentZoom);
    const hit = hitAtWorld(worldX, worldY, undefined, false);
    const targetId = hit
      ? resolveSingleClickTarget(docRef.current, getActivePage(docRef.current).children, hit, selectedIds)
      : null;
    const target = targetId ? findElementById(getActivePage(docRef.current).children, targetId) : null;
    return Boolean(target && !target.locked && selectedIds.has(target.id));
  };

  const handleCanvasMouseMove = (e: MouseEvent) => {
    if (isDrawingShape.current && shapeDrawStart.current && isCreatableTool(activeTool)) {
      const rect = currentContainerRect();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
      const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);

      const children = getActivePage(docRef.current).children;
      const startPoint = shapeDrawStart.current;
      const frame = findFrameAtPoint(children, startPoint.x, startPoint.y);
      const guides = guideSnapLines(children, frame?.id);
      shapeDrawCurrent.current = e.altKey
        ? { x: worldX, y: worldY }
        : snapPointToGuides(guides, { x: worldX, y: worldY }, SNAP_REACH_PX / currentZoom);
      const draft = computeShapeDraftBounds(
        activeTool,
        shapeDrawStart.current,
        shapeDrawCurrent.current,
        { shiftKey: e.shiftKey, altKey: e.altKey }
      );
      setShapeDraft(draft);
      return;
    }

    if (updateCanvasPan(e.clientX, e.clientY)) {
      return;
    }

    if (isDraggingElements.current && dragStartElements.current.size > 0) {
      lastDragPointerRef.current = { x: e.clientX, y: e.clientY, shiftKey: e.shiftKey };
      dragCoalescerRef.current?.push({ x: e.clientX, y: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey });
      return;
    } else if (isMarqueeActive.current && marqueeBox.current) {
      const rect = currentContainerRect();
      if (!rect) return;
      const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
      const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);

      marqueeBox.current.curX = worldX;
      marqueeBox.current.curY = worldY;

      const minX = Math.min(marqueeBox.current.startX, worldX);
      const maxX = Math.max(marqueeBox.current.startX, worldX);
      const minY = Math.min(marqueeBox.current.startY, worldY);
      const maxY = Math.max(marqueeBox.current.startY, worldY);

      setMarqueeRect({ x: minX, y: minY, width: maxX - minX, height: maxY - minY, subtract: !!e.altKey });
    } else if (e.altKey && !altOverDuplicateTarget(e.clientX, e.clientY) && primarySelected && selectedIds.size > 0) {
      const rect = currentContainerRect();
      if (rect) {
        const doc = docRef.current;
        const children = getActivePage(doc).children;
        const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
        const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);

        const hovered = hitAtWorld(worldX, worldY, selectedIds);
        const worldBoxOf = (el: DesignElement) =>
          transformBoundsToAABB(elementAABB(el), worldMatrixOf(doc, el))!;

        const refBox = selectionWorldBox(doc, selectedIds, primarySelected);
        const parent = selectionCommonParent(children, selectedIds);

        if (!refBox) {
          setMeasurement(null);
        } else if (hovered) {
          setMeasurement(computeMeasurement(refBox, worldBoxOf(hovered), parent?.id === hovered.id));
        } else if (parent) {
          setMeasurement(computeMeasurement(refBox, worldBoxOf(parent), true));
        } else {
          setMeasurement(null);
        }
      }
    } else if (!e.altKey && measurement) {
      setMeasurement(null);
    } else if (!e.altKey && activeTool === "select" && !editingPathId) {
      const rect = currentContainerRect();
      if (rect) {
        const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
        const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);
        const hit = hitAtWorld(worldX, worldY);
        const pierce = e.metaKey || e.ctrlKey;
        const nextId = !hit
          ? null
          : pierce
            ? hit.id
            : resolveSingleClickTarget(docRef.current, getActivePage(docRef.current).children, hit, selectedIds);
        if (nextId !== hoverSelectIdRef.current) {
          hoverSelectIdRef.current = nextId;
          setHoverSelectId(nextId);
        }
      }
    }
  };
  return { handleCanvasMouseMove };
}
