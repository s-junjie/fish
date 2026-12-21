import { useRef, useState } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import { DesignDocument, FrameElement } from "../../core/dsl/types";
import { updateActivePageElements } from "../../core/dsl/document-ops";
import { SmartSelectionInfo, SmartDotHandle } from "../../core/geometry/smart-selection";
import { mapElements, isContainer, findElementById } from "../../core/geometry/tree-ops";
import { applyAutoLayout } from "../../core/compile";
import { layoutOf, withLayout } from "../../core/dsl/layout-flat";
import { elementAABB } from "../../core/geometry/element-bounds";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { tidySpacing } from "../../core/geometry/smart-spacing";
import { addPaddingDelta, paddingDragDelta, paddingPair, type PaddingSide } from "../../core/geometry/padding-handles";
import { applyAutoLayoutReorder, landingPlan, placeAt } from "./smart-drag-plan";
import { beginSpacingScrub, endSpacingScrub } from "./spacing-scrub";

interface UseSmartSelectionGestureOptions {
  docRef: { current: DesignDocument };
  setDoc: (updater: (prev: DesignDocument) => DesignDocument) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  zoom: number;
  smartSelection?: SmartSelectionInfo | null;
  startDragGesture: () => void;
  endDragGesture: () => void;
}

type SmartDragMode = "none" | "gap" | "dot" | "padding";

export function useSmartSelectionGesture({
  docRef,
  setDoc,
  commitSnapshot,
  selectedIds,
  setSelectedIds,
  zoom,
  smartSelection,
  startDragGesture,
  endDragGesture
}: UseSmartSelectionGestureOptions) {
  const activeSelectedIdsRef = useRef<Set<string>>(selectedIds);
  activeSelectedIdsRef.current = selectedIds;
  const smartSelectionRef = useRef<SmartSelectionInfo | null | undefined>(smartSelection);
  smartSelectionRef.current = smartSelection;

  const [smartDragMode, setSmartDragMode] = useState<SmartDragMode>("none");
  const [swapDropBox, setSwapDropBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  const handleGapDragStart = (e: any, handleId: string) => {
    e.stopPropagation();
    e.preventDefault();
    const info = smartSelectionRef.current;
    if (!info) return;

    const handle = info.handles.find((h) => h.id === handleId);
    if (!handle) return;

    startDragGesture();
    setSmartDragMode("gap");
    const preservedIds = new Set(activeSelectedIdsRef.current);
    const startClientX = e.clientX;
    const startClientY = e.clientY;

    if (info.parentFrame) {
      const frameId = info.parentFrame.id;
      const initialGap = layoutOf(info.parentFrame)?.gap ?? 0;

      const onPointerMove = (evt: PointerEvent) => {
        const deltaScreen = handle.axis === "x" ? (evt.clientX - startClientX) : (evt.clientY - startClientY);
        const deltaWorld = Math.round(deltaScreen / zoom);
        const nextGap = initialGap + deltaWorld;

        setDoc((prev) => {
          const nextDoc = updateActivePageElements(
            prev,
            mapElements(getActivePage(prev).children, (el) => {
              if (el.id === frameId && isContainer(el)) {
                const current = layoutOf(el);
                if (current) {
                  const updated = withLayout(el, { ...current, gap: nextGap });
                  return applyAutoLayout(updated);
                }
              }
              return el;
            })
          );
          return nextDoc;
        });
      };

      const onPointerUp = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        setSmartDragMode("none");
        setSelectedIds(preservedIds);
        endDragGesture();
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      return;
    }

    if (info.axis === "grid" && info.grid) {
      const grid = info.grid;
      const isColGap = handle.axis === "x";
      const initialPositions = new Map<string, { x: number; y: number }>();
      for (const el of info.sortedElements) {
        initialPositions.set(el.id, { x: el.x, y: el.y });
      }

      const onPointerMove = (evt: PointerEvent) => {
        const deltaScreen = isColGap ? (evt.clientX - startClientX) : (evt.clientY - startClientY);
        const deltaWorld = Math.round(deltaScreen / zoom);

        setDoc((prev) => {
          const nextDoc = updateActivePageElements(
            prev,
            mapElements(getActivePage(prev).children, (el) => {
              for (let r = 0; r < grid.rows; r++) {
                for (let c = 0; c < grid.cols; c++) {
                  const cell = grid.matrix[r][c];
                  if (cell && cell.id === el.id) {
                    const orig = initialPositions.get(el.id);
                    if (!orig) return el;
                    const shift = deltaWorld * (isColGap ? c : r);
                    return placeAt(el, isColGap ? orig.x + shift : orig.x, isColGap ? orig.y : orig.y + shift);
                  }
                }
              }
              return el;
            })
          );
          return nextDoc;
        });
      };

      const onPointerUp = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        setSmartDragMode("none");
        setSelectedIds(preservedIds);
        endDragGesture();
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      return;
    }

    const initialPositions = new Map<string, { x: number; y: number }>();
    for (const el of info.sortedElements) {
      initialPositions.set(el.id, { x: el.x, y: el.y });
    }

    const onPointerMove = (evt: PointerEvent) => {
      const deltaScreen = handle.axis === "x" ? (evt.clientX - startClientX) : (evt.clientY - startClientY);
      const deltaWorld = Math.round(deltaScreen / zoom);

      setDoc((prev) => {
        const nextDoc = updateActivePageElements(
          prev,
          mapElements(getActivePage(prev).children, (el) => {
            const idx = info.sortedElements.findIndex((s) => s.id === el.id);
            if (idx > 0) {
              const orig = initialPositions.get(el.id);
              if (orig) {
                const shift = deltaWorld * idx;
                return placeAt(
                  el,
                  handle.axis === "x" ? orig.x + shift : orig.x,
                  handle.axis === "x" ? orig.y : orig.y + shift
                );
              }
            }
            return el;
          })
        );
        return nextDoc;
      });
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setSmartDragMode("none");
      setSelectedIds(preservedIds);
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handlePaddingDragStart = (e: any, frameId: string, side: PaddingSide) => {
    e.stopPropagation();
    e.preventDefault();
    const frame = findElementById(getActivePage(docRef.current).children, frameId);
    if (!frame || frame.type !== "frame" || frame.locked === true) return;
    const frameLayout = layoutOf(frame);
    if (!frameLayout) return;

    startDragGesture();
    setSmartDragMode("padding");
    let symmetric = Boolean(e.altKey);
    beginSpacingScrub({
      elementId: frameId,
      kind: "padding",
      sides: symmetric ? paddingPair(side) : [side]
    });
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initialPadding = frameLayout.padding;

    const onPointerMove = (evt: PointerEvent) => {
      const nextSymmetric = Boolean(evt.altKey);
      if (nextSymmetric !== symmetric) {
        symmetric = nextSymmetric;
        beginSpacingScrub({
          elementId: frameId,
          kind: "padding",
          sides: symmetric ? paddingPair(side) : [side]
        });
      }
      const dx = (evt.clientX - startClientX) / zoom;
      const dy = (evt.clientY - startClientY) / zoom;
      const delta = Math.round(paddingDragDelta(side, dx, dy));
      const nextPadding = addPaddingDelta(initialPadding, side, delta, symmetric);

      setDoc((prev) =>
        updateActivePageElements(
          prev,
          mapElements(getActivePage(prev).children, (el) => {
            if (el.id !== frameId || el.type !== "frame") return el;
            const current = layoutOf(el);
            if (!current) return el;
            let tokenBindings = el.tokenBindings;
            if (tokenBindings && "padding" in tokenBindings) {
              const { padding: _padding, ...rest } = tokenBindings;
              tokenBindings = Object.keys(rest).length > 0 ? rest : undefined;
            }
            const updated = withLayout(
              { ...el, tokenBindings } as FrameElement,
              { ...current, padding: nextPadding }
            );
            return applyAutoLayout(updated);
          })
        )
      );
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      endSpacingScrub();
      setSmartDragMode("none");
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const handleTidySpacing = (axis: "x" | "y") => {
    const info = smartSelectionRef.current;
    if (!info || info.gapsEven || !info.unevenAxes.includes(axis)) return;

    const deltas = tidySpacing(
      info,
      (el) => transformBoundsToAABB(elementAABB(el), worldMatrixOf(docRef.current, el))!,
      axis
    );
    if (!deltas || deltas.size === 0) return;

    commitSnapshot(
      updateActivePageElements(
        docRef.current,
        mapElements(getActivePage(docRef.current).children, (el) => {
          const d = deltas.get(el.id);
          if (!d || (d.dx === 0 && d.dy === 0)) return el;
          return placeAt(el, el.x + d.dx, el.y + d.dy);
        })
      )
    );
  };

  const handleDotDragStart = (e: any, dot: SmartDotHandle) => {
    e.stopPropagation();
    e.preventDefault();
    const info = smartSelectionRef.current;
    if (!info) return;

    const sourceEl = info.sortedElements.find((el) => el.id === dot.elementId);
    if (!sourceEl) return;

    startDragGesture();
    setSmartDragMode("dot");
    const preservedIds = new Set(activeSelectedIdsRef.current);
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origSourceX = sourceEl.x;
    const origSourceY = sourceEl.y;
    const sourceBox = elementAABB(sourceEl);

    const sortedEls = info.sortedElements;
    const elementPositions = new Map<string, { x: number; y: number }>();
    for (const el of sortedEls) {
      elementPositions.set(el.id, { x: el.x, y: el.y });
    }

    const sourceIndex = dot.index;
    const sameAxisDots = [...info.dots].sort((a, b) => a.index - b.index);
    const lineCenters =
      info.axis === "x" ? sameAxisDots.map((d) => d.x) : info.axis === "y" ? sameAxisDots.map((d) => d.y) : [];
    const rowCenters: number[] = [];
    const colCenters: number[] = [];
    if (info.axis === "grid" && info.grid) {
      for (let r = 0; r < info.grid.rows; r++) {
        const rDots = sameAxisDots.filter((d) => d.row === r);
        rowCenters.push(rDots.length ? rDots.reduce((s, d) => s + d.y, 0) / rDots.length : 0);
      }
      for (let c = 0; c < info.grid.cols; c++) {
        const cDots = sameAxisDots.filter((d) => d.col === c);
        colCenters.push(cDots.length ? cDots.reduce((s, d) => s + d.x, 0) / cDots.length : 0);
      }
    }
    const slotFromPointer = (centers: number[], pointer: number): number => {
      let slot = centers.length - 1;
      for (let i = 0; i < centers.length - 1; i++) {
        if (pointer < (centers[i] + centers[i + 1]) / 2) {
          slot = i;
          break;
        }
      }
      return slot;
    };

    let currentTargetId: string | null = null;
    let targetIndex: number | null = null;

    const onPointerMove = (evt: PointerEvent) => {
      const deltaWorldX = Math.round((evt.clientX - startClientX) / zoom);
      const deltaWorldY = Math.round((evt.clientY - startClientY) / zoom);
      const curSourceCenterX = dot.x + deltaWorldX;
      const curSourceCenterY = dot.y + deltaWorldY;

      let targetId: string | null = null;
      if (info.axis === "grid" && info.grid) {
        targetIndex = null;
        const tr = slotFromPointer(rowCenters, curSourceCenterY);
        const tc = slotFromPointer(colCenters, curSourceCenterX);
        const cell = info.dots.find((d) => d.row === tr && d.col === tc);
        if (cell) targetId = cell.elementId;
      } else {
        const pointer = info.axis === "x" ? curSourceCenterX : curSourceCenterY;
        const slot = slotFromPointer(lineCenters, pointer);
        targetIndex = slot !== sourceIndex ? slot : null;
        if (slot !== sourceIndex) {
          const occupant = info.dots.find((d) => d.index === slot);
          if (occupant) targetId = occupant.elementId;
        }
      }
      currentTargetId = targetId && targetId !== dot.elementId ? targetId : null;

      const targetDot = currentTargetId ? info.dots.find((d) => d.elementId === currentTargetId) : undefined;
      const targetEl = targetDot ? sortedEls.find((el) => el.id === targetDot.elementId) : null;
      const origTargetPos = targetEl ? elementPositions.get(targetEl.id) : null;
      const plan = sourceEl
        ? landingPlan(info, sortedEls, elementPositions, sourceEl, targetIndex, origTargetPos ?? undefined)
        : null;
      const landing = plan?.get(dot.elementId) ?? null;
      if (landing) {
        const box = transformBoundsToAABB(
          elementAABB({ ...sourceEl, x: landing.x, y: landing.y }),
          worldMatrixOf(docRef.current, sourceEl)
        )!;
        setSwapDropBox({ x: box.x, y: box.y, width: box.width, height: box.height });
      } else {
        setSwapDropBox(null);
      }

      setDoc((prev) => {
        const nextDoc = updateActivePageElements(
          prev,
          mapElements(getActivePage(prev).children, (el) => {
            if (el.id === dot.elementId) {
              return placeAt(el, origSourceX + deltaWorldX, origSourceY + deltaWorldY);
            }
            const landed = plan?.get(el.id);
            if (landed) return placeAt(el, landed.x, landed.y);
            const orig = elementPositions.get(el.id);
            if (orig) return placeAt(el, orig.x, orig.y);
            return el;
          })
        );
        return nextDoc;
      });
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      setSmartDragMode("none");
      setSwapDropBox(null);

      const revertElements = (prev: DesignDocument) =>
        updateActivePageElements(
          prev,
          mapElements(getActivePage(prev).children, (el) => {
            const orig = elementPositions.get(el.id);
            return orig ? placeAt(el, orig.x, orig.y) : el;
          })
        );

      if (currentTargetId && currentTargetId !== dot.elementId && sourceEl) {
        if (info.parentFrame && targetIndex !== null) {
          const frameId = info.parentFrame.id;
          const idx = targetIndex;
          setDoc((prev) => {
            const nextElements = applyAutoLayoutReorder(getActivePage(prev).children, frameId, sourceEl.id, idx);
            return nextElements ? updateActivePageElements(prev, nextElements) : revertElements(prev);
          });
        } else {
          const targetEl = sortedEls.find((el) => el.id === currentTargetId);
          const origTargetPos = elementPositions.get(currentTargetId);
          if (targetEl && origTargetPos) {
            const settled = landingPlan(
              info,
              sortedEls,
              elementPositions,
              sourceEl,
              targetIndex,
              origTargetPos
            );
            if (settled) {
              setDoc((prev) =>
                updateActivePageElements(
                  prev,
                  mapElements(getActivePage(prev).children, (el) => {
                    const next = settled.get(el.id);
                    return next ? placeAt(el, next.x, next.y) : el;
                  })
                )
              );
            }
          }
        }
      } else {
        setDoc(revertElements);
      }

      setSelectedIds(preservedIds);
      endDragGesture();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  return {
    isSmartDragActive: smartDragMode !== "none",
    isGapDragActive: smartDragMode === "gap",
    isPaddingDragActive: smartDragMode === "padding",
    swapDropBox,
    handleGapDragStart,
    handlePaddingDragStart,
    handleTidySpacing,
    handleDotDragStart
  };
}
