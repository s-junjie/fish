import { DesignDocument, DesignElement, TextElement } from "../../../core/dsl/types";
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
import { hasBooleanAncestor } from "../../../core/geometry/boolean-hit";
import { getActiveRenderScene } from "../../../core/engine/active-scene";
import { resolveOnPathSvgGuide } from "../../../core/engine/canvas2d-on-path";
import { clearDragPreview, publishDragPreview } from "../../../core/engine/drag-bus";
import { expandSubtreeIds, hasVisibleNodeAboveExcluded } from "../../../core/engine/renderer-helpers";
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

interface DragSessionMeta {
  selection: ReadonlySet<string>;
  canUseFastDrag: boolean;
  rootIds: ReadonlySet<string>;
  subtreeIds: ReadonlySet<string>;
  parentId: string | null;
  excludeForFrameHit: string[];
  draggedIsFree: boolean;
}

function guidesEqual(a: readonly GuideLine[], b: readonly GuideLine[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ga = a[i];
    const gb = b[i];
    if (
      ga.orientation !== gb.orientation ||
      ga.position !== gb.position ||
      ga.start !== gb.start ||
      ga.end !== gb.end
    ) {
      return false;
    }
  }
  return true;
}

function dropSlotEqual(a: DropSlot | null, b: DropSlot | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.index === b.index &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.parentId === b.parentId &&
    a.cell?.row === b.cell?.row &&
    a.cell?.column === b.cell?.column
  );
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
  textEl: TextElement,
  elements: DesignElement[]
): number | null {
  const resolved = resolveOnPathSvgGuide(elements, textEl);
  if (!resolved) return null;
  const { pathEl: guide, totalLength: total } = resolved;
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
  pendingDragDeltaRef?: { current: { dx: number; dy: number } | null };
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
  const pendingDragDeltaRef = ctx.pendingDragDeltaRef ?? { current: null };

  let sessionMeta: DragSessionMeta | null = null;
  let lastGuides: GuideLine[] = [];
  let lastDragOverId: string | null | undefined = undefined;

  const commitTranslationToDoc = (dx: number, dy: number) => {
    setDoc((prev) => {
      const pageChildren = getActivePage(prev).children;
      return updateActivePageElements(
        prev,
        mapElements(pageChildren, (el) => {
          const origin = dragStartElements.current.get(el.id);
          if (origin) {
            if (el.type === "text" && el.onPath?.pathId && origin.startOffset !== undefined) {
              const next = slideStartOffset(origin.startOffset, dx, dy, el, pageChildren);
              return next === null ? el : { ...el, onPath: { ...el.onPath, startOffset: next } };
            }
            return moveElementTo(el, origin.x + dx, origin.y + dy);
          }
          return el;
        })
      );
    });
  };

  const flushPendingDrag = () => {
    const pending = pendingDragDeltaRef.current;
    pendingDragDeltaRef.current = null;
    sessionMeta = null;
    lastGuides = [];
    lastDragOverId = undefined;
    if (pending && (pending.dx !== 0 || pending.dy !== 0)) {
      commitTranslationToDoc(pending.dx, pending.dy);
      clearDragPreview(true);
    } else {
      clearDragPreview(false);
    }
  };

  const resolveSessionMeta = (children: DesignElement[]): DragSessionMeta => {
    const draggedIds = dragSelectionRef.current;
    if (sessionMeta && sessionMeta.selection === draggedIds) {
      return sessionMeta;
    }

    const rootIds = new Set<string>(dragStartElements.current.keys());
    const primary = dragPrimary.current;
    const draggedEl = primary ? findElementById(children, primary.id) : null;
    const forbidden =
      draggedEl?.type === "component"
        ? flattenElements(children)
            .filter((el) => el.type === "component" || el.type === "componentSet")
            .map((el) => el.id)
        : [ownMasterId(draggedEl)].filter((id): id is string => Boolean(id));
    const parentId = primary ? (findParentById(children, primary.id)?.id ?? null) : null;
    const draggedIsFree = Array.from(draggedIds).some(
      (id) => findElementById(children, id)?.position === "absolute"
    );

    const activeScene = getActiveRenderScene();
    let canUseFastDrag = Boolean(activeScene && rootIds.size > 0 && rootIds.size <= 32);
    if (canUseFastDrag && activeScene) {
      for (const [id, origin] of dragStartElements.current) {
        if (origin.startOffset !== undefined) {
          canUseFastDrag = false;
          break;
        }
        const el = findElementById(children, id);
        if (!el || !activeScene.byId.has(id) || hasBooleanAncestor(children, id)) {
          canUseFastDrag = false;
          break;
        }
        if (activeScene.onPathGuides.size > 0) {
          const boundIds = new Set([id, ...collectDescendantIds(el)]);
          for (const textId of activeScene.onPathGuides.keys()) {
            const textNode = activeScene.byId.get(textId);
            const pathId = (textNode?.el as { onPath?: { pathId?: string } } | undefined)?.onPath?.pathId;
            if (boundIds.has(textId) || (pathId && boundIds.has(pathId))) {
              canUseFastDrag = false;
              break;
            }
          }
          if (!canUseFastDrag) break;
        }
      }
    }

    const subtreeIds = (canUseFastDrag && activeScene ? expandSubtreeIds(activeScene, rootIds) : null) ?? rootIds;
    if (canUseFastDrag && activeScene && hasVisibleNodeAboveExcluded(activeScene, subtreeIds)) {
      canUseFastDrag = false;
    }

    sessionMeta = {
      selection: draggedIds,
      canUseFastDrag,
      rootIds,
      subtreeIds,
      parentId,
      excludeForFrameHit: [...draggedIds, ...forbidden],
      draggedIsFree
    };
    return sessionMeta;
  };

  const materializeDragDuplicates = () => {
    const sourceIds = [...dragStartElements.current.keys()];
    if (sourceIds.length === 0) return;

    pendingDragDeltaRef.current = null;
    sessionMeta = null;
    clearDragPreview();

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
    setDoc((prev) => updateActivePageElements(prev, laidOut));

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
    pendingDragDeltaRef.current = null;
    sessionMeta = null;
    clearDragPreview();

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

    const page = getActivePage(docRef.current);
    const children = page.children;
    const meta = resolveSessionMeta(children);
    const primary = dragPrimary.current;

    if (primary) {
      const startBox = primary.box;
      const rect = currentContainerRect();
      const draggedIds = dragSelectionRef.current;
      const pageCanvas = page.canvas;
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
              const list = snapCandidates(children, draggedIds, snapExcluded, vp);
              snapCacheRef.current = {
                dragged: draggedIds,
                excluded: snapExcluded,
                viewportKey: vpKey,
                list,
                lines: guideSnapLines(children, meta.parentId ?? undefined)
              };
              return list;
            });
        const snap = calculateSnapping(
          { x: startBox.x + totalDx, y: startBox.y + totalDy, width: startBox.width, height: startBox.height },
          zoom,
          pageCanvas?.width,
          pageCanvas?.height,
          siblings,
          snapCacheRef.current?.lines
        );

        let nextGuides: GuideLine[];
        if (lockX) {
          totalDy = Math.round(snap.snappedY - startBox.y);
          nextGuides = snap.guides.filter((g) => g.orientation === "horizontal");
        } else if (lockY) {
          totalDx = Math.round(snap.snappedX - startBox.x);
          nextGuides = snap.guides.filter((g) => g.orientation === "vertical");
        } else {
          totalDx = Math.round(snap.snappedX - startBox.x);
          totalDy = Math.round(snap.snappedY - startBox.y);
          nextGuides = snap.guides;
        }
        if (!guidesEqual(lastGuides, nextGuides)) {
          lastGuides = nextGuides;
          setActiveGuides(nextGuides);
        }
      }

      const curCx = startBox.x + totalDx + startBox.width / 2;
      const curCy = startBox.y + totalDy + startBox.height / 2;

      const target = findFrameAtPoint(children, curCx, curCy, meta.excludeForFrameHit);
      const nextHighlight = target && target.id !== meta.parentId ? target.id : null;
      if (nextHighlight !== lastDragOverId) {
        lastDragOverId = nextHighlight;
        setDragOverFrameId(nextHighlight);
      }

      if (rect) {
        const worldX = ((clientX - rect.left) - pan.x) / zoom;
        const worldY = ((clientY - rect.top) - pan.y) / zoom;
        const targetId = nextHighlight ?? meta.parentId;
        const container = targetId ? findElementById(children, targetId) : null;

        if (container && isContainer(container) && layoutOf(container) && !meta.draggedIsFree) {
          const parentOrigin = computeParentOrigin(children, container.id);
          const containerWorldOrigin = { x: parentOrigin.x + container.x, y: parentOrigin.y + container.y };
          const containerLayout = layoutOf(container);
          const isGridTarget = containerLayout?.mode === "grid" && containerLayout.masonry !== true;
          const slot = !isGridTarget && nextHighlight && nextHighlight !== meta.parentId
            ? computeAppendSlot(container, draggedIds, containerWorldOrigin)
            : computeDropSlot(container, draggedIds, { x: worldX, y: worldY }, containerWorldOrigin);
          if (!dropSlotEqual(dropSlotRef.current, slot)) {
            dropSlotRef.current = slot;
            dropSlotParentRef.current = container.id;
            setDropSlot(slot);
          }
        } else if (dropSlotRef.current) {
          dropSlotRef.current = null;
          dropSlotParentRef.current = null;
          setDropSlot(null);
        }
      }
    }

    if (meta.canUseFastDrag) {
      const activeScene = getActiveRenderScene();
      if (
        activeScene &&
        hasVisibleNodeAboveExcluded(activeScene, meta.subtreeIds, null, totalDx, totalDy)
      ) {
        meta.canUseFastDrag = false;
        pendingDragDeltaRef.current = null;
        clearDragPreview(true);
        commitTranslationToDoc(totalDx, totalDy);
        return;
      }
      pendingDragDeltaRef.current = { dx: totalDx, dy: totalDy };
      publishDragPreview(meta.rootIds, totalDx, totalDy);
      return;
    }

    commitTranslationToDoc(totalDx, totalDy);
  };

  return { materializeDragDuplicates, revertDragDuplicates, applyDragFrame, flushPendingDrag };
}
