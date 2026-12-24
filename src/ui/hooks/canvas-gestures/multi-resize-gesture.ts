import { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../../core/dsl/document-ops";
import { calculateVisibleViewport } from "../../../core/geometry/cull";
import { calculateResizeSnapping, GuideLine, ResizeHandleType } from "../../../core/geometry/snap-guides";
import { snapCandidates } from "../../../core/geometry/snap-candidates";
import { collectDescendantIds, flattenElements } from "../../../core/geometry/tree-ops";
import {
  ANCHOR_FROM_HANDLE,
  ScaleAnchor,
  scaleElementsByFactor,
  selectionWorldBounds,
  settleScaledDocument
} from "../../../core/interactions/scale-ops";
import { createRafCoalescer } from "../../raf";


const CORNERS: ResizeHandleType[] = ["tl", "tr", "br", "bl"];

const NO_IDS: ReadonlySet<string> = new Set();

const CENTER_ANCHOR: ScaleAnchor = { x: 0.5, y: 0.5 };

const EAST: ResizeHandleType[] = ["mr", "tr", "br"];
const WEST: ResizeHandleType[] = ["ml", "tl", "bl"];
const SOUTH: ResizeHandleType[] = ["bm", "bl", "br"];
const NORTH: ResizeHandleType[] = ["tm", "tl", "tr"];

const movesWidth = (handle: ResizeHandleType) => handle !== "tm" && handle !== "bm";
const movesHeight = (handle: ResizeHandleType) => handle !== "ml" && handle !== "mr";

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const boxFromAnchor = (
  anchor: ScaleAnchor,
  start: Box,
  width: number,
  height: number
): Box => ({
  x: round2(
    anchor.x === 0 ? start.x : anchor.x === 1 ? start.x + start.width - width : start.x + (start.width - width) / 2
  ),
  y: round2(
    anchor.y === 0 ? start.y : anchor.y === 1 ? start.y + start.height - height : start.y + (start.height - height) / 2
  ),
  width,
  height
});

export interface MultiResizeGestureContext {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  pan: { x: number; y: number };
  zoom: number;
  startDragGesture: () => void;
  endDragGesture: () => void;
  scaleMode?: boolean;
  setActiveGuides: (guides: GuideLine[]) => void;
  currentContainerRect: () => DOMRect | null;
}

export function createMultiResizeGesture(ctx: MultiResizeGestureContext) {
  const {
    docRef,
    setDoc,
    pan,
    zoom,
    startDragGesture,
    endDragGesture,
    scaleMode,
    setActiveGuides,
    currentContainerRect
  } = ctx;

  const handleMultiResizePointerDown = (
    e: PointerEvent,
    handle: ResizeHandleType,
    selectedIds: Set<string>
  ) => {
    if (e.button !== 0) return;
    if (selectedIds.size < 2) return;
    const start = selectionWorldBounds(getActivePage(docRef.current).children, selectedIds);
    if (!start || start.width <= 0 || start.height <= 0) return;
    e.stopPropagation();
    e.preventDefault();
    startDragGesture();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const aspect = start.width / Math.max(1, start.height);
    const startElements = getActivePage(docRef.current).children;
    const ownIds = new Set<string>(selectedIds);
    for (const el of flattenElements(getActivePage(docRef.current).children)) {
      if (!selectedIds.has(el.id)) continue;
      for (const child of collectDescendantIds(el)) ownIds.add(child);
    }
    let snapCache: { viewportKey: string; list: DesignElement[] } | null = null;

    const coalescer = createRafCoalescer<{ x: number; y: number; shiftKey: boolean; altKey: boolean }>((p) => {
      const dx = (p.x - startClientX) / zoom;
      const dy = (p.y - startClientY) / zoom;

      const fromCenter = p.altKey && !scaleMode;
      const grow = fromCenter ? 2 : 1;
      const anchor = fromCenter ? CENTER_ANCHOR : ANCHOR_FROM_HANDLE[handle];

      let width = start.width;
      let height = start.height;
      if (movesWidth(handle)) {
        width = Math.max(10, Math.round(start.width + grow * (EAST.includes(handle) ? dx : -dx)));
      }
      if (movesHeight(handle)) {
        height = Math.max(10, Math.round(start.height + grow * (SOUTH.includes(handle) ? dy : -dy)));
      }
      const locked = CORNERS.includes(handle) && (p.shiftKey || Boolean(scaleMode));
      if (locked) {
        height = Math.max(10, Math.round(width / aspect));
      }

      if (!locked) {
        const rect = currentContainerRect();
        const vp = rect ? calculateVisibleViewport(pan, zoom, rect.width, rect.height, 0) : null;
        const vpKey = vp ? `${vp.x}|${vp.y}|${vp.width}|${vp.height}` : "";
        const siblings =
          snapCache && snapCache.viewportKey === vpKey
            ? snapCache.list
            : (() => {
                const list = snapCandidates(getActivePage(docRef.current).children, ownIds, NO_IDS, vp);
                snapCache = { viewportKey: vpKey, list };
                return list;
              })();
        const pageCanvas = getActivePage(docRef.current).canvas;
        const snap = calculateResizeSnapping(
          handle,
          boxFromAnchor(anchor, start, width, height),
          zoom,
          pageCanvas?.width,
          pageCanvas?.height,
          siblings
        );
        setActiveGuides(snap.guides);
        if (movesWidth(handle)) width = Math.max(10, snap.width);
        if (movesHeight(handle)) height = Math.max(10, snap.height);
      } else {
        setActiveGuides([]);
      }

      setDoc((prev) => {
        const kx = start.width > 0 ? width / start.width : 1;
        const ky = start.height > 0 ? height / start.height : 1;
        const scaled = scaleElementsByFactor(startElements, selectedIds, kx, ky, anchor);
        return settleScaledDocument(updateActivePageElements(prev, scaled));
      });
    });

    const onPointerMove = (moveEvt: PointerEvent) => {
      coalescer.push({
        x: moveEvt.clientX,
        y: moveEvt.clientY,
        shiftKey: moveEvt.shiftKey,
        altKey: moveEvt.altKey
      });
    };

    const onPointerUp = () => {
      coalescer.flush();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setDoc((prev) => settleScaledDocument(prev));
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  return { handleMultiResizePointerDown };
}
