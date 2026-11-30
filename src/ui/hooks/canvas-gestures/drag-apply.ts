import { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../../core/dsl/document-ops";
import { relayoutDocumentTree, computeDropSlot, computeAppendSlot, DropSlot } from "../../../core/compile";
import { layoutOf } from "../../../core/dsl/layout-flat";
import { calculateSnapping, GuideLine } from "../../../core/geometry/snap-guides";
import { calculateVisibleViewport } from "../../../core/geometry/cull";
import { snapCandidates } from "../../../core/geometry/snap-candidates";
import { guideSnapLines, type GuideLineSet } from "../../../core/layout/layout-guides";
import { measureSpan } from "../../../core/perf";
import { moveElementTo } from "../../../core/interactions/line-ops";
import { insertClones } from "../../../core/interactions/clipboard";
import { selectionWorldBounds } from "../../../core/interactions/scale-ops";
import {
  collectDescendantIds,
  computeParentOrigin,
  findElementById,
  findFrameAtPoint,
  findParentById,
  flattenElements,
  isContainer,
  mapElements,
  ownMasterId,
  removeElementFromTree
} from "../../../core/geometry/tree-ops";
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface DragOrigin {
  x: number;
  y: number;
  
  startOffset?: number;
}

export function projectOffsetAlongTangent(
  baseOffset: number,
  dx: number,
  dy: number,
  tangentX: number,
  tangentY: number,
  totalLength: number
): number {
  const tLen = Math.hypot(tangentX, tangentY) || 1;
  const alongPx = (dx * tangentX + dy * tangentY) / tLen;
  const next = baseOffset + (alongPx / totalLength) * 100;
  return Math.max(0, Math.min(100, Math.round(next * 10) / 10));
}

export function slideStartOffset(
  baseOffset: number,
  dx: number,
  dy: number,
  textId: string
): number | null {
  const guide = document.getElementById(`guide_path_${textId}`) as SVGPathElement | null;
  if (!guide) return null;
  let total: number;
  try {
    total = guide.getTotalLength();
  } catch {
    return null;
  }
  if (!(total > 0)) return null;
  const at = (total * Math.max(0, Math.min(100, baseOffset))) / 100;
  let from: DOMPoint;
  let to: DOMPoint;
  try {
    from = guide.getPointAtLength(Math.max(0, at - 1));
    to = guide.getPointAtLength(Math.min(total, at + 1));
  } catch {
    return null;
  }
  return projectOffsetAlongTangent(baseOffset, dx, dy, to.x - from.x, to.y - from.y, total);
}

export interface DuplicateUndo {
  
  cloneIds: string[];
  
  origins: Map<string, DragOrigin>;
  
  selection: Set<string>;
  
  primary: { id: string; box: Box } | null;
}

export interface SnapCandidateCache {
  dragged: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
  viewportKey: string;
  list: DesignElement[];
  
  lines: GuideLineSet;
}

export interface DragApplyContext {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  zoom: number;
  pan: { x: number; y: number };
  currentContainerRect: () => DOMRect | null;
  setActiveGuides: (guides: GuideLine[]) => void;
  setDragOverFrameId: (id: string | null) => void;
  setDropSlot: (slot: DropSlot | null) => void;
  setSelectedIds: (ids: Set<string>) => void;
  
  duplicateUndoRef: { current: DuplicateUndo | null };
  dragStartElements: { current: Map<string, DragOrigin> };
  dragSelectionRef: { current: Set<string> };
  dragSnapExcludeRef: { current: Set<string> };
  snapCacheRef: { current: SnapCandidateCache | null };
  dragPrimary: { current: { id: string; box: Box } | null };
  dragStartMouse: { current: { x: number; y: number } };
  hasMovedBeyondThreshold: { current: boolean };
  dropSlotRef: { current: DropSlot | null };
  dropSlotParentRef: { current: string | null };
}

export function createDragApply(ctx: DragApplyContext) {
  const {
    docRef,
    setDoc,
    zoom,
    pan,
    currentContainerRect,
    setActiveGuides,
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
    dropSlotParentRef
  } = ctx;

  const materializeDragDuplicates = () => {
    const sourceIds = [...dragStartElements.current.keys()];
    if (sourceIds.length === 0) return;

    const before = getActivePage(docRef.current).children;

    const restored = mapElements(before, (el) => {
      const origin = dragStartElements.current.get(el.id);
      if (!origin) return el;
      if (el.type === "text" && el.onPath?.pathId && origin.startOffset !== undefined) {
        return { ...el, onPath: { ...el.onPath, startOffset: origin.startOffset } };
      }
      return moveElementTo(el, origin.x, origin.y);
    });

    const sources: DesignElement[] = [];
    for (const id of sourceIds) {
      const source = findElementById(restored, id);
      if (source) sources.push(source);
    }
    if (sources.length === 0) return;

    const { elements, newIds, rootIdBySource } = insertClones(restored, sources, { x: 0, y: 0 });

    const needsStackSlot = newIds.some((id) => Boolean(layoutOf(findParentById(elements, id))));
    const laidOut = needsStackSlot ? relayoutDocumentTree(elements) : elements;
    setDoc((prev) => {
      const nextDoc = updateActivePageElements(prev, laidOut);
      return nextDoc;
    });

    const after = getActivePage(docRef.current).children;
    const cloneIds = new Set<string>();
    const cloneOrigins = new Map<string, DragOrigin>();
    for (const cloneId of rootIdBySource.values()) {
      const clone = findElementById(after, cloneId);
      if (!clone) continue;
      cloneIds.add(cloneId);
      cloneOrigins.set(cloneId, { x: clone.x, y: clone.y });
    }
    if (cloneIds.size === 0) return;

    duplicateUndoRef.current = {
      cloneIds: [...cloneIds],
      origins: new Map(dragStartElements.current),
      selection: new Set(dragSelectionRef.current),
      primary: dragPrimary.current
    };

    dragStartElements.current = cloneOrigins;
    dragSelectionRef.current = cloneIds;
    dragSnapExcludeRef.current = new Set(
      sources.flatMap((source) => [source.id, ...collectDescendantIds(source)])
    );
    setSelectedIds(cloneIds);

    const primaryCloneId = dragPrimary.current
      ? rootIdBySource.get(dragPrimary.current.id)
      : undefined;
    const nextPrimary = primaryCloneId ? findElementById(after, primaryCloneId) : null;
    if (nextPrimary) {

      const unionBox = selectionWorldBounds(after, cloneIds);
      dragPrimary.current = unionBox ? { id: nextPrimary.id, box: unionBox } : null;
    } else {
      dragPrimary.current = null;
    }
  };

  const revertDragDuplicates = (): boolean => {
    const undo = duplicateUndoRef.current;
    if (!undo) return false;
    duplicateUndoRef.current = null;

    let stripped = getActivePage(docRef.current).children;
    let restacked = false;
    for (const id of undo.cloneIds) {

      if (layoutOf(findParentById(stripped, id))) restacked = true;
      stripped = removeElementFromTree(stripped, id)[0];
    }
    setDoc((prev) =>
      updateActivePageElements(prev, restacked ? relayoutDocumentTree(stripped) : stripped)
    );

    dragStartElements.current = undo.origins;
    dragSelectionRef.current = undo.selection;
    dragSnapExcludeRef.current = new Set<string>();
    dragPrimary.current = undo.primary;
    setSelectedIds(undo.selection);
    return true;
  };

  const applyDragFrame = (clientX: number, clientY: number, shiftKey: boolean, altKey: boolean) => {
    const screenDist = Math.hypot(clientX - dragStartMouse.current.x, clientY - dragStartMouse.current.y);
    if (!hasMovedBeyondThreshold.current) {
      if (screenDist < 3) return;
      hasMovedBeyondThreshold.current = true;
    }

    if (altKey) {
      if (!duplicateUndoRef.current) materializeDragDuplicates();
    } else {
      revertDragDuplicates();
    }

    let totalDx = Math.round((clientX - dragStartMouse.current.x) / zoom);
    let totalDy = Math.round((clientY - dragStartMouse.current.y) / zoom);

    const lockX = shiftKey && Math.abs(totalDx) < Math.abs(totalDy);
    const lockY = shiftKey && !lockX;
    if (lockX) totalDx = 0;
    if (lockY) totalDy = 0;

    const primary = dragPrimary.current;
    if (primary) {
      const startBox = primary.box;
      const rect = currentContainerRect();
      const draggedIds = dragSelectionRef.current;
      const pageCanvas = getActivePage(docRef.current).canvas;
      {
        const vp = rect ? calculateVisibleViewport(pan, zoom, rect.width, rect.height, 0) : null;
        const snapExcluded = dragSnapExcludeRef.current;
        
        const vpKey = vp ? `${vp.x}|${vp.y}|${vp.width}|${vp.height}` : "";
        const cached = snapCacheRef.current;
        const reusable =
          cached &&
          cached.dragged === draggedIds &&
          cached.excluded === snapExcluded &&
          cached.viewportKey === vpKey;
        const siblings = reusable
          ? cached.list
          : measureSpan("fish.snapCandidates", () => {
              const children = getActivePage(docRef.current).children;
              const list = snapCandidates(children, draggedIds, snapExcluded, vp);

              const owner = findParentById(children, primary.id)?.id;
              snapCacheRef.current = {
                dragged: draggedIds,
                excluded: snapExcluded,
                viewportKey: vpKey,
                list,

                lines: guideSnapLines(children, owner)
              };
              return list;
            });
        const snap = calculateSnapping(
          { x: startBox.x + totalDx, y: startBox.y + totalDy, width: startBox.width, height: startBox.height },
          zoom,
          pageCanvas.width,
          pageCanvas.height,
          siblings,
          snapCacheRef.current?.lines
        );

        if (lockX) {
          totalDy = Math.round(snap.snappedY - startBox.y);
          setActiveGuides(snap.guides.filter((g) => g.orientation === "horizontal"));
        } else if (lockY) {
          totalDx = Math.round(snap.snappedX - startBox.x);
          setActiveGuides(snap.guides.filter((g) => g.orientation === "vertical"));
        } else {
          totalDx = Math.round(snap.snappedX - startBox.x);
          totalDy = Math.round(snap.snappedY - startBox.y);
          setActiveGuides(snap.guides);
        }
      }

      const curCx = startBox.x + totalDx + startBox.width / 2;
      const curCy = startBox.y + totalDy + startBox.height / 2;

      const draggedEl = findElementById(getActivePage(docRef.current).children, primary.id);
      const forbidden =
        draggedEl?.type === "component"
          ? flattenElements(getActivePage(docRef.current).children)
              .filter((el) => el.type === "component" || el.type === "componentSet")
              .map((el) => el.id)
          : [ownMasterId(draggedEl)].filter((id): id is string => Boolean(id));

      const target = findFrameAtPoint(getActivePage(docRef.current).children, curCx, curCy, [
        ...draggedIds,
        ...forbidden
      ]);
      const parentId = findParentById(getActivePage(docRef.current).children, primary.id)?.id ?? null;

      const nextHighlight = target && target.id !== parentId ? target.id : null;
      setDragOverFrameId(nextHighlight);

      if (rect) {
        const worldX = ((clientX - rect.left) - pan.x) / zoom;
        const worldY = ((clientY - rect.top) - pan.y) / zoom;
        const targetId = nextHighlight ?? parentId;
        const container = targetId ? findElementById(getActivePage(docRef.current).children, targetId) : null;

        const draggedIsFree = Array.from(draggedIds).some(
          (id) => findElementById(getActivePage(docRef.current).children, id)?.position === "absolute"
        );
        if (container && isContainer(container) && layoutOf(container) && !draggedIsFree) {
          const parentOrigin = computeParentOrigin(getActivePage(docRef.current).children, container.id);
          const containerWorldOrigin = { x: parentOrigin.x + container.x, y: parentOrigin.y + container.y };
          const containerLayout = layoutOf(container);
          const isGridTarget = containerLayout?.mode === "grid" && containerLayout.masonry !== true;
          const slot = !isGridTarget && nextHighlight && nextHighlight !== parentId
            ? computeAppendSlot(container, draggedIds, containerWorldOrigin)
            : computeDropSlot(container, draggedIds, { x: worldX, y: worldY }, containerWorldOrigin);
          dropSlotRef.current = slot;
          dropSlotParentRef.current = container.id;
          setDropSlot(slot);
        } else if (dropSlotRef.current) {
          dropSlotRef.current = null;
          dropSlotParentRef.current = null;
          setDropSlot(null);
        }
      }
    }

    setDoc((prev) => {
      const nextDoc = updateActivePageElements(
        prev,
        mapElements(getActivePage(prev).children, (el) => {
          const origin = dragStartElements.current.get(el.id);
          if (origin) {

            if (el.type === "text" && el.onPath?.pathId && origin.startOffset !== undefined) {
              const next = slideStartOffset(origin.startOffset, totalDx, totalDy, el.id);
              return next === null ? el : { ...el, onPath: { ...el.onPath, startOffset: next } };
            }
            return moveElementTo(el, origin.x + totalDx, origin.y + totalDy);
          }
          return el;
        })
      );
      return nextDoc;
    });
  };
  return { materializeDragDuplicates, revertDragDuplicates, applyDragFrame };
}
