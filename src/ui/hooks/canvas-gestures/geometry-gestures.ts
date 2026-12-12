import { ContainerElement, DesignDocument, DesignElement, PathElement, RectElement, TextElement } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../../core/dsl/document-ops";
import { relayoutDocumentTree, resizeStackWithPins } from "../../../core/compile";
import { layoutOf } from "../../../core/dsl/layout-flat";
import { calculateVisibleViewport } from "../../../core/geometry/cull";
import { snapCandidates } from "../../../core/geometry/snap-candidates";
import { calculateResizeSnapping, GuideLine } from "../../../core/geometry/snap-guides";
import { guideSnapLines, type GuideLineSet } from "../../../core/layout/layout-guides";
import { getRotateCursor } from "../../../core/geometry/transforms";
import { resolveResizeBox } from "../../../core/geometry/resize-box";
import type { ResizeHandleType } from "../../../core/geometry/snap-guides";
import { elementAABB } from "../../../core/geometry/element-bounds";
import { transformBoundsToAABB } from "../../../core/geometry/bounds";
import { containerSizesAxis, modifierResizesOwnBox, resolveAxis, withAxisMode } from "../../../core/geometry/resolve-axis";
import { isAspectLocked as elementIsAspectLocked } from "../../../core/geometry/aspect-lock";
import { scalableAxes, ANCHOR_FROM_HANDLE, settleScaledDocument } from "../../../core/interactions/scale-ops";
import { scaleElementGeometry, scaleSubtreeByFactor } from "../../../core/geometry/scale-geometry";
import { hasBooleanAncestor } from "../../../core/geometry/boolean-hit";
import { resizeContainerWithConstraints } from "../../../core/geometry/constraints";
import { textSizingIsFrozen } from "../../../core/layout/text-sizing";
import { worldMatrixOf } from "../../../core/interactions/component-swap";
import { elementPivot } from "../../../core/geometry/transforms";
import { transformPoint, invert } from "../../../core/geometry/matrix";
import { isDerivedNode } from "../../../core/interactions/component-inventory";
import { writeNodeEdit } from "../../../core/interactions/instance-overrides";
import { parsePathData, serializePathData, scalePathData } from "../../../core/geometry/path-data";
import { scaleVectorNetwork } from "../../../core/geometry/vector-network";
import {
  collectDescendantIds,
  computeParentOrigin,
  findElementById,
  findParentById,
  isContainer,
  mapElements
} from "../../../core/geometry/tree-ops";
import { createRafCoalescer } from "../../raf";
import { t } from "../../../i18n";

const NO_IDS: ReadonlySet<string> = new Set();

export interface GeometryGestureContext {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  pan: { x: number; y: number };
  zoom: number;
  canvasContainerRef: { current: HTMLDivElement | null };
  startDragGesture: () => void;
  endDragGesture: () => void;
  scaleMode?: boolean;
  snapEnabled?: boolean;
  setHintMessage: (msg: string) => void;
  currentContainerRect: () => DOMRect | null;
  setActiveGuides: (guides: GuideLine[]) => void;
}

function pinInstanceBox(el: DesignElement): DesignElement {
  if (el.type !== "instance") return el;
  const { sizing: _sizing, ...rest } = el;
  return { ...rest, sizing: undefined, sizeOverride: true } as DesignElement;
}

export function createGeometryGestures(ctx: GeometryGestureContext) {
  const {
    docRef,
    setDoc,
    pan,
    zoom,
    canvasContainerRef,
    startDragGesture,
    endDragGesture,
    scaleMode = false,
    snapEnabled = true,
    setHintMessage,
    currentContainerRect,
    setActiveGuides
  } = ctx;

  const handleRadiusPointerDown = (
    e: PointerEvent,
    el: DesignElement
  ) => {
    if (e.button !== 0) return;
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();
    if (el.type !== "rect") return;
    startDragGesture();

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const base = Array.isArray(el.borderRadius)
      ? el.borderRadius
      : ([el.borderRadius ?? 0, el.borderRadius ?? 0, el.borderRadius ?? 0, el.borderRadius ?? 0] as [number, number, number, number]);
    const startRadius = base[0];
    const rotRad = ((el.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(rotRad);
    const sin = Math.sin(rotRad);
    const maxR = Math.min(el.width, el.height) / 2;

    const coalescer = createRafCoalescer<{ x: number; y: number; altKey: boolean }>((p) => {
      const screenDx = (p.x - startClientX) / zoom;
      const screenDy = (p.y - startClientY) / zoom;
      const localDx = screenDx * cos + screenDy * sin;
      const localDy = -screenDx * sin + screenDy * cos;
      const next = Math.max(0, Math.min(maxR, Math.round((startRadius + (localDx + localDy) / 2) * 100) / 100));
      const radius: number | [number, number, number, number] = p.altKey
        ? [next, base[1], base[2], base[3]]
        : next;

      setDoc((prev) => {
        const nextDoc = writeNodeEdit(prev, el.id, (item) =>
          item.type === "rect" ? { ...(item as RectElement), borderRadius: radius } : item
        );
        return nextDoc ?? prev;
      });
    });

    const onPointerMove = (moveEvt: PointerEvent) => {
      coalescer.push({ x: moveEvt.clientX, y: moveEvt.clientY, altKey: moveEvt.altKey });
    };

    const onPointerUp = () => {
      coalescer.flush();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handleStartOffsetPointerDown = (e: PointerEvent, el: DesignElement) => {
    if (e.button !== 0) return;
    if (el.locked) return;
    if (el.type !== "text" || !el.onPath?.pathId) return;
    e.stopPropagation();
    e.preventDefault();
    if (isDerivedNode(el)) {
      setHintMessage(t("component.derivedChildLocked"));
      return;
    }
    const guide = document.getElementById(`guide_path_${el.id}`) as SVGPathElement | null;
    if (!guide) return;
    let total = 0;
    try {
      total = guide.getTotalLength();
    } catch {
      return;
    }
    if (!(total > 0)) return;

    const container = canvasContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const parentOrigin = computeParentOrigin(getActivePage(docRef.current).children, el.id);
    const target = findElementById(getActivePage(docRef.current).children, el.onPath.pathId);

    startDragGesture();

    const SAMPLES = 256;
    const project = (worldX: number, worldY: number): number => {
      const localX = worldX - parentOrigin.x - (target ? target.x : 0);
      const localY = worldY - parentOrigin.y - (target ? target.y : 0);
      let bestLen = 0;
      let bestDist = Infinity;
      for (let i = 0; i <= SAMPLES; i++) {
        const len = (total * i) / SAMPLES;
        let p: DOMPoint;
        try {
          p = guide.getPointAtLength(len);
        } catch {
          return Number(el.onPath?.startOffset ?? 0);
        }
        const d = (p.x - localX) ** 2 + (p.y - localY) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestLen = len;
        }
      }
      return Math.max(0, Math.min(100, (bestLen / total) * 100));
    };

    const coalescer = createRafCoalescer<{ x: number; y: number }>((p) => {
      const worldX = (p.x - rect.left - pan.x) / zoom;
      const worldY = (p.y - rect.top - pan.y) / zoom;
      const next = Math.round(project(worldX, worldY) * 10) / 10;
      setDoc((prev) =>
        updateActivePageElements(
          prev,
          mapElements(getActivePage(prev).children, (item) =>
            item.id === el.id && item.type === "text" && item.onPath
              ? { ...item, onPath: { ...item.onPath, startOffset: next } }
              : item
          )
        )
      );
    });

    const onPointerMove = (moveEvt: PointerEvent) => {
      coalescer.push({ x: moveEvt.clientX, y: moveEvt.clientY });
    };

    const onPointerUp = () => {
      coalescer.flush();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handleResizePointerDown = (e: PointerEvent, handle: ResizeHandleType, el: DesignElement) => {
    if (e.button !== 0) return;
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();
    if (isDerivedNode(el)) {
      setHintMessage(t("component.derivedChildLocked"));
      return;
    }

    const sizingParent = findParentById(getActivePage(docRef.current).children, el.id);
    const frameOnly = (e.metaKey || e.ctrlKey) && modifierResizesOwnBox(el);
    const wEngineOwned = resolveAxis(el, sizingParent, "width") !== "fixed";
    const hEngineOwned = resolveAxis(el, sizingParent, "height") !== "fixed";
    const textPinsWidth =
      !scaleMode &&
      el.type === "text" &&
      (handle === "ml" || handle === "mr") &&
      wEngineOwned &&
      !el.onPath?.pathId &&
      !textSizingIsFrozen(el as TextElement);
    const pinnedW = frameOnly && wEngineOwned;
    const pinnedH = frameOnly && hEngineOwned;
    const scaleAxes = scaleMode ? scalableAxes(el, sizingParent) : null;
    const lockW = scaleAxes ? !scaleAxes.x : !frameOnly && wEngineOwned && !textPinsWidth;
    const lockH = scaleAxes ? !scaleAxes.y : !frameOnly && hEngineOwned;
    if (lockW && lockH) return;

    startDragGesture();

    const startX = el.x;
    const startY = el.y;
    const startW = el.width;
    const startH = el.height;
    const fromSize = { width: startW, height: startH };
    const startElements = getActivePage(docRef.current).children;
    const insideBoolean = hasBooleanAncestor(startElements, el.id);
    const startNetwork = el.type === "path" ? (el as PathElement).network ?? null : null;
    const startPath = el.type === "path" && !startNetwork ? parsePathData((el as PathElement).d ?? "") : null;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const toLocal = invert(worldMatrixOf(docRef.current, el));
    if (!toLocal) return;
    const aspectLocked = elementIsAspectLocked(el);

    const frozenChildren: Map<string, { canvasX: number; canvasY: number }> | null =
      frameOnly && isContainer(el) && !layoutOf(el) && (el.children || []).length > 0
        ? (() => {
          const frameWorld = transformBoundsToAABB(elementAABB(el), worldMatrixOf(docRef.current, el))!;
          return new Map(
            (el.children || []).map((child) => [
              child.id,
              {
                canvasX: child.x + frameWorld.x,
                canvasY: child.y + frameWorld.y
              }
            ])
          );
        })()
        : null;

    const ownIds = new Set([el.id, ...(isContainer(el) ? collectDescendantIds(el) : [])]);
    let snapCache: { viewportKey: string; list: DesignElement[]; lines: GuideLineSet } | null = null;

    const coalescer = createRafCoalescer<{ x: number; y: number; shiftKey: boolean; altKey: boolean }>((p) => {
      const screenDx = (p.x - startClientX) / zoom;
      const screenDy = (p.y - startClientY) / zoom;

      const a = transformPoint(toLocal, { x: 0, y: 0 });
      const b = transformPoint(toLocal, { x: screenDx, y: screenDy });
      const localDx = b.x - a.x;
      const localDy = b.y - a.y;

      const box = resolveResizeBox({
        start: { x: startX, y: startY, width: startW, height: startH },
        localDx,
        localDy,
        handle,
        rotation: el.rotation || 0,
        lockW,
        lockH,
        aspectLocked,
        shiftKey: p.shiftKey,
        fromCenter: p.altKey,
        scaleMode
      });
      const { aspectActive } = box;
      let newX = box.x;
      let newY = box.y;
      let newW = box.width;
      let newH = box.height;

      const snapping = !aspectActive && snapEnabled;
      if (!snapping) setActiveGuides([]);
      if (snapping) {
        const rect = currentContainerRect();
        const vp = rect ? calculateVisibleViewport(pan, zoom, rect.width, rect.height, 0) : null;
        const parentOrigin = computeParentOrigin(getActivePage(docRef.current).children, el.id);
        const vpKey = vp ? `${vp.x}|${vp.y}|${vp.width}|${vp.height}` : "";
        const siblings =
          snapCache && snapCache.viewportKey === vpKey
            ? snapCache.list
            : (() => {
                const children = getActivePage(docRef.current).children;
                const list = snapCandidates(children, ownIds, NO_IDS, vp);
                snapCache = { viewportKey: vpKey, list, lines: guideSnapLines(children, findParentById(children, el.id)?.id) };
                return list;
              })();
        const pageCanvas = getActivePage(docRef.current).canvas;
        const snap = calculateResizeSnapping(
          handle,
          {
            x: newX + parentOrigin.x,
            y: newY + parentOrigin.y,
            width: newW,
            height: newH
          },
          zoom,
          pageCanvas.width,
          pageCanvas.height,
          siblings,
          snapCache?.lines
        );
        setActiveGuides(snap.guides);
        if (!lockW) {
          newX = snap.x - parentOrigin.x;
          newW = snap.width;
        }
        if (!lockH) {
          newY = snap.y - parentOrigin.y;
          newH = snap.height;
        }
      }

      if (scaleMode) {
        setDoc((prev) => {
          const kx = startW > 0 ? newW / startW : 1;
          const ky = startH > 0 ? newH / startH : 1;
          const scaled = mapElements(startElements, (item) =>
            item.id === el.id && scaleAxes
              ? scaleSubtreeByFactor(
                  item,
                  scaleAxes.x ? kx : 1,
                  scaleAxes.y ? ky : 1,
                  ANCHOR_FROM_HANDLE[handle],
                  scaleAxes
                )
              : item
          );
          return settleScaledDocument(updateActivePageElements(prev, scaled));
        });
        return;
      }

      setDoc((prev) => {
        const nextElements = mapElements(getActivePage(prev).children, (item) => {
          if (item.id === el.id) {
            let updated: DesignElement = { ...item, x: newX, y: newY, width: newW, height: newH };
            if (!lockW && newW !== startW && containerSizesAxis(item, sizingParent, "width")) {
              updated = withAxisMode(updated, "width", "fixed");
            }
            if (textPinsWidth && newW !== startW) {
              updated = withAxisMode(updated, "width", "fixed");
            }
            if (!lockH && newH !== startH && containerSizesAxis(item, sizingParent, "height")) {
              updated = withAxisMode(updated, "height", "fixed");
            }
            updated = pinInstanceBox(updated);
            if (item.type === "path" && (startNetwork || startPath)) {
              const sx = newW / Math.max(1, startW);
              const sy = newH / Math.max(1, startH);
              if (startNetwork) {
                updated = { ...updated, network: scaleVectorNetwork(startNetwork, sx, sy) } as PathElement;
              } else if (startPath) {
                const scaled = scalePathData(startPath, sx, sy);
                updated = { ...updated, d: serializePathData(scaled) } as PathElement;
              }
            }
            if (frameOnly && isContainer(item)) {
              if (pinnedW) updated = withAxisMode(updated, "width", "fixed");
              if (pinnedH) updated = withAxisMode(updated, "height", "fixed");
              if (layoutOf(item)) {
                updated = resizeStackWithPins(updated, el as ContainerElement, fromSize, { width: newW, height: newH });
              } else if (frozenChildren && item.children) {
                const parentOrigin = computeParentOrigin(getActivePage(prev).children, el.id);
                const originX = parentOrigin.x + newX;
                const originY = parentOrigin.y + newY;
                updated = {
                  ...updated,
                  children: item.children.map((child) => {
                    const frozen = frozenChildren.get(child.id);
                    if (!frozen) return child;
                    const x = Math.round(frozen.canvasX - originX);
                    const y = Math.round(frozen.canvasY - originY);
                    return x === child.x && y === child.y ? child : { ...child, x, y };
                  })
                } as DesignElement;
              }
            } else if (item.type === "boolean" && !frameOnly) {
              const sx = newW / Math.max(1, fromSize.width);
              const sy = newH / Math.max(1, fromSize.height);
              const scaled = scaleElementGeometry(el, sx, sy);
              updated = { ...scaled, x: newX, y: newY, width: newW, height: newH };
            } else if (isContainer(item) && layoutOf(item)) {
              updated = resizeStackWithPins(updated, el as ContainerElement, fromSize, { width: newW, height: newH });
            } else if (isContainer(item)) {
              const constrained = resizeContainerWithConstraints(
                el as ContainerElement,
                fromSize,
                { width: newW, height: newH }
              );
              if (constrained.children) {
                updated = { ...updated, children: constrained.children } as DesignElement;
              }
            }
            return updated;
          }
          return item;
        });
        return updateActivePageElements(prev, insideBoolean ? nextElements : relayoutDocumentTree(nextElements));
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
      setDoc((prev) => {
        const nextDoc = updateActivePageElements(
          prev,
          relayoutDocumentTree(getActivePage(prev).children)
        );
        return nextDoc;
      });
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handleRotatePointerDown = (
    e: PointerEvent,
    _corner: "tl" | "tr" | "br" | "bl",
    el: DesignElement,
    cornerBaseAngle: number
  ) => {
    if (e.button !== 0) return;
    if (el.locked) return;
    e.stopPropagation();
    e.preventDefault();
    if (isDerivedNode(el)) {
      setHintMessage(t("component.derivedChildLocked"));
      return;
    }
    startDragGesture();

    const container = canvasContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();

    const center = transformPoint(worldMatrixOf(docRef.current, el), elementPivot(el));
    const centerX = center.x;
    const centerY = center.y;
    const startRotation = el.rotation || 0;
    const insideBoolean = hasBooleanAncestor(getActivePage(docRef.current).children, el.id);

    const startWorldX = (e.clientX - rect.left - pan.x) / zoom;
    const startWorldY = (e.clientY - rect.top - pan.y) / zoom;
    const startAngle = Math.atan2(startWorldY - centerY, startWorldX - centerX);

    const initialCursorAngle = startRotation + cornerBaseAngle;
    const origCursor = document.body.style.cursor;
    document.body.style.cursor = getRotateCursor(initialCursorAngle);

    const coalescer = createRafCoalescer<{ x: number; y: number; shiftKey: boolean }>((p) => {
      const curWorldX = (p.x - rect.left - pan.x) / zoom;
      const curWorldY = (p.y - rect.top - pan.y) / zoom;
      const curAngle = Math.atan2(curWorldY - centerY, curWorldX - centerX);
      let deltaDeg = Math.round(((curAngle - startAngle) * 180) / Math.PI);

      if (p.shiftKey) {
        const rawDeg = startRotation + deltaDeg;
        const snapped = Math.round(rawDeg / 15) * 15;
        deltaDeg = snapped - startRotation;
      }

      const nextRotation = (startRotation + deltaDeg + 360) % 360;
      document.body.style.cursor = getRotateCursor(initialCursorAngle + deltaDeg);

      setDoc((prev) => {
        const turned = mapElements(getActivePage(prev).children, (item) =>
          item.id === el.id ? { ...item, rotation: nextRotation } : item
        );
        return updateActivePageElements(prev, insideBoolean ? turned : relayoutDocumentTree(turned));
      });
    });

    const onPointerMove = (moveEvt: PointerEvent) => {
      coalescer.push({ x: moveEvt.clientX, y: moveEvt.clientY, shiftKey: moveEvt.shiftKey });
    };

    const onPointerUp = () => {
      coalescer.flush();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      document.body.style.cursor = origCursor;
      if (insideBoolean) {
        setDoc((prev) => updateActivePageElements(prev, relayoutDocumentTree(getActivePage(prev).children)));
      }
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };
  return { handleResizePointerDown, handleRotatePointerDown, handleRadiusPointerDown, handleStartOffsetPointerDown };
}
