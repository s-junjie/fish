import { DesignDocument, DesignElement } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../../core/dsl/document-ops";
import { relayoutDocumentTree } from "../../../core/compile";
import { calculateVisibleViewport } from "../../../core/geometry/cull";
import { snapCandidates } from "../../../core/geometry/snap-candidates";
import { calculatePointSnapping, GuideLine } from "../../../core/geometry/snap-guides";
import { guideSnapLines, type GuideLineSet } from "../../../core/layout/layout-guides";
import { isLineElement } from "../../../core/geometry/element-bounds";
import { setLineEndpoints } from "../../../core/interactions/line-ops";
import { worldMatrixOf } from "../../../core/interactions/component-swap";
import { invert, transformPoint } from "../../../core/geometry/matrix";
import { isDerivedNode } from "../../../core/interactions/component-inventory";
import {
  computeParentWorldMatrix,
  findElementById,
  findParentById,
  mapElements
} from "../../../core/geometry/tree-ops";
import { createRafCoalescer } from "../../raf";
import { setLineEndpointHud } from "../line-endpoint-hud";
import { t } from "../../../i18n";

const NO_IDS: ReadonlySet<string> = new Set();
const RAY_STEP = Math.PI / 4;
const round2 = (v: number): number => Math.round(v * 100) / 100;

export interface LineEndpointGestureContext {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  pan: { x: number; y: number };
  zoom: number;
  canvasContainerRef: { current: HTMLDivElement | null };
  startDragGesture: () => void;
  endDragGesture: () => void;
  snapEnabled?: boolean;
  setHintMessage: (msg: string) => void;
  currentContainerRect: () => DOMRect | null;
  setActiveGuides: (guides: GuideLine[]) => void;
}

function projectTo45Ray(
  origin: { x: number; y: number },
  target: { x: number; y: number }
): { x: number; y: number } {
  const vx = target.x - origin.x;
  const vy = target.y - origin.y;
  if (Math.hypot(vx, vy) < 1e-6) return target;
  const angle = Math.round(Math.atan2(vy, vx) / RAY_STEP) * RAY_STEP;
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  const reach = vx * ux + vy * uy;
  return {
    x: round2(origin.x + ux * reach),
    y: round2(origin.y + uy * reach)
  };
}

export function createLineEndpointGesture(ctx: LineEndpointGestureContext) {
  const {
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    snapEnabled = true,
    setHintMessage,
    currentContainerRect,
    setActiveGuides
  } = ctx;

  return (e: PointerEvent, el: DesignElement, which: "start" | "end") => {
    if (e.button !== 0) return;
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();
    if (isDerivedNode(el)) {
      setHintMessage(t("component.derivedChildLocked"));
      return;
    }
    const container = canvasContainerRef.current;
    if (!container) return;

    const startElements = getActivePage(docRef.current).children;
    const found = findElementById(startElements, el.id);
    const startEl = found && isLineElement(found) ? found : isLineElement(el) ? el : null;
    if (!startEl) return;

    const parentWorldM = computeParentWorldMatrix(startElements, startEl.id);
    const parentInvM = invert(parentWorldM);
    if (!parentInvM) return;

    const startWorldM = worldMatrixOf(docRef.current, startEl);
    const startCanvasP0 = transformPoint(startWorldM, { x: startEl.x, y: startEl.y });
    const startCanvasP1 = transformPoint(startWorldM, {
      x: startEl.x + startEl.dx,
      y: startEl.y + startEl.dy
    });
    const anchorCanvas = which === "start" ? startCanvasP1 : startCanvasP0;
    const midCanvas = {
      x: (startCanvasP0.x + startCanvasP1.x) / 2,
      y: (startCanvasP0.y + startCanvasP1.y) / 2
    };

    const rect = container.getBoundingClientRect();
    const ownIds = new Set([startEl.id]);
    let snapCache: { viewportKey: string; list: DesignElement[]; lines: GuideLineSet } | null = null;
    let lastClient = { x: e.clientX, y: e.clientY };

    const initDx = startCanvasP1.x - startCanvasP0.x;
    const initDy = startCanvasP1.y - startCanvasP0.y;
    const initPt = which === "start" ? startCanvasP0 : startCanvasP1;

    startDragGesture();
    setLineEndpointHud({
      elId: startEl.id,
      which,
      showHud: false,
      x: initPt.x,
      y: initPt.y,
      length: Math.round(Math.hypot(initDx, initDy)),
      angleDeg: Math.round((Math.atan2(initDy, initDx) * 180) / Math.PI)
    });

    const coalescer = createRafCoalescer<{
      x: number;
      y: number;
      shiftKey: boolean;
      altKey: boolean;
    }>((p) => {
      const worldX = (p.x - rect.left - pan.x) / zoom;
      const worldY = (p.y - rect.top - pan.y) / zoom;
      const rayOrigin = p.altKey ? midCanvas : anchorCanvas;

      let targetCanvas: { x: number; y: number };
      if (p.shiftKey) {
        setActiveGuides([]);
        targetCanvas = projectTo45Ray(rayOrigin, { x: worldX, y: worldY });
      } else {
        targetCanvas = { x: Math.round(worldX), y: Math.round(worldY) };
        if (snapEnabled) {
          const cRect = currentContainerRect();
          const vp = cRect ? calculateVisibleViewport(pan, zoom, cRect.width, cRect.height, 0) : null;
          const vpKey = vp ? `${vp.x}|${vp.y}|${vp.width}|${vp.height}` : "";
          const siblings =
            snapCache && snapCache.viewportKey === vpKey
              ? snapCache.list
              : (() => {
                  const list = snapCandidates(startElements, ownIds, NO_IDS, vp);
                  snapCache = {
                    viewportKey: vpKey,
                    list,
                    lines: guideSnapLines(startElements, findParentById(startElements, startEl.id)?.id)
                  };
                  return list;
                })();
          const pageCanvas = getActivePage(docRef.current).canvas;
          const snap = calculatePointSnapping(
            targetCanvas,
            zoom,
            pageCanvas?.width,
            pageCanvas?.height,
            siblings,
            snapCache?.lines
          );
          setActiveGuides(snap.guides);
          targetCanvas = { x: snap.x, y: snap.y };
        } else {
          setActiveGuides([]);
        }
      }

      const oppositeCanvas = p.altKey
        ? { x: 2 * midCanvas.x - targetCanvas.x, y: 2 * midCanvas.y - targetCanvas.y }
        : anchorCanvas;
      const nextCanvasP0 = which === "start" ? targetCanvas : oppositeCanvas;
      const nextCanvasP1 = which === "end" ? targetCanvas : oppositeCanvas;

      const rawP0 = transformPoint(parentInvM, nextCanvasP0);
      const rawP1 = transformPoint(parentInvM, nextCanvasP1);
      const p0 = { x: round2(rawP0.x), y: round2(rawP0.y) };
      const p1 = { x: round2(rawP1.x), y: round2(rawP1.y) };

      const segDx = nextCanvasP1.x - nextCanvasP0.x;
      const segDy = nextCanvasP1.y - nextCanvasP0.y;
      setLineEndpointHud({
        elId: startEl.id,
        which,
        showHud: true,
        x: targetCanvas.x,
        y: targetCanvas.y,
        length: Math.round(Math.hypot(segDx, segDy)),
        angleDeg: Math.round((Math.atan2(segDy, segDx) * 180) / Math.PI)
      });

      setDoc((prev) => {
        const nextElements = mapElements(startElements, (item) =>
          item.id === startEl.id && isLineElement(item) ? setLineEndpoints(startEl, p0, p1) : item
        );
        return updateActivePageElements(prev, relayoutDocumentTree(nextElements));
      });
    });

    const onPointerMove = (moveEvt: PointerEvent) => {
      lastClient = { x: moveEvt.clientX, y: moveEvt.clientY };
      coalescer.push({
        x: moveEvt.clientX,
        y: moveEvt.clientY,
        shiftKey: moveEvt.shiftKey,
        altKey: moveEvt.altKey
      });
    };

    const onModifierKey = (keyEvt: KeyboardEvent) => {
      if (keyEvt.key !== "Shift" && keyEvt.key !== "Alt") return;
      coalescer.push({
        x: lastClient.x,
        y: lastClient.y,
        shiftKey: keyEvt.shiftKey,
        altKey: keyEvt.altKey
      });
    };

    const onPointerUp = () => {
      coalescer.flush();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("keydown", onModifierKey);
      window.removeEventListener("keyup", onModifierKey);
      setActiveGuides([]);
      setLineEndpointHud(null);
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("keydown", onModifierKey);
    window.addEventListener("keyup", onModifierKey);
  };
}
