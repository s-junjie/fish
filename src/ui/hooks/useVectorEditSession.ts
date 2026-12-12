import { useCallback, useRef, useState } from "preact/hooks";
import type { DesignDocument, DesignElement, HandleMirroring, PathElement, VectorNetwork, VectorPt } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { newStrokeInkAt } from "../../core/geometry/ink-on";
import { createId } from "../../core/id";
import type { EditorStore } from "../../core/store/editor-store";
import type { ToolType, VectorEditTool } from "../../core/tools";
import { findElementById, mapElements, removeElementFromTree } from "../../core/geometry/tree-ops";
import { hasBooleanAncestor } from "../../core/geometry/boolean-hit";
import { relayoutDocumentTree } from "../../core/compile";
import { convertShapeToPathElement, ensurePathNetwork } from "../../core/geometry/path-convert";
import { worldShapeMatrixOf } from "../../core/interactions/component-swap";
import { transformPoint } from "../../core/geometry/matrix";
import {
  deleteSegments,
  deleteVertices,
  healDeleteVertex,
  joinVertices,
  moveVertices,
  normalizeNetworkOrigin,
  round2,
  setVertexMirror
} from "../../core/geometry/vector-network";

export interface VectorEditSessionDeps {
  store: EditorStore;
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string> | ((prev: Set<string>) => Set<string>)) => void;
  setActiveTool?: (tool: ToolType) => void;
}

function clampSet(prev: Set<number>, maxExclusive: number): Set<number> {
  let changed = false;
  for (const idx of prev) {
    if (idx < 0 || idx >= maxExclusive) {
      changed = true;
      break;
    }
  }
  if (!changed) return prev;
  const next = new Set<number>();
  for (const idx of prev) {
    if (idx >= 0 && idx < maxExclusive) next.add(idx);
  }
  return next;
}

export function useVectorEditSession(deps: VectorEditSessionDeps) {
  const { store, docRef, commitSnapshot, selectedIds, setSelectedIds, setActiveTool } = deps;

  const [editingPathId, setEditingPathId] = useState<string | null>(null);
  const [vectorTool, setVectorTool] = useState<VectorEditTool>("move");
  const [activeVertexId, setActiveVertexId] = useState<number | null>(null);
  const [activeOutTangent, setActiveOutTangent] = useState<VectorPt | null>(null);
  const [selectedVertexIds, setSelectedVertexIds] = useState<Set<number>>(new Set());
  const [selectedSegmentIds, setSelectedSegmentIds] = useState<Set<number>>(new Set());
  const [selectedRegionIdxs, setSelectedRegionIdxs] = useState<Set<number>>(new Set());

  const originalShapeRef = useRef<DesignElement | null>(null);
  const pathModifiedRef = useRef(false);
  const isNewDraftRef = useRef(false);
  const pendingSelectionIdRef = useRef<string | null>(null);

  const resetSession = useCallback(() => {
    originalShapeRef.current = null;
    pathModifiedRef.current = false;
    isNewDraftRef.current = false;
    pendingSelectionIdRef.current = null;
    setEditingPathId(null);
    setActiveVertexId(null);
    setActiveOutTangent(null);
    setSelectedVertexIds(new Set());
    setSelectedSegmentIds(new Set());
    setSelectedRegionIdxs(new Set());
  }, []);

  const clearSubSelection = useCallback(() => {
    setSelectedVertexIds(new Set());
    setSelectedSegmentIds(new Set());
    setSelectedRegionIdxs(new Set());
  }, []);

  const startPathEdit = useCallback(
    (el: DesignElement) => {
      if (el.type === "path") {
        const pathEl = el as PathElement;
        pathModifiedRef.current = false;
        isNewDraftRef.current = false;
        if (pathEl.network) {
          originalShapeRef.current = null;
        } else {
          originalShapeRef.current = pathEl;
          const converted: PathElement = { ...pathEl, network: ensurePathNetwork(pathEl) };
          delete converted.d;
          const cur = getActivePage(docRef.current);
          store.setTransient(
            updateActivePageElements(
              docRef.current,
              mapElements(cur.children, (item) => (item.id === el.id ? converted : item))
            )
          );
        }
        pendingSelectionIdRef.current = el.id;
        setEditingPathId(el.id);
        setVectorTool("move");
        setActiveVertexId(null);
        setActiveOutTangent(null);
        clearSubSelection();
        setSelectedIds(new Set([el.id]));
        return;
      }

      const converted = convertShapeToPathElement(el, { asNetwork: true });
      if (!converted) return;
      originalShapeRef.current = el;
      pathModifiedRef.current = false;
      isNewDraftRef.current = false;
      const cur = getActivePage(docRef.current);
      store.setTransient(
        updateActivePageElements(
          docRef.current,
          mapElements(cur.children, (item) => (item.id === el.id ? converted : item))
        )
      );
      pendingSelectionIdRef.current = converted.id;
      setEditingPathId(converted.id);
      setVectorTool("move");
      setActiveVertexId(null);
      setActiveOutTangent(null);
      clearSubSelection();
      setSelectedIds(new Set([converted.id]));
    },
    [clearSubSelection, docRef, setSelectedIds, store]
  );

  const startPenAt = useCallback(
    (worldPt: VectorPt): PathElement => {
      const ink = newStrokeInkAt(docRef.current, worldPt);
      const newPath: PathElement = {
        id: createId("path"),
        type: "path",
        name: "Vector",
        x: round2(worldPt.x),
        y: round2(worldPt.y),
        width: 1,
        height: 1,
        strokes: [{ color: ink, width: 2 }],
        network: {
          vertices: [{ x: 0, y: 0 }],
          segments: []
        }
      };
      originalShapeRef.current = null;
      pathModifiedRef.current = false;
      isNewDraftRef.current = true;
      pendingSelectionIdRef.current = newPath.id;
      const cur = getActivePage(docRef.current);
      store.setTransient(updateActivePageElements(docRef.current, [...cur.children, newPath]));
      setEditingPathId(newPath.id);
      setVectorTool("pen");
      setActiveVertexId(0);
      setActiveOutTangent(null);
      setSelectedVertexIds(new Set([0]));
      setSelectedSegmentIds(new Set());
      setSelectedRegionIdxs(new Set());
      setSelectedIds(new Set([newPath.id]));
      setActiveTool?.("select");
      return newPath;
    },
    [docRef, setActiveTool, setSelectedIds, store]
  );

  const commitNetworkById = useCallback(
    (targetId: string, nextNet: VectorNetwork, transient = false, extraPatch?: Partial<PathElement>) => {
      pathModifiedRef.current = true;
      const cur = getActivePage(docRef.current);
      const updatedElements = mapElements(cur.children, (el) => {
        if (el.id !== targetId || el.type !== "path") return el;
        const updated: PathElement = { ...el, ...extraPatch, network: nextNet };
        delete updated.d;
        return updated;
      });
      const finalElements =
        !transient && hasBooleanAncestor(updatedElements, targetId)
          ? relayoutDocumentTree(updatedElements)
          : updatedElements;
      const nextDoc = updateActivePageElements(docRef.current, finalElements);
      if (transient) store.setTransient(nextDoc);
      else commitSnapshot(nextDoc);
    },
    [commitSnapshot, docRef, store]
  );

  const commitNetwork = useCallback(
    (nextNet: VectorNetwork, transient = false, extraPatch?: Partial<PathElement>) => {
      if (!editingPathId) return;
      commitNetworkById(editingPathId, nextNet, transient, extraPatch);
    },
    [commitNetworkById, editingPathId]
  );

  const exitPathEdit = useCallback(
    (forceExit = true) => {
      if (!editingPathId) return;
      if (!forceExit && vectorTool === "pen" && activeVertexId !== null) {
        setActiveVertexId(null);
        setActiveOutTangent(null);
        return;
      }

      const cur = getActivePage(docRef.current);
      const currentEl = findElementById(cur.children, editingPathId);

      if (originalShapeRef.current && !pathModifiedRef.current) {
        store.cancelGesture();
        const orig = originalShapeRef.current;
        store.setTransient(
          updateActivePageElements(
            docRef.current,
            mapElements(cur.children, (item) => (item.id === editingPathId ? orig : item))
          )
        );
      } else if (currentEl && currentEl.type === "path" && currentEl.network) {
        const net = currentEl.network;
        if (isNewDraftRef.current && net.vertices.length < 2) {
          store.cancelGesture();
          const removeEmpty = (list: DesignElement[]): DesignElement[] =>
            list.filter((item) => item.id !== editingPathId);
          store.setTransient(updateActivePageElements(docRef.current, removeEmpty(cur.children)));
          setSelectedIds(new Set());
        } else if (net.vertices.length > 0) {
          const { normalized, offsetX, offsetY, width, height } = normalizeNetworkOrigin(net);
          const nextElements = mapElements(cur.children, (item) => {
            if (item.id !== editingPathId || item.type !== "path") return item;
            const nextEl: PathElement = {
              ...item,
              x: round2(item.x + offsetX),
              y: round2(item.y + offsetY),
              width: Math.max(1, width),
              height: Math.max(1, height),
              network: normalized
            };
            delete nextEl.d;
            return nextEl;
          });
          const finalElements = hasBooleanAncestor(nextElements, editingPathId)
            ? relayoutDocumentTree(nextElements)
            : nextElements;
          store.commitAndEndGesture(updateActivePageElements(docRef.current, finalElements));
        }
      }
      resetSession();
    },
    [activeVertexId, docRef, editingPathId, resetSession, setSelectedIds, store, vectorTool]
  );

  const currentNetwork = (): VectorNetwork | null => {
    if (!editingPathId) return null;
    const el = findElementById(getActivePage(docRef.current).children, editingPathId);
    return el && el.type === "path" ? el.network ?? ensurePathNetwork(el) : null;
  };

  const deleteSelection = useCallback(() => {
    const net = currentNetwork();
    if (!net) return;
    if (selectedVertexIds.size > 0) {
      const next = deleteVertices(net, selectedVertexIds);
      if (next.vertices.length === 0 && editingPathId) {
        const cur = getActivePage(docRef.current);
        const [remaining] = removeElementFromTree(cur.children, editingPathId);
        commitSnapshot(updateActivePageElements(docRef.current, remaining));
        setSelectedIds(new Set());
        resetSession();
        return;
      }
      commitNetwork(next);
      setSelectedVertexIds(new Set());
      setSelectedSegmentIds(new Set());
      setActiveVertexId(null);
      setActiveOutTangent(null);
      return;
    }
    if (selectedSegmentIds.size > 0) {
      commitNetwork(deleteSegments(net, selectedSegmentIds, false));
      setSelectedSegmentIds(new Set());
    }
  }, [commitNetwork, commitSnapshot, docRef, editingPathId, resetSession, selectedSegmentIds, selectedVertexIds, setSelectedIds]);

  const healDeleteSelection = useCallback(() => {
    const net = currentNetwork();
    if (!net || selectedVertexIds.size === 0) return;
    const sorted = [...selectedVertexIds].sort((a, b) => b - a);
    let next = net;
    for (const vIdx of sorted) {
      if (vIdx < next.vertices.length) next = healDeleteVertex(next, vIdx);
    }
    commitNetwork(next);
    setSelectedVertexIds(new Set());
    setSelectedSegmentIds(new Set());
    setActiveVertexId(null);
    setActiveOutTangent(null);
  }, [commitNetwork, selectedVertexIds]);

  const joinSelection = useCallback(() => {
    const net = currentNetwork();
    if (!net || selectedVertexIds.size < 2) return;
    const next = joinVertices(net, [...selectedVertexIds]);
    commitNetwork(next);
    setSelectedVertexIds(new Set());
  }, [commitNetwork, selectedVertexIds]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      const net = currentNetwork();
      if (!net || selectedVertexIds.size === 0) return;
      commitNetwork(moveVertices(net, selectedVertexIds, dx, dy));
    },
    [commitNetwork, selectedVertexIds]
  );

  const setMirrorMode = useCallback(
    (vIdx: number, mode: HandleMirroring) => {
      const net = currentNetwork();
      if (!net) return;
      commitNetwork(setVertexMirror(net, vIdx, mode));
    },
    [commitNetwork]
  );

  const handleAnchorMarquee = useCallback(
    (
      box: { minX: number; minY: number; maxX: number; maxY: number },
      modifiers: { shiftKey: boolean; altKey: boolean },
      isClick: boolean
    ) => {
      if (!editingPathId) return;
      const cur = getActivePage(docRef.current);
      const el = findElementById(cur.children, editingPathId);
      if (!el || el.type !== "path") return;

      if (isClick) {
        if (!modifiers.shiftKey && !modifiers.altKey) {
          clearSubSelection();
          setActiveVertexId(null);
          setActiveOutTangent(null);
        }
        return;
      }

      const net = (el as PathElement).network ?? ensurePathNetwork(el as PathElement);
      if (net.vertices.length === 0) return;

      const shapeMatrix = worldShapeMatrixOf(docRef.current, el);
      const enclosed = new Set<number>();
      net.vertices.forEach((pt, idx) => {
        const world = transformPoint(shapeMatrix, pt);
        if (world.x >= box.minX && world.x <= box.maxX && world.y >= box.minY && world.y <= box.maxY) {
          enclosed.add(idx);
        }
      });

      setSelectedVertexIds((prev) => {
        const next = modifiers.altKey
          ? new Set([...prev].filter((i) => !enclosed.has(i)))
          : modifiers.shiftKey
            ? new Set([...prev, ...enclosed])
            : enclosed;
        const segs = new Set<number>();
        net.segments.forEach((s, idx) => {
          if (next.has(s.start) && next.has(s.end)) segs.add(idx);
        });
        setSelectedSegmentIds(segs);
        return next;
      });
    },
    [clearSubSelection, docRef, editingPathId]
  );

  const reconciledFor = useRef<string | null>(null);
  const curEl = editingPathId ? findElementById(getActivePage(docRef.current).children, editingPathId) : null;
  const curNet = curEl && curEl.type === "path" ? curEl.network : undefined;
  const reconcileToken = `${editingPathId ?? ""}|${selectedIds.has(editingPathId ?? "") ? "in" : "out"}|${curNet?.vertices.length ?? -1}|${curNet?.segments.length ?? -1}|${curNet?.regions?.length ?? -1}`;
  if (editingPathId && reconciledFor.current !== reconcileToken) {
    reconciledFor.current = reconcileToken;
    if (pendingSelectionIdRef.current === editingPathId) {
      if (selectedIds.has(editingPathId)) pendingSelectionIdRef.current = null;
    } else if (!selectedIds.has(editingPathId)) {
      exitPathEdit(true);
    } else if (!curEl || curEl.type !== "path") {
      resetSession();
    } else if (curNet) {
      if (activeVertexId !== null && activeVertexId >= curNet.vertices.length) {
        setActiveVertexId(null);
        setActiveOutTangent(null);
      }
      const nextV = clampSet(selectedVertexIds, curNet.vertices.length);
      if (nextV !== selectedVertexIds) setSelectedVertexIds(nextV);
      const nextS = clampSet(selectedSegmentIds, curNet.segments.length);
      if (nextS !== selectedSegmentIds) setSelectedSegmentIds(nextS);
      const nextR = clampSet(selectedRegionIdxs, curNet.regions?.length ?? 0);
      if (nextR !== selectedRegionIdxs) setSelectedRegionIdxs(nextR);
    }
  }

  return {
    editingPathId,
    setEditingPathId,
    vectorTool,
    setVectorTool,
    activeVertexId,
    setActiveVertexId,
    activeOutTangent,
    setActiveOutTangent,
    selectedVertexIds,
    setSelectedVertexIds,
    selectedSegmentIds,
    setSelectedSegmentIds,
    selectedRegionIdxs,
    setSelectedRegionIdxs,
    selectOnlyVertex: (idx: number) => {
      setSelectedSegmentIds(new Set());
      setSelectedRegionIdxs(new Set());
      setSelectedVertexIds(idx >= 0 ? new Set([idx]) : new Set());
    },
    toggleVertex: (idx: number) =>
      setSelectedVertexIds((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
        return next;
      }),
    selectOnlySegment: (idx: number) => {
      setSelectedVertexIds(new Set());
      setSelectedRegionIdxs(new Set());
      setSelectedSegmentIds(idx >= 0 ? new Set([idx]) : new Set());
    },
    toggleSegment: (idx: number) =>
      setSelectedSegmentIds((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
        return next;
      }),
    selectOnlyRegion: (idx: number) => {
      setSelectedVertexIds(new Set());
      setSelectedSegmentIds(new Set());
      setSelectedRegionIdxs(idx >= 0 ? new Set([idx]) : new Set());
    },
    toggleRegion: (idx: number) =>
      setSelectedRegionIdxs((prev) => {
        const next = new Set(prev);
        if (next.has(idx)) next.delete(idx);
        else next.add(idx);
        return next;
      }),
    startPathEdit,
    startPenAt,
    commitNetwork,
    commitNetworkById,
    exitPathEdit,
    deleteSelection,
    healDeleteSelection,
    joinSelection,
    nudgeSelection,
    setMirrorMode,
    handleAnchorMarquee
  };
}

export type VectorEditSession = ReturnType<typeof useVectorEditSession>;
