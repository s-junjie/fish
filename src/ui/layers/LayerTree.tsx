import { useState, useRef, useMemo, useCallback, StateUpdater, Dispatch } from "preact/hooks";
import { focusAndSelectOnMount, mergeRefs, useRefEffect } from "../hooks/lifecycle";
import type { ComponentChildren } from "preact";
import { DesignElement, DesignDocument, PaintStack } from "../../core/dsl/types";
import { firstImagePaint } from "../../core/dsl/image-fill";
import { findElementById, findParentById, flattenElements, isContainer } from "../../core/geometry/tree-ops";
import { isDerivedNode } from "../../core/interactions/component-inventory";
import { resolveInstanceSelection } from "../../core/interactions/instance-resolve";
import { layerRangeSelection, visibleLayerRowIds } from "./range-select";
import { filterLayerTree } from "./layer-search";
import { derivedRowPath, hasRows, layerRowsOf } from "./instance-rows";
import { isOutOfFlow, rowOrderOf, type RowOrder } from "./row-order";
import {
  collapsedRunHeight,
  LAYER_LIST_PADDING,
  LAYER_ROW_GAP_NESTED,
  LAYER_ROW_GAP_ROOT,
  LAYER_ROW_HEIGHT,
  PlannedRow,
  planRows,
  rowIsVisible,
  selectedSubtreeIds,
  visibleRowWindow
} from "./row-window";
import { LayerRow, BASE_PADDING, INDENT_PER_LEVEL } from "./LayerRow";
import { clearHoveredLayerId, setHoveredLayerId } from "./layer-hover";
import { ExternalImageMenu } from "./ExternalImageMenu";
import { useElementSize } from "../hooks/useElementSize";
import { createRafCoalescer } from "../raf";
import { measureSpan } from "../../core/perf";
import { t } from "../../i18n";
import {
  arrayDropPosition,
  layerDragBlock,
  LayerDropPosition,
  LayerDropSlot
} from "./layer-reorder";
import { LayerDragGhost, stackDepthFor } from "./LayerDragGhost";
import { applyDragWheelScroll, createDragAutoScroller, type DragAutoScroller } from "./drag-autoscroll";

export type { LayerDropPosition, LayerDropSlot };

export interface LayerTreeProps {
  elements: DesignElement[];
  selectedIds: Set<string>;
  primarySelectedId?: string | null;
  onSelect: (ids: Set<string>) => void;
  onReorder: (sourceIds: string[], targetId: string, position: LayerDropPosition) => void;
  onToggleVisibility: (id: string, nextVisible: boolean) => void;
  onToggleLock: (id: string, nextLocked: boolean) => void;
  renamingId: string | null;
  onStartRename?: (id: string) => void;
  onCommitRename: (id: string, newName: string) => void;
  onCancelRename: () => void;
  docRef?: { current: DesignDocument };
  onRowContextMenu?: (e: any, layerId: string) => void;
  onEmbedAsset?: (assetId: string) => Promise<void> | void;
  collapsedIds: Set<string>;
  setCollapsedIds: Dispatch<StateUpdater<Set<string>>>;
  expandedInstances: Set<string>;
  setExpandedInstances: Dispatch<StateUpdater<Set<string>>>;
  revealToken?: number;
  searchQuery?: string;
}

export function LayerTree({
  elements,
  selectedIds,
  primarySelectedId,
  onSelect,
  onReorder,
  onToggleVisibility,
  onToggleLock,
  renamingId,
  onStartRename,
  onCommitRename,
  onCancelRename,
  docRef,
  onRowContextMenu,
  onEmbedAsset,
  collapsedIds,
  setCollapsedIds,
  expandedInstances,
  setExpandedInstances,
  revealToken = 0,
  searchQuery = ""
}: LayerTreeProps) {
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [dragOverInfo, setDragOverInfo] = useState<{ id: string; position: LayerDropSlot } | null>(null);
  const [dragStack, setDragStack] = useState<{ depth: number; x: number; y: number; width: number; height: number } | null>(null);
  const [embeddingAssetIds, setEmbeddingAssetIds] = useState<Set<string>>(new Set());
  const renameSettledRef = useRef(false);
  const [renameDraftAt, setRenameDraftAt] = useState<{ id: string | null; text: string } | null>(null);
  const renameSeededRef = useRef<string | null>(null);
  const [activeMenu, setActiveMenu] = useState<{ assetId: string; isVideo?: boolean; anchor: HTMLElement } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  if (renamingId && renameSeededRef.current !== renamingId) {
    renameSeededRef.current = renamingId;
    renameSettledRef.current = false;
    if (renameDraftAt !== null) setRenameDraftAt(null);
  } else if (!renamingId && renameSeededRef.current !== null) {
    renameSeededRef.current = null;
  }
  const renameSeed = renamingId
    ? flattenElements(elements).find((el) => el.id === renamingId)
    : undefined;
  const renameDraft =
    renameDraftAt && renameDraftAt.id === (renamingId ?? null)
      ? renameDraftAt.text
      : (renameSeed?.name || renameSeed?.type || "");
  const setRenameDraft = (text: string) => setRenameDraftAt({ id: renamingId ?? null, text });
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const revealedSelectionRef = useRef<string | null>(null);
  const revealTokenRef = useRef(revealToken);
  const dragBlockRef = useRef<string[] | null>(null);
  const dragOverRef = useRef<{ id: string; position: LayerDropSlot; order: RowOrder } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const suppressClickRef = useRef(false);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const autoScrollRef = useRef<DragAutoScroller | null>(null);
  const updateDropTargetRef = useRef<(clientX: number, clientY: number) => void>(() => {});
  if (!autoScrollRef.current) {
    autoScrollRef.current = createDragAutoScroller(
      () => scrollContainerRef.current,
      () => {
        const pt = pointerPosRef.current;
        if (pt) updateDropTargetRef.current(pt.x, pt.y);
      }
    );
  }

  const activeSelectedId = primarySelectedId ?? selectedIds.values().next().value ?? null;

  const searchFilter = useMemo(
    () => filterLayerTree(elements, searchQuery, docRef?.current),
    [elements, searchQuery, docRef]
  );

  const visibleElements = useMemo(
    () => (searchFilter ? elements.filter((el) => searchFilter.includeIds.has(el.id)) : elements),
    [elements, searchFilter]
  );

  const rowsOf = useCallback(
    (el: DesignElement) => {
      const kids = layerRowsOf(docRef?.current, el);
      return searchFilter ? kids.filter((kid) => searchFilter.includeIds.has(kid.id)) : kids;
    },
    [docRef, searchFilter]
  );
  const rowOrder = (parent: DesignElement) => rowOrderOf(docRef?.current, parent);

  const hiddenIds = useMemo(() => {
    const hidden = new Set(collapsedIds);
    for (const el of flattenElements(elements)) {
      if (el.type === "instance" && !expandedInstances.has(el.id)) hidden.add(el.id);
    }
    return hidden;
  }, [elements, collapsedIds, expandedInstances]);

  const effectiveHiddenIds = useMemo(() => {
    if (!searchFilter) return hiddenIds;
    const next = new Set(hiddenIds);
    for (const id of searchFilter.expandIds) next.delete(id);
    return next;
  }, [hiddenIds, searchFilter]);

  const isRowCollapsed = useCallback(
    (el: DesignElement) => effectiveHiddenIds.has(el.id),
    [effectiveHiddenIds]
  );

  const plan = useMemo(
    () => measureSpan("fish.layerPlan", () =>
      planRows(visibleElements, { collapsedIds: effectiveHiddenIds, rowsOf, rowOrderOf: rowOrder })
    ),
    [visibleElements, effectiveHiddenIds, rowsOf]
  );

  const selectedSubtree = useMemo(() => selectedSubtreeIds(elements, selectedIds), [elements, selectedIds]);

  const [viewport, viewportHost] = useElementSize<HTMLDivElement>();
  const hoverHost = useRefEffect<HTMLDivElement>(() => () => {
    clearHoveredLayerId();
    dragCleanupRef.current?.();
    autoScrollRef.current?.stop();
  });
  const win = visibleRowWindow(scrollTop, viewport.height);

  const scrollSinkRef = useRef<ReturnType<typeof createRafCoalescer<number>> | null>(null);
  if (!scrollSinkRef.current) {
    scrollSinkRef.current = createRafCoalescer<number>((top) => setScrollTop(top));
  }
  const onScroll = (e: Event) => {
    scrollSinkRef.current!.push((e.currentTarget as HTMLDivElement).scrollTop);
    const pt = pointerPosRef.current;
    if (pt && dragBlockRef.current) updateDropTargetRef.current(pt.x, pt.y);
  };

  const revealLayoutRef = useRef({ elements, plan });
  revealLayoutRef.current = { elements, plan };

  const revealHost = useRefEffect<HTMLDivElement>((el) => {
    scrollContainerRef.current = el;
    const forceReveal = revealTokenRef.current !== revealToken;
    if (forceReveal) {
      revealTokenRef.current = revealToken;
      revealedSelectionRef.current = null;
    }

    if (!activeSelectedId) {
      revealedSelectionRef.current = null;
      return;
    }

    if (revealedSelectionRef.current !== activeSelectedId) {
      const { elements: liveElements } = revealLayoutRef.current;
      let cur: string | null = activeSelectedId;
      const toReveal: string[] = [];
      while (cur) {
        const parent = findParentById(liveElements, cur);
        if (!parent) break;
        if (collapsedIds.has(parent.id)) {
          toReveal.push(parent.id);
        }
        cur = parent.id;
      }

      const selected = findElementById(liveElements, activeSelectedId);
      if (!selected) {
        for (const rowId of derivedRowPath(docRef?.current, activeSelectedId)) {
          if (collapsedIds.has(rowId) || !expandedInstances.has(rowId)) toReveal.push(rowId);
        }
      } else if (forceReveal && hasRows(docRef?.current, selected)) {
        const collapsed =
          selected.type === "instance" ? !expandedInstances.has(selected.id) : collapsedIds.has(selected.id);
        if (collapsed) toReveal.push(selected.id);
      }

      if (toReveal.length > 0) {
        setCollapsedIds((prev) => {
          const next = new Set(prev);
          for (const id of toReveal) next.delete(id);
          return next;
        });
        setExpandedInstances((prev) => new Set([...prev, ...toReveal]));
        return;
      }
    }

    if (revealedSelectionRef.current === activeSelectedId) return;

    const rafId = requestAnimationFrame(() => {
      revealedSelectionRef.current = activeSelectedId;

      const container = el;
      const row = revealLayoutRef.current.plan.byId.get(activeSelectedId);
      if (!container || !row || container.clientHeight <= 0) return;

      const rowTop = row.top;
      const rowBottom = row.top + LAYER_ROW_HEIGHT;
      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;

      if (rowBottom <= viewTop) {
        container.scrollTo({ top: Math.max(0, rowTop - LAYER_LIST_PADDING), behavior: "instant" });
      } else if (rowTop >= viewBottom) {
        const centeredTop = rowTop - Math.round((container.clientHeight - LAYER_ROW_HEIGHT) / 2);
        container.scrollTo({
          top: Math.max(0, centeredTop),
          behavior: "instant"
        });
      }
    });

    return () => cancelAnimationFrame(rafId);
  }, [activeSelectedId, collapsedIds, expandedInstances, revealToken]);

  const dragging = dragStack !== null;

  const toggleCollapse = (el: DesignElement, e: MouseEvent) => {
    e.stopPropagation();
    const setter = el.type === "instance" ? setExpandedInstances : setCollapsedIds;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(el.id)) next.delete(el.id);
      else next.add(el.id);
      return next;
    });
  };

  const handleRowSelect = (el: DesignElement, e: MouseEvent) => {
    if (e.shiftKey) {
      const ranged = layerRangeSelection(
        visibleLayerRowIds(visibleElements, effectiveHiddenIds, rowsOf, rowOrder),
        selectionAnchorId,
        el.id,
        selectedIds
      );
      if (ranged) {
        onSelect(ranged);
        return;
      }
    } else if (e.metaKey || e.ctrlKey) {
      const next = new Set(selectedIds);
      if (next.has(el.id)) next.delete(el.id);
      else next.add(el.id);
      onSelect(next);
      setSelectionAnchorId(el.id);
      return;
    }
    onSelect(new Set([el.id]));
    setSelectionAnchorId(el.id);
  };

  const externalAssetFor = (el: DesignElement) => {
    const isVideoEl = el.type === "video";
    const assetId = isVideoEl ? (el as any).assetId : firstImagePaint(el as { fills?: PaintStack })?.assetId;
    const uri = assetId ? docRef?.current?.assets?.find((a) => a.id === assetId)?.uri : undefined;
    if (!assetId || !uri || !(uri.startsWith("http://") || uri.startsWith("https://"))) return null;
    const embedding = embeddingAssetIds.has(assetId);
    return {
      assetId,
      isVideo: isVideoEl,
      title: isVideoEl
        ? embedding
          ? t("layers.embeddingVideo")
          : t("layers.embedVideo")
        : embedding
          ? t("layers.embeddingImage")
          : t("layers.embedImage"),
      active: el.locked || el.visible === false
    };
  };

  updateDropTargetRef.current = (clientX: number, clientY: number) => {
    const block = dragBlockRef.current;
    const container = scrollContainerRef.current;
    if (!block || !container) return;

    const cRect = container.getBoundingClientRect();
    let rowEl: HTMLElement | null = null;
    if (typeof document.elementFromPoint === "function") {
      const clampedX = Math.max(cRect.left + 8, Math.min(cRect.right - 8, clientX));
      const clampedY = Math.max(cRect.top + 4, Math.min(cRect.bottom - 4, clientY));
      const hit = document.elementFromPoint(clampedX, clampedY) as HTMLElement | null;
      rowEl = hit?.closest?.("[data-layer-row]") as HTMLElement | null;
      if (rowEl && !container.contains(rowEl)) rowEl = null;
    }

    if (!rowEl) {
      const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-layer-row]"));
      if (rows.length > 0) {
        rowEl = clientY < cRect.top ? rows[0] : rows[rows.length - 1];
      }
    }

    if (!rowEl) {
      dragOverRef.current = null;
      setDragOverInfo(null);
      return;
    }

    const targetId = rowEl.getAttribute("data-layer-row");
    if (!targetId || block.includes(targetId)) {
      dragOverRef.current = null;
      setDragOverInfo(null);
      return;
    }

    const targetRow = revealLayoutRef.current.plan.byId.get(targetId);
    if (!targetRow || isDerivedNode(targetRow.el)) {
      dragOverRef.current = null;
      setDragOverInfo(null);
      return;
    }

    const rect = rowEl.getBoundingClientRect();
    const yRatio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
    const position: LayerDropSlot =
      isContainer(targetRow.el) && !targetRow.el.locked && yRatio >= 0.25 && yRatio <= 0.75
        ? "inside"
        : yRatio < 0.5
          ? "above"
          : "below";

    const next = { id: targetId, position, order: targetRow.order };
    const prev = dragOverRef.current;
    dragOverRef.current = next;
    if (!prev || prev.id !== next.id || prev.position !== next.position) {
      setDragOverInfo({ id: targetId, position });
    }
  };

  const DRAG_THRESHOLD_PX = 4;

  const beginLayerPointerDrag = (e: PointerEvent, el: DesignElement, isDerived: boolean, isRenaming: boolean) => {
    if (e.button !== 0 || isDerived || isRenaming || el.locked) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, a, [data-no-drag]")) return;

    dragCleanupRef.current?.();
    const rowNode = e.currentTarget as HTMLElement;
    const rowBox = rowNode.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const block = layerDragBlock(selectedIds, el.id);
    let active = false;

    const cleanup = () => {
      autoScrollRef.current?.stop();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("keydown", onKeyDown, true);
      dragCleanupRef.current = null;
      dragBlockRef.current = null;
      dragOverRef.current = null;
      pointerPosRef.current = null;
      setDragOverInfo(null);
      setDragStack(null);
    };

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const dy = moveEv.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        active = true;
        clearHoveredLayerId();
        dragBlockRef.current = block;
        setDragStack({
          depth: stackDepthFor(block.length),
          x: rowBox.left + dx,
          y: rowBox.top + dy,
          width: rowBox.width,
          height: rowBox.height
        });
      } else {
        setDragStack((cur) =>
          cur ? { ...cur, x: rowBox.left + dx, y: rowBox.top + dy } : cur
        );
      }
      pointerPosRef.current = { x: moveEv.clientX, y: moveEv.clientY };
      autoScrollRef.current?.update(moveEv.clientX, moveEv.clientY);
      updateDropTargetRef.current(moveEv.clientX, moveEv.clientY);
    };

    const onWheel = (wheelEv: WheelEvent) => {
      if (!active) return;
      applyDragWheelScroll(scrollContainerRef.current, wheelEv);
      const pt = pointerPosRef.current ?? { x: wheelEv.clientX, y: wheelEv.clientY };
      updateDropTargetRef.current(pt.x, pt.y);
    };

    const onUp = () => {
      const drop = active ? dragOverRef.current : null;
      const sourceIds = active ? [...block] : [];
      if (active) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      }
      cleanup();
      if (drop && sourceIds.length > 0 && !sourceIds.includes(drop.id)) {
        onReorder(sourceIds, drop.id, arrayDropPosition(drop.position, drop.order));
      }
    };

    const onCancel = () => {
      cleanup();
    };

    const onKeyDown = (keyEv: KeyboardEvent) => {
      if (keyEv.key === "Escape") {
        keyEv.preventDefault();
        keyEv.stopPropagation();
        cleanup();
      }
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("wheel", onWheel, { passive: false, capture: true });
    window.addEventListener("keydown", onKeyDown, true);
  };

  const renderRun = (rows: PlannedRow[], depth: number, gap: number): ComponentChildren[] => {
    const out: ComponentChildren[] = [];
    let pendingFrom = -1;

    const flush = (to: number) => {
      if (pendingFrom === -1) return;
      const height = collapsedRunHeight(rows, pendingFrom, to, gap);
      if (height <= 0) {
        pendingFrom = -1;
        return;
      }
      out.push(<div key={rows[pendingFrom].el.id} style={{ height: `${height}px` }} aria-hidden="true" />);
      pendingFrom = -1;
    };

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!rowIsVisible(row, win)) {
        if (pendingFrom === -1) pendingFrom = i;
        continue;
      }
      flush(i);
      out.push(renderPlanned(row, depth));
    }
    flush(rows.length);
    return out;
  };

  const renderPlanned = (row: PlannedRow, depth: number): ComponentChildren => {
    const el = row.el;
    const isSelected = selectedIds.has(el.id);
    const isDerived = isDerivedNode(el);
    const derivedCanOverride =
      isDerived && docRef?.current ? Boolean(resolveInstanceSelection(docRef.current, el.id)?.overridable) : false;
    const hasChildren = searchFilter ? rowsOf(el).length > 0 : hasRows(docRef?.current, el);
    const isRenaming = renamingId === el.id;

    const children =
      row.children.length > 0 ? renderRun(row.children, depth + 1, LAYER_ROW_GAP_NESTED) : null;

    const commitRename = () => {
      if (renameSettledRef.current) return;
      renameSettledRef.current = true;
      const trimmed = renameDraft.trim();
      if (trimmed) onCommitRename(el.id, trimmed);
      else onCancelRename();
    };
    const cancelRename = () => {
      renameSettledRef.current = true;
      onCancelRename();
    };

    const externalAsset = externalAssetFor(el);

    return (
      <div key={el.id} data-layer-id={el.id} data-derivative={isDerived ? "true" : undefined}>
        <LayerRow
          el={el}
          depth={depth}
          isSelected={isSelected}
          insideSelectedSubtree={selectedSubtree.has(el.id)}
          isRenaming={isRenaming}
          isDerived={isDerived}
          derivedCanOverride={derivedCanOverride}
          isCollapsed={isRowCollapsed(el)}
          hasChildren={hasChildren}
          isOutOfFlow={isOutOfFlow(row.order, el)}
          showRowActions={!isDerived || derivedCanOverride}
          dropPosition={dragOverInfo?.id === el.id ? dragOverInfo.position : null}
          renameDraft={renameDraft}
          renameInputRef={focusAndSelectOnMount}
          externalAsset={externalAsset}
          isEmbedding={Boolean(externalAsset && embeddingAssetIds.has(externalAsset.assetId))}
          themeModeLabel={
            el.themeMode
              ? docRef?.current?.modes?.find((m) => m.id === el.themeMode)?.name ?? el.themeMode
              : undefined
          }
          numberModeLabel={
            el.numberMode
              ? docRef?.current?.numberModes?.find((m) => m.id === el.numberMode)?.name ??
                el.numberMode
              : undefined
          }
          handlers={{
            onSelect: (e) => {
              if (isRenaming || suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              handleRowSelect(el, e);
            },
            onToggleCollapse: (e) => toggleCollapse(el, e),
            onStartRename: () => onStartRename?.(el.id),
            onRenameDraft: setRenameDraft,
            onCommitRename: commitRename,
            onCancelRename: cancelRename,
            onToggleLock: () => onToggleLock(el.id, el.locked !== true),
            onToggleVisibility: () => onToggleVisibility(el.id, el.visible === false),
            onContextMenu: (e) => {
              if (isRenaming) return;
              onRowContextMenu?.(e, el.id);
            },
            onOpenExternalMenu: (anchor) => {
              const asset = externalAssetFor(el);
              if (asset) setActiveMenu({ assetId: asset.assetId, isVideo: asset.isVideo, anchor });
            },
            onPointerDown: (e) => beginLayerPointerDrag(e, el, isDerived, isRenaming),
            onMouseEnter: () => setHoveredLayerId(el.id),
            onMouseLeave: () => clearHoveredLayerId(el.id)
          }}
        />

        {children && (
          <div
            data-layer-scope={el.id}
            className={`relative space-y-0.5 mt-0.5 rounded-ctl ${
              isSelected && !selectedSubtree.has(el.id) ? "bg-selection-subtree" : ""
            }`}
          >
            <div
              data-layer-guide={el.id}
              className="absolute top-0 bottom-0 w-px bg-raised pointer-events-none z-10"
              style={{ left: `${depth * INDENT_PER_LEVEL + BASE_PADDING + 7}px` }}
            />
            {children}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div
        ref={mergeRefs(revealHost, viewportHost, hoverHost)}
        onScroll={onScroll}
        onMouseLeave={() => clearHoveredLayerId()}
        className="flex-1 overflow-auto p-2"
      >
        {searchFilter && plan.roots.length === 0 ? (
          <div className="px-2 py-6 text-center text-row leading-snug text-ink-muted select-none">
            {t("layers.noSearchResults")}
          </div>
        ) : (
          <div className="min-w-full space-y-1">
            {renderRun(plan.roots, 0, LAYER_ROW_GAP_ROOT)}
          </div>
        )}
      </div>
      {activeMenu && (
        <ExternalImageMenu
          anchor={activeMenu.anchor}
          isEmbedding={embeddingAssetIds.has(activeMenu.assetId)}
          label={activeMenu.isVideo ? t("layers.embedVideoAction") : t("layers.embedAction")}
          onEmbed={async () => {
            const assetId = activeMenu.assetId;
            setActiveMenu(null);
            if (!onEmbedAsset || embeddingAssetIds.has(assetId)) return;
            setEmbeddingAssetIds((prev) => new Set(prev).add(assetId));
            try {
              await onEmbedAsset(assetId);
            } finally {
              setEmbeddingAssetIds((prev) => {
                const next = new Set(prev);
                next.delete(assetId);
                return next;
              });
            }
          }}
          onClose={() => setActiveMenu(null)}
        />
      )}
      {dragStack && (
        <LayerDragGhost
          depth={dragStack.depth}
          x={dragStack.x}
          y={dragStack.y}
          width={dragStack.width}
          height={dragStack.height}
        />
      )}
    </>
  );
}
