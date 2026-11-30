import { Fragment } from "preact";
import { useState, useRef } from "preact/hooks";
import { mergeRefs, useLiveRef, useRefEffect } from "../hooks/lifecycle";
import { useWindowKeydown } from "../hooks/useWindowKeydown";
import { DesignDocument, PathElement } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findElementById } from "../../core/geometry/tree-ops";
import {
  parsePathData,
  serializePathData,
  moveAnchor,
  removeAnchor,
  getAnchorMirrorMode,
  EditablePath,
  Pt
} from "../../core/geometry/path-data";
import { applyPenTarget, resolvePenTarget, PenTarget } from "../../core/geometry/path-ops";
import { invert, matrixToSvg, transformPoint, transformVector, type Matrix2D } from "../../core/geometry/matrix";
import { NUDGE_STEP, NUDGE_STEP_SHIFT } from "../../core/interactions/alignment";
import type { PenMode } from "../../core/tools";
import { CANVAS_SELECT, CANVAS_COMPONENT, CANVAS_ON_SELECT, CANVAS_CORAL } from "./canvas-colors";

const RAY_STEP = Math.PI / 4;
const round1 = (v: number) => Math.round(v * 10) / 10;

const NUDGE_KEYS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 }
};

function lockToAxis(d: Pt): Pt {
  return Math.abs(d.x) >= Math.abs(d.y) ? { x: d.x, y: 0 } : { x: 0, y: d.y };
}

function lockRayTo45(origin: Pt | undefined, p: Pt): Pt {
  if (!origin) return p;
  const vx = p.x - origin.x;
  const vy = p.y - origin.y;
  if (Math.hypot(vx, vy) < 1e-6) return p;
  const angle = Math.round(Math.atan2(vy, vx) / RAY_STEP) * RAY_STEP;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const reach = vx * ux + vy * uy;
  return { x: round1(origin.x + ux * reach), y: round1(origin.y + uy * reach) };
}

function livePathModel(doc: DesignDocument, id: string): EditablePath | null {
  const el = findElementById(getActivePage(doc).children, id);
  return el && el.type === "path" ? parsePathData(el.d) : null;
}

function toggleLocal(current: Set<number>, idx: number): Set<number> {
  const next = new Set(current);
  if (next.has(idx)) next.delete(idx);
  else next.add(idx);
  return next;
}

function removeAnchors(path: EditablePath, idxs: Set<number>): EditablePath {
  let next = path;
  for (const i of [...idxs].sort((a, b) => b - a)) {
    if (next.anchors.length <= 2) break;
    next = removeAnchor(next, i);
  }
  return next;
}

interface PathEditOverlayProps {
  pathElement: PathElement;
  zoom: number;
  pan: { x: number; y: number };
  shapeMatrix: Matrix2D;
  docRef: { current: DesignDocument };
  selectedAnchorIdxs: Set<number>;
  onSelectOnlyAnchor: (idx: number) => void;
  onToggleAnchor: (idx: number) => void;
  penMode: PenMode;
  containerRef: { current: HTMLDivElement | null };
  onCommitPath: (newD: string) => void;
  onDragStart?: () => void;
  onDragChange?: (newD: string) => void;
  onDragEnd?: () => void;
  onExit: () => void;
}

export function PathEditOverlay({
  pathElement,
  zoom,
  pan,
  shapeMatrix,
  docRef,
  selectedAnchorIdxs,
  onSelectOnlyAnchor,
  onToggleAnchor,
  penMode,
  containerRef,
  onCommitPath,
  onDragStart,
  onDragChange,
  onDragEnd,
  onExit
}: PathEditOverlayProps) {
  const [draft, setDraft] = useState<{ at: string; value: EditablePath } | null>(() => {
    const value = parsePathData(pathElement.d);
    return value ? { at: pathElement.d, value } : null;
  });
  const editable = draft && draft.at === pathElement.d ? draft.value : parsePathData(pathElement.d);
  const setEditable = (value: EditablePath) => setDraft({ at: pathElement.d, value });
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const [penTargetState, setPenTargetState] = useState<{ mode: PenMode; target: PenTarget | null } | null>(null);
  const penTarget = penMode !== "draw" && penTargetState?.mode === penMode ? penTargetState.target : null;
  const penTargetRef = useRef<PenTarget | null>(null);
  penTargetRef.current = penTarget;
  const penModeRef = useRef(penMode);
  penModeRef.current = penMode;
  const reach = 8 / zoom;

  const toCanvas = (e: { clientX: number; clientY: number }, rect: DOMRect): Pt => ({
    x: (e.clientX - rect.left - pan.x) / zoom,
    y: (e.clientY - rect.top - pan.y) / zoom
  });

  const localOf = (canvas: Pt): Pt | null => {
    const inv = invert(shapeMatrix);
    return inv ? transformPoint(inv, canvas) : null;
  };

  const toLocal = (e: { clientX: number; clientY: number }): Pt | null => {
    const container = containerRef.current;
    if (!container) return null;
    return localOf(toCanvas(e, container.getBoundingClientRect()));
  };

  const dragTarget = useRef<{
    type: "anchor" | "control";
    index: number;
    sub?: "ca" | "cb";
    startCanvas: Pt;
    startLocal: Pt;
    containerRect: DOMRect;
    startPt?: Pt;
    startPts?: Map<number, Pt>;
    startPath?: EditablePath;
  } | null>(null);

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as any).keyCode === 229) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;

    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onExit();
      return;
    }

    const model = livePathModel(docRef.current, pathElement.id);
    if (!model) return;

    if (e.key === "Backspace" || e.key === "Delete") {
      if (selectedAnchorIdxs.size === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onCommitPath(serializePathData(removeAnchors(model, selectedAnchorIdxs)));
      onSelectOnlyAnchor(-1);
      return;
    }

    const nudge = NUDGE_KEYS[e.key];
    if (nudge && selectedAnchorIdxs.size > 0) {
      e.preventDefault();
      e.stopPropagation();
      const inverse = invert(shapeMatrix);
      if (!inverse) return;
      const step = e.shiftKey ? NUDGE_STEP_SHIFT : NUDGE_STEP;
      const delta = transformVector(inverse, { x: nudge.x * step, y: nudge.y * step });
      let next = model;
      for (const i of [...selectedAnchorIdxs]) {
        const p = model.anchors[i];
        if (!p) continue;
        next = moveAnchor(next, i, round1(p.x + delta.x), round1(p.y + delta.y));
      }
      onCommitPath(serializePathData(next));
    }
  };
  const keyHost = useWindowKeydown(handleKeyDown);

  const live = useLiveRef({ toLocal, reach, onCommitPath, onSelectOnlyAnchor, onDragEnd });

  const penHost = useRefEffect<SVGGElement>(() => {
    const onMove = (e: MouseEvent) => {
      const mode = penModeRef.current;
      if (mode === "draw") {
        if (penTargetRef.current !== null) setPenTargetState(null);
        return;
      }
      const model = editableRef.current;
      const local = live.current.toLocal(e);
      if (!model || !local) return;
      setPenTargetState({ mode, target: resolvePenTarget(model, local, live.current.reach) });
    };
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = penTargetRef.current;
      const model = editableRef.current;
      const mode = penModeRef.current;
      const { reach: r, onCommitPath: commitPath, onSelectOnlyAnchor: selectOnly } = live.current;
      if (!target || !model || mode === "draw") return;

      if (mode === "add") {
        const isControlOrAnchor = (e.target as Element)?.closest?.("[data-anchor-index], [data-control-index]");
        if (isControlOrAnchor) return;
        if (target.anchorDist <= r) {
          selectOnly(target.anchorIdx);
          return;
        }
      }

      const next = applyPenTarget(target, mode, r);
      if (!next) return;
      e.preventDefault();
      e.stopPropagation();
      commitPath(serializePathData(next));
      setEditable(next);
      setPenTargetState(null);
      if (mode === "remove") selectOnly(-1);
      else if (target.hit) {
        const hitSeg = target.model.segments[target.hit.segIdx];
        selectOnly(hitSeg ? hitSeg.a + 1 : target.hit.segIdx + 1);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mousedown", onDown, true);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onDown, true);
    };
  }, []);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  const dragHost = useRefEffect<SVGGElement>(() => () => {
    const active = dragCleanupRef.current;
    if (!active) return;
    active();
    live.current.onDragEnd?.();
  }, []);

  const startPointerDrag = (onMove: (ev: PointerEvent) => void) => {
    dragCleanupRef.current?.();
    const cleanup = () => {
      document.body.style.cursor = "";
      dragTarget.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    const handleEnd = () => {
      cleanup();
      onDragEnd?.();
    };
    dragCleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  };

  const handlePointerDownAnchor = (e: any, idx: number) => {
    if (e.button !== 0) return;
    if (penModeRef.current === "remove") return;
    e.stopPropagation();
    e.preventDefault();
    if (!editable) return;
    if (e.shiftKey) onToggleAnchor(idx);
    else if (!selectedAnchorIdxs.has(idx)) onSelectOnlyAnchor(idx);

    const moving = e.shiftKey
      ? toggleLocal(selectedAnchorIdxs, idx)
      : (selectedAnchorIdxs.has(idx) ? selectedAnchorIdxs : new Set([idx]));

    const startPts = new Map<number, Pt>();
    for (const i of moving) {
      if (editable.anchors[i]) {
        startPts.set(i, { ...editable.anchors[i] });
      }
    }

    const containerRect = containerRef.current?.getBoundingClientRect();
    if (!containerRect) return;
    const startCanvas = toCanvas(e, containerRect);
    const startLocal = localOf(startCanvas);
    if (!startLocal) return;

    dragTarget.current = {
      type: "anchor",
      index: idx,
      startCanvas,
      startLocal,
      containerRect,
      startPts,
      startPath: editable
    };

    document.body.style.cursor = "default";
    onDragStart?.();

    const handlePointerMove = (moveEv: PointerEvent) => {
      const drag = dragTarget.current;
      if (!drag || !drag.startPts) return;
      const raw = toCanvas(moveEv, drag.containerRect);
      const moved = { x: raw.x - drag.startCanvas.x, y: raw.y - drag.startCanvas.y };
      const canvasDelta = moveEv.shiftKey ? lockToAxis(moved) : moved;
      const now = localOf({ x: drag.startCanvas.x + canvasDelta.x, y: drag.startCanvas.y + canvasDelta.y });
      if (!now) return;
      const dx = now.x - drag.startLocal.x;
      const dy = now.y - drag.startLocal.y;

      let next = drag.startPath ?? editable;
      for (const [i, pt] of drag.startPts) {
        next = moveAnchor(next, i, round1(pt.x + dx), round1(pt.y + dy));
      }
      setEditable(next);
      onDragChange?.(serializePathData(next));
    };

    startPointerDrag(handlePointerMove);
  };

  const handlePointerDownControl = (e: any, segIdx: number, sub: "ca" | "cb") => {
    if (e.button !== 0) return;
    if (penModeRef.current === "remove") return;
    e.stopPropagation();
    e.preventDefault();
    if (!editable) return;
    const seg = editable.segments[segIdx];
    if (seg.kind !== "cubic") return;
    const pt = sub === "ca" ? seg.ca : seg.cb;

    const containerRect = containerRef.current?.getBoundingClientRect();
    if (!containerRect) return;
    const startCanvas = toCanvas(e, containerRect);
    const startLocal = localOf(startCanvas);
    if (!startLocal) return;

    dragTarget.current = {
      type: "control",
      index: segIdx,
      sub,
      startCanvas,
      startLocal,
      containerRect,
      startPt: { ...pt }
    };

    document.body.style.cursor = "default";
    onDragStart?.();

    const handlePointerMove = (moveEv: PointerEvent) => {
      const drag = dragTarget.current;
      if (!drag || !drag.startPt) return;
      const now = localOf(toCanvas(moveEv, drag.containerRect));
      if (!now) return;
      const dx = now.x - drag.startLocal.x;
      const dy = now.y - drag.startLocal.y;
      let newX = round1(drag.startPt.x + dx);
      let newY = round1(drag.startPt.y + dy);

      const anchorIdx = sub === "ca" ? seg.a : seg.b;
      if (moveEv.shiftKey) {
        const locked = lockRayTo45(editable.anchors[anchorIdx], { x: newX, y: newY });
        newX = locked.x;
        newY = locked.y;
      }

      const nextSegments = editable.segments.map((s, i) => {
        if (i === segIdx && s.kind === "cubic") {
          return sub === "ca"
            ? { ...s, ca: { x: newX, y: newY } }
            : { ...s, cb: { x: newX, y: newY } };
        }
        return s;
      });

      const P = editable.anchors[anchorIdx];
      const mode = getAnchorMirrorMode(editable, anchorIdx);

      if (P && (mode === "all" || mode === "angle")) {
        const vx = newX - P.x;
        const vy = newY - P.y;
        const hLen = Math.hypot(vx, vy) || 1;

        if (sub === "ca") {
          const inSegIdx = nextSegments.findIndex((s, idx) => idx !== segIdx && s.b === anchorIdx && s.kind === "cubic");
          if (inSegIdx !== -1) {
            const inSeg = nextSegments[inSegIdx] as any;
            const len = mode === "all" ? hLen : (Math.hypot(inSeg.cb.x - P.x, inSeg.cb.y - P.y) || hLen);
            nextSegments[inSegIdx] = {
              ...inSeg,
              cb: { x: Math.round((P.x - (vx / hLen) * len) * 10) / 10, y: Math.round((P.y - (vy / hLen) * len) * 10) / 10 }
            };
          }
        } else {
          const outSegIdx = nextSegments.findIndex((s, idx) => idx !== segIdx && s.a === anchorIdx && s.kind === "cubic");
          if (outSegIdx !== -1) {
            const outSeg = nextSegments[outSegIdx] as any;
            const len = mode === "all" ? hLen : (Math.hypot(outSeg.ca.x - P.x, outSeg.ca.y - P.y) || hLen);
            nextSegments[outSegIdx] = {
              ...outSeg,
              ca: { x: Math.round((P.x - (vx / hLen) * len) * 10) / 10, y: Math.round((P.y - (vy / hLen) * len) * 10) / 10 }
            };
          }
        }
      }

      const next = { ...editable, segments: nextSegments };
      setEditable(next);
      onDragChange?.(serializePathData(next));
    };

    startPointerDrag(handlePointerMove);
  };

  if (!editable) return null;

  const anchorR = 3.5 / zoom;
  const controlR = 2.5 / zoom;
  const strokeW = 1 / zoom;
  const hitR = 8 / zoom;

  const penActive = penMode !== "draw";
  const doomedIdx = penMode === "remove" && penTarget && penTarget.anchorDist <= reach ? penTarget.anchorIdx : -1;
  const addMark =
    penMode === "add" && penTarget && penTarget.hit && penTarget.anchorDist > reach ? penTarget.hit.point : null;

  return (
    <g
      ref={mergeRefs(penHost, keyHost, dragHost)}
      data-path-edit="true"
      transform={matrixToSvg(shapeMatrix)}
      strokeWidth={strokeW}
      className="select-none"
    >
      {penActive && (
        <path
          d={pathElement.d}
          fill="none"
          stroke={CANVAS_SELECT}
          strokeOpacity={0.45}
          strokeWidth={strokeW * 2}
          pointerEvents="none"
        />
      )}

      {editable.segments.map((seg, sIdx) => {
        if (seg.kind !== "cubic") return null;
        const a = editable.anchors[seg.a];
        const b = editable.anchors[seg.b];
        if (!a || !b) return null;
        return (
          <Fragment key={`cubic_line_${sIdx}`}>
            <line x1={a.x} y1={a.y} x2={seg.ca.x} y2={seg.ca.y} stroke={CANVAS_SELECT} />
            <circle
              data-control-index={sIdx}
              data-control-side="ca"
              cx={seg.ca.x}
              cy={seg.ca.y}
              r={hitR}
              fill="transparent"
              style={{ cursor: "default" }}
              onPointerDown={(e) => handlePointerDownControl(e, sIdx, "ca")}
            />
            <line x1={b.x} y1={b.y} x2={seg.cb.x} y2={seg.cb.y} stroke={CANVAS_SELECT} />
            <circle
              data-control-index={sIdx}
              data-control-side="cb"
              cx={seg.cb.x}
              cy={seg.cb.y}
              r={hitR}
              fill="transparent"
              style={{ cursor: "default" }}
              onPointerDown={(e) => handlePointerDownControl(e, sIdx, "cb")}
            />
          </Fragment>
        );
      })}

      {editable.segments.some((seg) => seg.kind === "cubic") && (
        <g strokeWidth={strokeW * 0.75} pointerEvents="none">
          {editable.segments.map((seg, sIdx) => {
            if (seg.kind !== "cubic") return null;
            const a = editable.anchors[seg.a];
            const b = editable.anchors[seg.b];
            if (!a || !b) return null;
            return (
              <Fragment key={`cubic_dot_${sIdx}`}>
                <circle cx={seg.ca.x} cy={seg.ca.y} r={controlR} fill={CANVAS_SELECT} stroke={CANVAS_ON_SELECT} />
                <circle cx={seg.cb.x} cy={seg.cb.y} r={controlR} fill={CANVAS_SELECT} stroke={CANVAS_ON_SELECT} />
              </Fragment>
            );
          })}
        </g>
      )}

      {addMark && (
        <g pointerEvents="none" stroke={CANVAS_SELECT} strokeWidth={strokeW * 1.5}>
          <line x1={addMark.x - 4 / zoom} y1={addMark.y} x2={addMark.x + 4 / zoom} y2={addMark.y} />
          <line x1={addMark.x} y1={addMark.y - 4 / zoom} x2={addMark.x} y2={addMark.y + 4 / zoom} />
        </g>
      )}

      {editable.anchors.length > 0 && (
        <g strokeWidth={strokeW * 1.2}>
          {editable.anchors.map((p, aIdx) => {
            const isSelected = selectedAnchorIdxs.has(aIdx);
            return (
              <Fragment key={`anchor_${aIdx}`}>
                <circle
                  data-anchor-index={aIdx}
                  cx={p.x}
                  cy={p.y}
                  r={hitR}
                  fill="transparent"
                  style={{ cursor: "default" }}
                  onPointerDown={(e) => handlePointerDownAnchor(e, aIdx)}
                />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={aIdx === doomedIdx ? anchorR * 1.3 : anchorR}
                  fill={aIdx === doomedIdx ? CANVAS_CORAL : isSelected ? CANVAS_SELECT : CANVAS_ON_SELECT}
                  stroke={aIdx === doomedIdx ? CANVAS_ON_SELECT : isSelected ? CANVAS_ON_SELECT : CANVAS_SELECT}
                  pointerEvents="none"
                />
              </Fragment>
            );
          })}
        </g>
      )}
    </g>
  );
}

