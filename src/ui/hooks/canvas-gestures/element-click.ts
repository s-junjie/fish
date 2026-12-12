import type { BooleanElement, ContainerElement, DesignDocument, DesignElement, TextElement } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../../core/dsl/document-ops";
import { createId } from "../../../core/id";
import { DEFAULT_FONT_FAMILY } from "../../../core/font-stack";
import { findBooleanChildAtPoint, hasBooleanAncestor } from "../../../core/geometry/boolean-hit";
import { isVectorEditable } from "../../../core/geometry/path-convert";
import {
  computeParentOrigin,
  elementWorldAABB,
  findElementById,
  findParentById,
  isContainer
} from "../../../core/geometry/tree-ops";
import { editableIds } from "../../../core/geometry/lock";
import { computeShapeDraftBounds, isCreatableTool, isSelectingTool } from "../../../core/geometry/shape-creation";
import { newTextInkAt } from "../../../core/geometry/ink-on";
import type { ToolType } from "../../../core/tools";
import { getGradientEditTarget } from "../gradient-edit";
import { isDerivedFrom, isDerivedNode } from "../../../core/interactions/component-inventory";
import { owningInstanceId, resolvedRoute } from "../../../core/interactions/component-swap";
import { selectionWorldBounds } from "../../../core/interactions/scale-ops";
import {
  activeScopeFrameIds,
  collectFrameAncestry,
  enclosingMasterComponent,
  findLockedFrame,
  hasSelectedDescendant
} from "./targeting";

function deepestSelected(route: DesignElement[], selectedIds: Set<string>): number {
  let level = 0;
  for (let i = 0; i < route.length; i++) {
    if (selectedIds.has(route[i].id)) level = i;
  }
  return level;
}

function stepInto(route: DesignElement[], level: number): DesignElement {
  for (let i = level + 1; i < route.length; i++) {
    if (route[i].type === "instance" && i < route.length - 1) return route[i];
  }
  return route[route.length - 1];
}

export interface ElementClickDeps {
  docRef: { current: DesignDocument };
  selectedIds: Set<string>;
  selectedIdsRef?: { current: Set<string> };
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: ToolType;
  setActiveTool: (tool: ToolType) => void;
  isPanModeRef: { current: boolean };
  editingPathId: string | null | undefined;
  editingPathIdRef?: { current: string | null | undefined };
  pan: { x: number; y: number };
  panRef?: { current: { x: number; y: number } };
  zoom: number;
  zoomRef?: { current: number };
  canvasContainerRef: { current: HTMLDivElement | null };
  commitSnapshot: (doc: DesignDocument) => void;
  startCanvasTextEdit: (el: TextElement) => void;
  startPathEdit?: (el: DesignElement) => void;
  openImageFillPanel: (el: DesignElement) => boolean;
  setShapeDraft: (draft: ReturnType<typeof computeShapeDraftBounds>) => void;
  setHoverSelectId: (id: string | null) => void;
  hoverSelectIdRef: { current: string | null };
  isDrawingShape: { current: boolean };
  shapeDrawStart: { current: { x: number; y: number } | null };
  shapeDrawCurrent: { current: { x: number; y: number } | null };
  startDragGesture: () => void;
  isDraggingElements: { current: boolean };
  dragStartMouse: { current: { x: number; y: number } };
  dragStartElements: { current: Map<string, { x: number; y: number; startOffset?: number }> };
  dragSelectionRef: { current: Set<string> };
  dragPrimary: { current: { id: string; box: { x: number; y: number; width: number; height: number } } | null };
  dragSnapExcludeRef: { current: Set<string> };
  isMarqueeActive: { current: boolean };
  marqueeBox: { current: { startX: number; startY: number; curX: number; curY: number } | null };
  onCommentAtElement?: (el: DesignElement, point: { x: number; y: number }) => void;
}

export function createElementClick(deps: ElementClickDeps) {
  const {
    docRef,
    selectedIds: renderedSelectedIds,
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
  } = deps;

  return (e: MouseEvent, el: DesignElement) => {
    const selectedIds = selectedIdsRef?.current ?? renderedSelectedIds;
    if (hoverSelectIdRef.current) {
      hoverSelectIdRef.current = null;
      setHoverSelectId(null);
    }
    if (e.button !== 0) return;
    if (isPanModeRef.current) return;

    if (activeTool === "comment") {
      e.stopPropagation();
      const container = canvasContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const currentPan = panRef?.current ?? pan;
      const currentZoom = zoomRef?.current ?? zoom;
      const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
      const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);
      onCommentAtElement?.(el, { x: worldX, y: worldY });
      return;
    }
    if (el.locked) {
      e.stopPropagation();
      return;
    }
    const currentEditingPathId = editingPathIdRef?.current !== undefined ? editingPathIdRef.current : editingPathId;
    const currentPan = panRef?.current ?? pan;
    const currentZoom = zoomRef?.current ?? zoom;

    if (currentEditingPathId) {
      e.stopPropagation();
      const container = canvasContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
      const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);

      isMarqueeActive.current = true;
      marqueeBox.current = { startX: worldX, startY: worldY, curX: worldX, curY: worldY };
      return;
    }

    if (isCreatableTool(activeTool)) {
      e.stopPropagation();
      const container = canvasContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const worldX = Math.round(((e.clientX - rect.left) - currentPan.x) / currentZoom);
      const worldY = Math.round(((e.clientY - rect.top) - currentPan.y) / currentZoom);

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

    if (!isSelectingTool(activeTool) && activeTool !== "text-on-path") {
      return;
    }

    e.stopPropagation();

    if (activeTool === "text-on-path") {
      const pathOrigin = computeParentOrigin(getActivePage(docRef.current).children, el.id);
      const pathBox = elementWorldAABB(el, pathOrigin.x, pathOrigin.y);
      const ink = newTextInkAt(docRef.current, {
        x: pathBox.x + pathBox.width / 2,
        y: pathBox.y + pathBox.height / 2
      });
      const newText: TextElement = {
        id: createId("text"),
        type: "text",
        name: `Text on ${el.name || el.type}`,
        x: el.x,
        y: el.y,
        width: Math.max(200, el.width),
        height: 48,
        content: "Text on Path",
        fills: [{ type: "solid", color: ink }],
        style: {
          fontSize: 24,
          fontFamily: DEFAULT_FONT_FAMILY,
          fontWeight: 400,
          color: ink
        },
        onPath: {
          pathId: el.id,
          startOffset: 0
        }
      };
      commitSnapshot(
        updateActivePageElements(docRef.current, [...getActivePage(docRef.current).children, newText])
      );
      setSelectedIds(new Set([newText.id]));
      setActiveTool("select");
      startCanvasTextEdit(newText);
      return;
    }

    const elements = getActivePage(docRef.current).children;

    if (
      el.type === "text" &&
      (e.detail ?? 0) >= 2 &&
      !e.metaKey &&
      !e.ctrlKey &&
      selectedIds.has(el.id)
    ) {
      startCanvasTextEdit(el as TextElement);
      return;
    }

    if (
      (e.detail ?? 0) >= 2 &&
      !e.metaKey &&
      !e.ctrlKey &&
      selectedIds.has(el.id) &&
      hasBooleanAncestor(elements, el.id) &&
      isVectorEditable(el) &&
      startPathEdit
    ) {
      startPathEdit(el);
      return;
    }

    const ownerId = owningInstanceId(docRef.current, el);
    const instanceEl = ownerId ? findElementById(elements, ownerId) : null;
    if (ownerId && instanceEl) {
      const route = isDerivedNode(el) ? resolvedRoute(docRef.current, el.id) : null;
      const level = route ? deepestSelected(route, selectedIds) : 0;
      const insideInstance = Array.from(selectedIds).some((id) => isDerivedFrom(ownerId, id));
      const exactPierce = e.metaKey || e.ctrlKey;
      const pierceInstance = exactPierce || (insideInstance && (e.detail ?? 0) >= 2);
      if (route && (pierceInstance || level > 0)) {
        const target = pierceInstance ? stepInto(route, level) : route[level];
        setSelectedIds(
          e.shiftKey ? new Set([...selectedIds, target.id]) : new Set([target.id])
        );
        return;
      }
      if (!pierceInstance) {
        el = instanceEl;
      }
    }

    if (
      (e.detail ?? 0) >= 2 &&
      !e.metaKey &&
      !e.ctrlKey &&
      !isContainer(el) &&
      selectedIds.size === 1 &&
      selectedIds.has(el.id) &&
      openImageFillPanel(el)
    ) {
      return;
    }

    const isFrameEl = isContainer(el);

    const applySelectionAndBeginDrag = (target: DesignElement, keepExisting = false) => {
      let nextSelection: Set<string>;
      const subtract = !keepExisting && e.altKey && !e.shiftKey && selectedIds.has(target.id);
      const deferredRemoval = !keepExisting && subtract && selectedIds.has(target.id);
      if (keepExisting || subtract) {
        nextSelection = new Set(selectedIds);
      } else if (e.shiftKey) {
        nextSelection = new Set(selectedIds);
        if (!nextSelection.has(target.id)) nextSelection.add(target.id);
      } else {
        if (!selectedIds.has(target.id)) nextSelection = new Set([target.id]);
        else nextSelection = new Set(selectedIds);
      }
      if (!keepExisting) setSelectedIds(nextSelection);

      if (deferredRemoval) {
        const onUp = (up: MouseEvent) => {
          window.removeEventListener("mouseup", onUp, true);
          const start = dragStartMouse.current;
          if (start && Math.hypot(up.clientX - start.x, up.clientY - start.y) > 3) return;
          if (editableIds(elements, nextSelection).size === 0) return;
          const without = new Set(selectedIds);
          without.delete(target.id);
          setSelectedIds(without);
        };
        window.addEventListener("mouseup", onUp, true);
      }

      if (isDerivedNode(target)) return;

      if (isSelectingTool(activeTool) && nextSelection.has(target.id)) {
        if (getGradientEditTarget()?.elId === target.id) return;
        startDragGesture();
        isDraggingElements.current = true;
        dragStartMouse.current = { x: e.clientX, y: e.clientY };
        const origins = new Map<string, { x: number; y: number; startOffset?: number }>();
        const movable = editableIds(elements, nextSelection);
        const topLevelSelected = Array.from(movable).filter((id) => {
          let curr = findParentById(elements, id);
          while (curr) {
            if (movable.has(curr.id)) return false;
            curr = findParentById(elements, curr.id);
          }
          return true;
        });
        for (const id of topLevelSelected) {
          const item = findElementById(elements, id);
          if (item) {
            origins.set(item.id, {
              x: item.x,
              y: item.y,
              startOffset: (item as TextElement).onPath?.startOffset
            });
          }
        }
        dragStartElements.current = origins;
        dragSelectionRef.current = new Set(nextSelection);
        dragSnapExcludeRef.current = new Set();

        const primaryId = topLevelSelected[0] ?? null;
        const unionBox = primaryId
          ? selectionWorldBounds(elements, new Set(topLevelSelected))
          : null;
        if (primaryId && unionBox) {
          dragPrimary.current = { id: primaryId, box: unionBox };
        } else {
          dragPrimary.current = null;
        }
      }
    };

    if (e.metaKey || e.ctrlKey) {
      if (el.type === "boolean") {
        const container = canvasContainerRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const wx = (e.clientX - rect.left - currentPan.x) / currentZoom;
          const wy = (e.clientY - rect.top - currentPan.y) / currentZoom;
          const leaf = findBooleanChildAtPoint(docRef.current, el, wx, wy, true);
          if (leaf) {
            applySelectionAndBeginDrag(leaf);
            return;
          }
        }
      }
      applySelectionAndBeginDrag(el);
      return;
    }

    if (el.type === "boolean") {
      const scopeIds = activeScopeFrameIds(elements, selectedIds);
      const isDouble = (e.detail ?? 0) >= 2;
      if (isDouble || scopeIds.has(el.id)) {
        const container = canvasContainerRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const wx = (e.clientX - rect.left - currentPan.x) / currentZoom;
          const wy = (e.clientY - rect.top - currentPan.y) / currentZoom;
          let curr: BooleanElement = el;
          let hit = findBooleanChildAtPoint(docRef.current, curr, wx, wy);
          while (
            hit &&
            hit.type === "boolean" &&
            (scopeIds.has(hit.id) || (selectedIds.has(hit.id) && isDouble))
          ) {
            curr = hit;
            hit = findBooleanChildAtPoint(docRef.current, curr, wx, wy);
          }
          if (hit) {
            if (isDouble && selectedIds.has(hit.id)) {
              if (hit.type === "text") {
                startCanvasTextEdit(hit as TextElement);
                return;
              }
              if (isVectorEditable(hit) && startPathEdit) {
                startPathEdit(hit);
                return;
              }
            }
            applySelectionAndBeginDrag(hit);
            return;
          }
        }
      }
    }

    const masterComponent = enclosingMasterComponent(elements, el);
    const insideMaster =
      masterComponent !== null &&
      hasSelectedDescendant(elements, selectedIds, masterComponent.id);
    if (masterComponent && !insideMaster) {
      if ((e.detail ?? 0) >= 2) {
        applySelectionAndBeginDrag(el);
      } else {
        applySelectionAndBeginDrag(masterComponent, selectedIds.has(masterComponent.id));
      }
      return;
    }

    const elParentFrame = findParentById(elements, el.id);
    const elParentIsFrame = elParentFrame && isContainer(elParentFrame);
    if (elParentFrame?.type === "boolean" && (e.detail ?? 0) >= 2) {
      applySelectionAndBeginDrag(el);
      return;
    }

    const scopeFrameIds = activeScopeFrameIds(elements, selectedIds);
    const inActiveScope =
      (elParentIsFrame && scopeFrameIds.has(elParentFrame.id)) || scopeFrameIds.has(el.id);
    if (inActiveScope) {
      applySelectionAndBeginDrag(el);
      return;
    }

    const pierceLeaf = !isFrameEl && elParentIsFrame && selectedIds.has(elParentFrame.id);

    let target: DesignElement = el;
    if (!isFrameEl && elParentFrame && !pierceLeaf) target = elParentFrame;

    const targetIsFrame = isContainer(target);
    const targetAncestry = collectFrameAncestry(elements, target.id);
    const targetDepth = targetIsFrame ? targetAncestry.length + 1 : 0;

    if (targetIsFrame && targetDepth === 1) {
      if (selectedIds.has(target.id) && (e.detail ?? 0) < 2) {
        applySelectionAndBeginDrag(target, true);
      } else {
        applySelectionAndBeginDrag(target);
      }
      return;
    }

    if ((e.detail ?? 0) >= 2 && pierceLeaf) {
      applySelectionAndBeginDrag(el);
      return;
    }

    let lockedFrame = findLockedFrame(targetAncestry, selectedIds);
    if (targetIsFrame && targetDepth >= 2 && selectedIds.has(target.id)) lockedFrame = target as ContainerElement;
    if (lockedFrame && (e.detail ?? 0) < 2) {
      applySelectionAndBeginDrag(lockedFrame, true);
      return;
    }

    if (!targetIsFrame) {
      applySelectionAndBeginDrag(target);
      return;
    }

    if (targetDepth === 2) {
      applySelectionAndBeginDrag(target);
      return;
    }

    if ((e.detail ?? 0) < 2) {
      const parent = findParentById(elements, target.id);
      if (parent && isContainer(parent)) applySelectionAndBeginDrag(parent);
      return;
    }

    if (targetDepth >= 4) {
      const parent = findParentById(elements, target.id);
      if (!parent || !selectedIds.has(parent.id)) return;
    }
    applySelectionAndBeginDrag(target);
    return;
  };
}
