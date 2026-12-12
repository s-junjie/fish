import { useRef, useState } from "preact/hooks";
import type { DesignDocument, PathElement, VectorNetwork, VectorPt } from "../../../core/dsl/types";
import type { VectorEditTool } from "../../../core/tools";
import { invert, matrixToSvg, transformPoint, transformVector, type Matrix2D } from "../../../core/geometry/matrix";
import { NUDGE_STEP, NUDGE_STEP_SHIFT } from "../../../core/interactions/alignment";
import { ensurePathNetwork } from "../../../core/geometry/path-convert";
import { mergeRefs, useLiveRef, useRefEffect } from "../../hooks/lifecycle";
import { useWindowKeydown } from "../../hooks/useWindowKeydown";
import { VectorOverlayChrome } from "./VectorOverlayChrome";
import {
  applyPenDrag,
  handlePenPointerDown,
  resolvePenHover,
  resolvePenTargetPt,
  type PenClickOutcome
} from "./VectorPenController";
import {
  dragSegmentVerticesWithSnap,
  dragSelectedVerticesWithSnap,
  dragTangentHandle
} from "./VectorMoveController";
import {
  applySegmentBend,
  clickVertexBend,
  hitTestSegmentT,
  resolveBendHover
} from "./VectorBendController";
import {
  applyBucketFillToPath,
  resolveBucketHover,
  type BucketHoverTarget
} from "./VectorBucketController";
import { vectorBendModSignal, vectorModeCursor, type PenCursorVariant } from "./vector-cursors";
import type { SnapGuide } from "./vector-snap";

const NUDGE_KEYS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }
};

export interface VectorEditOverlayProps {
  pathElement: PathElement | null;
  zoom: number;
  pan: { x: number; y: number };
  shapeMatrix: Matrix2D;
  docRef: { current: DesignDocument };
  containerRef: { current: HTMLDivElement | null };
  vectorTool: VectorEditTool;
  isPanMode?: boolean;
  activeVertexId: number | null;
  activeOutTangent: VectorPt | null;
  selectedVertexIds: Set<number>;
  selectedSegmentIds: Set<number>;
  selectedRegionIdxs?: Set<number>;
  onSelectOnlyVertex: (idx: number) => void;
  onToggleVertex: (idx: number) => void;
  onSelectOnlySegment: (idx: number) => void;
  onToggleSegment: (idx: number) => void;
  onSelectOnlyRegion?: (idx: number) => void;
  onToggleRegion?: (idx: number) => void;
  onSetActiveVertex: (vIdx: number | null, outTan?: VectorPt | null) => void;
  onStartPenAt?: (worldPt: VectorPt) => PathElement;
  onCommitNetwork: (net: VectorNetwork, transient?: boolean, extraPatch?: Partial<PathElement>) => void;
  onCommitNetworkById?: (id: string, net: VectorNetwork, transient?: boolean, extraPatch?: Partial<PathElement>) => void;
  onDeleteSelection: () => void;
  onHealDeleteSelection: () => void;
  onJoinSelection: () => void;
  onNudgeSelection: (dx: number, dy: number) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onExit: (forceExit?: boolean) => void;
}

export function VectorEditOverlay({
  pathElement,
  zoom,
  pan,
  shapeMatrix,
  containerRef,
  vectorTool,
  isPanMode = false,
  activeVertexId,
  activeOutTangent,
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
  onDragStart,
  onDragEnd,
  onExit
}: VectorEditOverlayProps) {
  const network = pathElement ? (pathElement.network ?? ensurePathNetwork(pathElement)) : null;
  const reach = 8 / zoom;
  const snapReach = 5 / zoom;

  const [hoveredVertexId, setHoveredVertexId] = useState<number | null>(null);
  const [hoveredSegHit, setHoveredSegHit] = useState<{ segIdx: number; point: VectorPt } | null>(null);
  const [snapVertexId, setSnapVertexId] = useState<number | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [bucketHover, setBucketHover] = useState<BucketHoverTarget | null>(null);
  const [rubberBandTarget, setRubberBandTarget] = useState<VectorPt | null>(null);
  const [altPressed, setAltPressed] = useState(false);
  const [bendKeyPressed, setBendKeyPressed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const effectiveTool: VectorEditTool =
    (vectorTool === "move" || vectorTool === "pen") && bendKeyPressed ? "bend" : vectorTool;

  const spaceHeldRef = useRef(false);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const regionClickCleanupRef = useRef<(() => void) | null>(null);

  const toCanvas = (clientX: number, clientY: number): VectorPt | null => {
    const container = containerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    return {
      x: (clientX - rect.left - pan.x) / zoom,
      y: (clientY - rect.top - pan.y) / zoom
    };
  };

  const toLocal = (clientX: number, clientY: number): VectorPt | null => {
    const canvas = toCanvas(clientX, clientY);
    if (!canvas) return null;
    const inv = invert(shapeMatrix);
    return inv ? transformPoint(inv, canvas) : null;
  };

  const live = useLiveRef({
    pathElement,
    network,
    vectorTool,
    effectiveTool,
    isPanMode,
    activeVertexId,
    activeOutTangent,
    selectedVertexIds,
    shapeMatrix,
    reach,
    snapReach,
    toCanvas,
    toLocal,
    onSelectOnlyVertex,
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
    onDragStart,
    onDragEnd,
    onExit
  });

  const dragHost = useRefEffect<SVGGElement>(() => () => {
    regionClickCleanupRef.current?.();
    const active = dragCleanupRef.current;
    if (!active) return;
    active();
    live.current.onDragEnd?.();
  }, []);

  const startPointerDrag = (
    onMove: (ev: PointerEvent) => void,
    onComplete?: () => void,
    withGesture = true
  ) => {
    dragCleanupRef.current?.();
    setIsDragging(true);
    const cleanup = () => {
      document.body.style.cursor = "";
      setIsDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    const handleEnd = () => {
      cleanup();
      onComplete?.();
      if (withGesture) live.current.onDragEnd?.();
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as any).keyCode === 229) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;

    if (e.code === "Space") spaceHeldRef.current = true;
    setAltPressed(e.altKey);
    const hasBend = e.metaKey || e.ctrlKey;
    setBendKeyPressed(hasBend);
    vectorBendModSignal.value = hasBend;
    if (!live.current.pathElement) return;

    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) live.current.onHealDeleteSelection();
      else live.current.onDeleteSelection();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
      e.preventDefault();
      e.stopPropagation();
      live.current.onJoinSelection();
      return;
    }

    const nudge = NUDGE_KEYS[e.key];
    if (nudge && live.current.selectedVertexIds.size > 0) {
      e.preventDefault();
      e.stopPropagation();
      const inv = invert(live.current.shapeMatrix);
      if (!inv) return;
      const step = e.shiftKey ? NUDGE_STEP_SHIFT : NUDGE_STEP;
      const d = transformVector(inv, { x: nudge.x * step, y: nudge.y * step });
      live.current.onNudgeSelection(Math.round(d.x * 100) / 100, Math.round(d.y * 100) / 100);
    }
  };
  const keyHost = useWindowKeydown(handleKeyDown);

  const hoverHost = useRefEffect<SVGGElement>(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") spaceHeldRef.current = false;
      setAltPressed(e.altKey);
      const hasBend = e.metaKey || e.ctrlKey;
      setBendKeyPressed(hasBend);
      vectorBendModSignal.value = hasBend;
    };
    const onBlur = () => {
      spaceHeldRef.current = false;
      setAltPressed(false);
      setBendKeyPressed(false);
      vectorBendModSignal.value = false;
      setSnapGuides([]);
      setBucketHover(null);
    };
    const onMove = (e: PointerEvent) => {
      const hasBendMod = e.metaKey || e.ctrlKey;
      setAltPressed(e.altKey);
      setBendKeyPressed(hasBendMod);
      vectorBendModSignal.value = hasBendMod;
      const { vectorTool: baseTool, network: net, reach: r, snapReach: sr, toLocal: localOf, activeVertexId: curActiveId } =
        live.current;
      const tool: VectorEditTool = (baseTool === "move" || baseTool === "pen") && hasBendMod ? "bend" : baseTool;
      if (!net || dragCleanupRef.current) {
        if (!net) {
          setSnapGuides([]);
          setBucketHover(null);
        }
        setSnapVertexId(null);
        setHoveredSegHit(null);
        return;
      }
      const local = localOf(e.clientX, e.clientY);
      if (!local) return;
      if (tool === "bucket") {
        setSnapVertexId(null);
        setHoveredVertexId(null);
        setHoveredSegHit(null);
        setSnapGuides([]);
        setRubberBandTarget(null);
        setBucketHover(resolveBucketHover(net, local));
        return;
      }
      setBucketHover(null);
      if (tool === "pen") {
        const hover = resolvePenHover(net, local, r);
        setSnapVertexId(hover.snapVertexId);
        setHoveredVertexId(hover.snapVertexId);
        setHoveredSegHit(hover.segHit ? { segIdx: hover.segHit.segIdx, point: hover.segHit.point } : null);
        if (hover.snapVertexId === null && !hover.segHit) {
          const snapped = resolvePenTargetPt(net, local, curActiveId, e.shiftKey, sr);
          setRubberBandTarget(snapped.point);
          setSnapGuides(snapped.guides);
        } else {
          setRubberBandTarget(local);
          setSnapGuides([]);
        }
        return;
      }
      if (tool === "bend") {
        const hover = resolveBendHover(net, local, r);
        setHoveredVertexId(hover.vertexIdx);
        setSnapVertexId(null);
        setSnapGuides([]);
        setRubberBandTarget(null);
        setHoveredSegHit(hover.segHit ? { segIdx: hover.segHit.segIdx, point: hover.segHit.point } : null);
        return;
      }
      setSnapVertexId(null);
      setHoveredVertexId(null);
      setHoveredSegHit(null);
      setSnapGuides([]);
    };
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", onBlur);
      vectorBendModSignal.value = false;
    };
  }, []);

  const beginPenDrag = (
    targetId: string,
    baseNet: VectorNetwork,
    drag: NonNullable<PenClickOutcome["dragTarget"]>,
    localMatrix: Matrix2D
  ) => {
    let latestNet = baseNet;
    let latestOutTan: VectorPt | null = null;
    let prevSpacePt: VectorPt | null = null;
    let dragged = false;
    const inv = invert(localMatrix);
    if (!inv) return;

    const toDragLocal = (ev: PointerEvent): VectorPt | null => {
      const c = live.current.toCanvas(ev.clientX, ev.clientY);
      return c ? transformPoint(inv, c) : null;
    };

    live.current.onDragStart?.();
    startPointerDrag(
      (ev) => {
        const pt = toDragLocal(ev);
        if (!pt) return;
        let spaceDelta: VectorPt | undefined;
        if (spaceHeldRef.current) {
          if (prevSpacePt) spaceDelta = { x: pt.x - prevSpacePt.x, y: pt.y - prevSpacePt.y };
          prevSpacePt = pt;
        } else {
          prevSpacePt = null;
        }
        dragged = true;
        const next = applyPenDrag(latestNet, drag, pt, {
          altKey: ev.altKey,
          shiftKey: ev.shiftKey,
          spaceDelta
        });
        if (spaceDelta) {
          drag.anchorPt = next.network.vertices[drag.vertexIdx] ?? drag.anchorPt;
        }
        latestNet = next.network;
        latestOutTan = next.outTangent;
        live.current.onCommitNetworkById?.(targetId, latestNet, true);
        live.current.onSetActiveVertex(drag.kind === "close-handle" ? null : drag.vertexIdx, latestOutTan);
      },
      () => {
        if (dragged) {
          live.current.onCommitNetworkById?.(targetId, latestNet, false);
        }
      }
    );
  };

  const resolvePointerTool = (e: { metaKey?: boolean; ctrlKey?: boolean }): VectorEditTool => {
    const mod = Boolean(e.metaKey || e.ctrlKey);
    return (vectorTool === "move" || vectorTool === "pen") && mod ? "bend" : vectorTool;
  };

  const handlePenCanvasPointerDown = (e: any) => {
    if (e.button !== 0 || isPanMode) return;
    if (pathElement && resolvePointerTool(e) !== "pen") return;
    e.stopPropagation();
    e.preventDefault();

    if (!pathElement) {
      const world = toCanvas(e.clientX, e.clientY);
      if (!world || !onStartPenAt) return;
      const created = onStartPenAt(world);
      const initNet = created.network!;
      const mat: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: created.x, f: created.y };
      beginPenDrag(
        created.id,
        initNet,
        { kind: "new-vertex", vertexIdx: 0, anchorPt: { x: 0, y: 0 } },
        mat
      );
      return;
    }

    if (!network) return;
    const local = toLocal(e.clientX, e.clientY);
    if (!local) return;
    setSnapGuides([]);
    const outcome = handlePenPointerDown(network, local, reach, activeVertexId, activeOutTangent, {
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      snapThreshold: snapReach
    });
    if (outcome.network !== network) {
      onCommitNetwork(outcome.network, false);
    }
    onSetActiveVertex(outcome.nextActiveVertexId, outcome.nextActiveOutTangent);
    if (outcome.selectedVertexIds.size > 0) {
      const first = [...outcome.selectedVertexIds][0];
      onSelectOnlyVertex(first);
    } else {
      onSelectOnlyVertex(-1);
    }
    if (outcome.dragTarget) {
      beginPenDrag(pathElement.id, outcome.network, outcome.dragTarget, shapeMatrix);
    }
  };

  const handleBucketCanvasPointerDown = (e: any) => {
    if (e.button !== 0 || isPanMode || !network || !pathElement) return;
    if (resolvePointerTool(e) !== "bucket") return;
    const local = toLocal(e.clientX, e.clientY);
    if (!local) return;
    e.stopPropagation();
    e.preventDefault();
    const applied = applyBucketFillToPath(pathElement, network, local);
    if (applied) {
      onCommitNetwork(applied.network, false, applied.patch);
      setBucketHover(resolveBucketHover(applied.network, local));
    }
  };

  const handleRegionPointerDown = (e: any, rIdx: number) => {
    if (e.button !== 0 || isPanMode || !network) return;
    if (resolvePointerTool(e) !== "move") return;
    regionClickCleanupRef.current?.();
    const sx = e.clientX;
    const sy = e.clientY;
    const shiftKey = Boolean(e.shiftKey);
    const cleanup = () => {
      window.removeEventListener("mouseup", onUp);
      if (regionClickCleanupRef.current === cleanup) regionClickCleanupRef.current = null;
    };
    const onUp = (ev: MouseEvent) => {
      cleanup();
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) {
        if (shiftKey) live.current.onToggleRegion?.(rIdx);
        else live.current.onSelectOnlyRegion?.(rIdx);
      }
    };
    regionClickCleanupRef.current = cleanup;
    window.addEventListener("mouseup", onUp);
  };

  const handleVertexPointerDown = (e: any, vIdx: number) => {
    if (e.button !== 0 || isPanMode) return;
    const eff = resolvePointerTool(e);
    if (eff === "bucket") {
      handleBucketCanvasPointerDown(e);
      return;
    }
    if (eff === "pen") {
      handlePenCanvasPointerDown(e);
      return;
    }
    if (eff === "bend" && network) {
      e.stopPropagation();
      e.preventDefault();
      const startNet = network;
      const sx = e.clientX;
      const sy = e.clientY;
      let moved = false;
      startPointerDrag(
        (ev) => {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) >= 4) moved = true;
        },
        () => {
          if (!moved) {
            const next = clickVertexBend(startNet, vIdx);
            live.current.onCommitNetwork(next, false);
            live.current.onSelectOnlyVertex(vIdx);
          }
        },
        false
      );
      return;
    }
    if (eff !== "move" || !network) return;
    e.stopPropagation();
    e.preventDefault();

    if (e.shiftKey) onToggleVertex(vIdx);
    else if (!selectedVertexIds.has(vIdx)) onSelectOnlyVertex(vIdx);

    const moving = e.shiftKey
      ? (() => {
          const next = new Set(selectedVertexIds);
          if (next.has(vIdx)) next.delete(vIdx);
          else next.add(vIdx);
          return next;
        })()
      : selectedVertexIds.has(vIdx)
        ? selectedVertexIds
        : new Set([vIdx]);

    const startLocal = toLocal(e.clientX, e.clientY);
    if (!startLocal) return;
    const startNet = network;
    let latestNet = startNet;
    let moved = false;

    document.body.style.cursor = live.current.isPanMode ? "" : vectorModeCursor("move");
    onDragStart?.();
    startPointerDrag(
      (ev) => {
        const cur = live.current.toLocal(ev.clientX, ev.clientY);
        if (!cur) return;
        moved = true;
        const res = dragSelectedVerticesWithSnap(
          startNet,
          moving,
          { x: cur.x - startLocal.x, y: cur.y - startLocal.y },
          ev.shiftKey,
          live.current.snapReach
        );
        latestNet = res.network;
        setSnapGuides(res.guides);
        live.current.onCommitNetwork(latestNet, true);
      },
      () => {
        setSnapGuides([]);
        if (moved) live.current.onCommitNetwork(latestNet, false);
      }
    );
  };

  const handleSegmentPointerDown = (e: any, segIdx: number) => {
    if (e.button !== 0 || isPanMode) return;
    const eff = resolvePointerTool(e);
    if (eff === "bucket") {
      handleBucketCanvasPointerDown(e);
      return;
    }
    if (eff === "pen") {
      handlePenCanvasPointerDown(e);
      return;
    }
    if (eff === "bend" && network) {
      e.stopPropagation();
      e.preventDefault();
      const startLocal = toLocal(e.clientX, e.clientY);
      if (!startLocal) return;
      onSelectOnlySegment(segIdx);
      const hitT = hitTestSegmentT(network, segIdx, startLocal);
      const startNet = network;
      let latestNet = startNet;
      let moved = false;
      document.body.style.cursor = live.current.isPanMode ? "" : vectorModeCursor("bend");
      onDragStart?.();
      startPointerDrag(
        (ev) => {
          const cur = live.current.toLocal(ev.clientX, ev.clientY);
          if (!cur) return;
          moved = true;
          latestNet = applySegmentBend(startNet, segIdx, hitT, cur);
          live.current.onCommitNetwork(latestNet, true);
        },
        () => {
          if (moved) live.current.onCommitNetwork(latestNet, false);
        }
      );
      return;
    }
    if (eff !== "move" || !network) return;
    e.stopPropagation();
    e.preventDefault();

    if (e.shiftKey) onToggleSegment(segIdx);
    else if (!selectedSegmentIds.has(segIdx)) onSelectOnlySegment(segIdx);

    const startLocal = toLocal(e.clientX, e.clientY);
    if (!startLocal) return;
    const startNet = network;
    let latestNet = startNet;
    let moved = false;

    document.body.style.cursor = live.current.isPanMode ? "" : vectorModeCursor("move");
    onDragStart?.();
    startPointerDrag(
      (ev) => {
        const cur = live.current.toLocal(ev.clientX, ev.clientY);
        if (!cur) return;
        moved = true;
        const res = dragSegmentVerticesWithSnap(
          startNet,
          segIdx,
          { x: cur.x - startLocal.x, y: cur.y - startLocal.y },
          ev.shiftKey,
          live.current.snapReach
        );
        latestNet = res.network;
        setSnapGuides(res.guides);
        live.current.onCommitNetwork(latestNet, true);
      },
      () => {
        setSnapGuides([]);
        if (moved) live.current.onCommitNetwork(latestNet, false);
      }
    );
  };

  const handleHandlePointerDown = (e: any, segIdx: number, end: "start" | "end") => {
    if (e.button !== 0 || isPanMode || vectorTool !== "move" || !network) return;
    e.stopPropagation();
    e.preventDefault();

    const startNet = network;
    let latestNet = startNet;
    let moved = false;
    document.body.style.cursor = live.current.isPanMode ? "" : vectorModeCursor("move");
    onDragStart?.();
    startPointerDrag(
      (ev) => {
        const cur = live.current.toLocal(ev.clientX, ev.clientY);
        if (!cur) return;
        moved = true;
        latestNet = dragTangentHandle(startNet, segIdx, end, cur, {
          altKey: ev.altKey,
          shiftKey: ev.shiftKey
        });
        live.current.onCommitNetwork(latestNet, true);
      },
      () => {
        if (moved) live.current.onCommitNetwork(latestNet, false);
      }
    );
  };

  const penVariant: PenCursorVariant =
    effectiveTool === "pen"
      ? altPressed && (hoveredVertexId !== null || hoveredSegHit !== null)
        ? "remove"
        : snapVertexId !== null
          ? "close"
          : hoveredSegHit !== null
            ? "add"
            : "default"
      : "default";
  const modeCursor = isPanMode ? undefined : vectorModeCursor(effectiveTool, penVariant);

  if (!pathElement || !network) {
    return (
      <g
        ref={mergeRefs(dragHost, keyHost, hoverHost)}
        style={!isPanMode ? { cursor: vectorModeCursor("pen") } : undefined}
        onPointerDown={handlePenCanvasPointerDown}
      >
        <rect x={-50000} y={-50000} width={100000} height={100000} fill="transparent" />
      </g>
    );
  }

  return (
    <g
      ref={mergeRefs(dragHost, keyHost, hoverHost)}
      className="select-none"
      style={modeCursor ? { cursor: modeCursor } : undefined}
    >
      {effectiveTool === "pen" && !isPanMode && (
        <rect
          x={-50000}
          y={-50000}
          width={100000}
          height={100000}
          fill="transparent"
          onPointerDown={handlePenCanvasPointerDown}
        />
      )}
      {effectiveTool === "bucket" && !isPanMode && (
        <rect
          x={-50000}
          y={-50000}
          width={100000}
          height={100000}
          fill="transparent"
          onPointerDown={handleBucketCanvasPointerDown}
        />
      )}
      <g data-path-edit="true" data-effective-tool={effectiveTool} transform={matrixToSvg(shapeMatrix)}>
        <VectorOverlayChrome
          network={network}
          zoom={zoom}
          vectorTool={effectiveTool}
          activeVertexId={activeVertexId}
          activeOutTangent={activeOutTangent}
          selectedVertexIds={selectedVertexIds}
          selectedSegmentIds={selectedSegmentIds}
          selectedRegionIdxs={selectedRegionIdxs}
          hoveredVertexId={hoveredVertexId}
          hoveredSegHit={hoveredSegHit}
          snapVertexId={snapVertexId}
          snapGuides={snapGuides}
          bucketHover={bucketHover}
          rubberBandTarget={rubberBandTarget}
          altPressed={altPressed}
          isDragging={isDragging}
          onVertexPointerDown={handleVertexPointerDown}
          onSegmentPointerDown={handleSegmentPointerDown}
          onRegionPointerDown={handleRegionPointerDown}
          onHandlePointerDown={handleHandlePointerDown}
        />
      </g>
    </g>
  );
}
