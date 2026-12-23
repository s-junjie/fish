import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import type { ComponentElement, DesignDocument, DesignElement, InstanceElement, SlideEasing } from "../../core/dsl/types";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { easeAt } from "../../core/presentation/slide";
import {
  applyRuntimeElementStates,
  applyRuntimeNodeState,
  collectRuntimeStateMap,
  elementHasStateOverrides,
  interpolateElementState,
  resolveElementStateTransition,
  resolveInspectorElement,
  resolveRuntimeElementState,
  type ElementEditState
} from "../../core/prototype/element-states";
import { collectSceneStatesAtPoint, type PresentStageHitTarget } from "./present-hit";

interface ElementStateAnim {
  fromEl: DesignElement;
  toEl: DesignElement;
  targetMode: ElementEditState;
  startedAt: number;
  durationMs: number;
  easing: SlideEasing;
}

function findStateOwnerElement(el: Element, boundary: HTMLElement): Element | null {
  let directNonRoot: Element | null = null;
  let checkedDirect = false;
  let cur = el.parentElement;
  while (cur && cur !== boundary) {
    if (cur.hasAttribute("data-element-id")) {
      if (cur.hasAttribute("data-element-states")) {
        return cur;
      }
      if (!checkedDirect) {
        checkedDirect = true;
        if (cur.hasAttribute("data-interactions")) {
          return cur;
        }
        const ancestorEl = cur.parentElement?.closest("[data-element-id]");
        if (ancestorEl && boundary.contains(ancestorEl)) {
          directNonRoot = cur;
        }
      }
    }
    cur = cur.parentElement;
  }
  return directNonRoot;
}

function collectStatesAlongPath(
  target: EventTarget | null,
  boundary: HTMLElement | null
): { hover: Set<string>; press: Set<string> } {
  const hover = new Set<string>();
  const press = new Set<string>();
  const pathElements = new Set<Element>();
  let cur = target instanceof Element ? target : null;
  while (cur && cur !== boundary) {
    if (cur.hasAttribute("data-element-id")) {
      pathElements.add(cur);
    }
    const states = cur.getAttribute("data-element-states");
    const id = cur.getAttribute("data-element-id");
    if (states && id) {
      if (states.includes("hover")) hover.add(id);
      if (states.includes("pressed")) press.add(id);
    }
    cur = cur.parentElement;
  }
  if (boundary && pathElements.size > 0) {
    const followers = boundary.querySelectorAll('[data-follow-parent-state="true"]');
    for (let i = 0; i < followers.length; i++) {
      const follower = followers[i];
      const states = follower.getAttribute("data-element-states");
      const id = follower.getAttribute("data-element-id");
      if (!states || !id) continue;
      const owner = findStateOwnerElement(follower, boundary);
      if (owner && pathElements.has(owner)) {
        if (states.includes("hover")) hover.add(id);
        if (states.includes("pressed")) press.add(id);
      }
    }
  }
  return { hover, press };
}

export function targetTriggersPressedState(
  target: EventTarget | null,
  boundary: HTMLElement | null
): boolean {
  return collectStatesAlongPath(target, boundary).press.size > 0;
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

export function useElementStateTransitions({
  elements,
  doc,
  resetKey,
  holdReset = false,
  getStages
}: {
  elements: readonly DesignElement[];
  doc: DesignDocument;
  resetKey: string;
  holdReset?: boolean;
  getStages?: () => PresentStageHitTarget[];
}) {
  const [settledModes, setSettledModes] = useState<Record<string, ElementEditState>>({});
  const [animatedFrames, setAnimatedFrames] = useState<Record<string, DesignElement>>({});
  const [hoveredIds, setHoveredIds] = useState<Set<string>>(() => new Set());

  const hoveredRef = useRef<Set<string>>(new Set());
  const pressedRef = useRef<Set<string>>(new Set());
  const settledRef = useRef<Record<string, ElementEditState>>({});
  const animsRef = useRef<Record<string, ElementStateAnim>>({});
  const rafRef = useRef(0);

  const elementsById = useMemo(
    () => collectRuntimeStateMap(elements, doc),
    [elements, doc]
  );

  const elementsByIdRef = useRef(elementsById);
  elementsByIdRef.current = elementsById;
  const docRef = useRef(doc);
  docRef.current = doc;

  const stopAnims = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    animsRef.current = {};
    settledRef.current = {};
    hoveredRef.current = new Set();
    pressedRef.current = new Set();
    setAnimatedFrames({});
    setSettledModes({});
    setHoveredIds(new Set());
  }, []);

  const dropStates = useCallback((ids: ReadonlySet<string>) => {
    if (ids.size === 0) return;
    const settled = { ...settledRef.current };
    for (const id of ids) {
      delete animsRef.current[id];
      delete settled[id];
    }
    settledRef.current = settled;
    setSettledModes(settled);
    if (Object.keys(animsRef.current).length === 0) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      setAnimatedFrames({});
    }
  }, []);

  const resetKeyRef = useRef(resetKey);
  const leavingIdsRef = useRef<ReadonlySet<string>>(new Set());

  const scheduleTick = useCallback(() => {
    if (rafRef.current) return;
    const tick = (now: number) => {
      const nextFrames: Record<string, DesignElement> = {};
      let activeCount = 0;
      let settledChanged = false;
      const nextSettled = { ...settledRef.current };

      for (const [id, anim] of Object.entries(animsRef.current)) {
        const raw = (now - anim.startedAt) / anim.durationMs;
        if (raw >= 1) {
          delete animsRef.current[id];
          if (anim.targetMode === "default") {
            if (id in nextSettled) {
              delete nextSettled[id];
              settledChanged = true;
            }
          } else if (nextSettled[id] !== anim.targetMode) {
            nextSettled[id] = anim.targetMode;
            settledChanged = true;
          }
          continue;
        }
        activeCount += 1;
        const p = easeAt(anim.easing, raw < 0 ? 0 : raw);
        nextFrames[id] = interpolateElementState(anim.fromEl, anim.toEl, p);
      }

      if (settledChanged) {
        settledRef.current = nextSettled;
        setSettledModes(nextSettled);
      }
      setAnimatedFrames(nextFrames);
      if (activeCount > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
      }
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const syncStates = useCallback(
    (nextHover: Set<string>, nextPress: Set<string>) => {
      const prevHover = hoveredRef.current;
      const prevPress = pressedRef.current;
      hoveredRef.current = nextHover;
      pressedRef.current = nextPress;
      if (!sameSet(prevHover, nextHover)) {
        setHoveredIds(nextHover);
      }

      const candidates = new Set<string>([
        ...prevHover,
        ...nextHover,
        ...prevPress,
        ...nextPress,
        ...Object.keys(settledRef.current),
        ...Object.keys(animsRef.current)
      ]);
      if (candidates.size === 0) return;

      const byId = elementsByIdRef.current;
      const curDoc = docRef.current;
      const now = performance.now();
      let settledChanged = false;
      let animStarted = false;
      const nextSettled = { ...settledRef.current };

      for (const id of candidates) {
        const baseEl = byId.get(id);
        if (!baseEl) {
          if (animsRef.current[id]) delete animsRef.current[id];
          if (id in nextSettled) {
            delete nextSettled[id];
            settledChanged = true;
          }
          continue;
        }
        const master: ComponentElement | null =
          baseEl.type === "instance"
            ? findMasterComponent(curDoc, (baseEl as InstanceElement).componentId)
            : null;
        const hasHover = elementHasStateOverrides(baseEl, "hover", master);
        const hasPressed = elementHasStateOverrides(baseEl, "pressed", master);

        const desiredMode: ElementEditState =
          nextPress.has(id) && hasPressed
            ? "pressed"
            : nextHover.has(id) && hasHover
              ? "hover"
              : "default";

        const activeAnim = animsRef.current[id];
        const currentTargetMode = activeAnim?.targetMode ?? nextSettled[id] ?? "default";
        if (desiredMode === currentTargetMode) continue;

        const baseResolved = resolveInspectorElement(baseEl, "default", curDoc);
        let fromSnapshot: DesignElement;
        if (activeAnim) {
          const raw = activeAnim.durationMs > 0 ? (now - activeAnim.startedAt) / activeAnim.durationMs : 1;
          const p = easeAt(activeAnim.easing, raw < 0 ? 0 : raw > 1 ? 1 : raw);
          fromSnapshot = interpolateElementState(activeAnim.fromEl, activeAnim.toEl, p);
        } else if (nextSettled[id] && nextSettled[id] !== "default") {
          fromSnapshot = resolveRuntimeElementState(
            baseResolved,
            nextSettled[id],
            master,
            prevHover.has(id)
          );
        } else {
          fromSnapshot = baseResolved;
        }

        const toSnapshot =
          desiredMode === "default"
            ? baseResolved
            : resolveRuntimeElementState(baseResolved, desiredMode, master, nextHover.has(id));

        const { durationMs, easing } = resolveElementStateTransition(baseEl, master);
        if (durationMs <= 0) {
          if (activeAnim) delete animsRef.current[id];
          if (desiredMode === "default") {
            if (id in nextSettled) {
              delete nextSettled[id];
              settledChanged = true;
            }
          } else {
            nextSettled[id] = desiredMode;
            settledChanged = true;
          }
        } else {
          animsRef.current[id] = {
            fromEl: fromSnapshot,
            toEl: toSnapshot,
            targetMode: desiredMode,
            startedAt: now,
            durationMs,
            easing
          };
          animStarted = true;
        }
      }

      if (settledChanged) {
        settledRef.current = nextSettled;
        setSettledModes(nextSettled);
      }
      if (animStarted) {
        scheduleTick();
      }
    },
    [scheduleTick]
  );

  const host = useRefEffect<HTMLElement>(
    (el) => {
      const keyChanged = resetKeyRef.current !== resetKey;
      resetKeyRef.current = resetKey;
      if (holdReset) {
        leavingIdsRef.current = new Set([...Object.keys(settledRef.current), ...Object.keys(animsRef.current)]);
      } else if (keyChanged) {
        stopAnims();
        leavingIdsRef.current = new Set();
      } else {
        dropStates(leavingIdsRef.current);
        leavingIdsRef.current = new Set();
      }

      const resolveStates = (e: PointerEvent) => {
        const stages = getStages?.() ?? [];
        if (stages.length > 0 && typeof e.clientX === "number" && typeof e.clientY === "number") {
          return collectSceneStatesAtPoint(stages, e.clientX, e.clientY, docRef.current);
        }
        return collectStatesAlongPath(e.target, el);
      };

      const handlePointerMove = (e: PointerEvent) => {
        const { hover } = resolveStates(e);
        if (!sameSet(hover, hoveredRef.current)) {
          syncStates(hover, pressedRef.current);
        }
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        const { hover, press } = resolveStates(e);
        syncStates(hover, press);
      };

      const handlePointerUp = () => {
        if (pressedRef.current.size === 0) return;
        syncStates(hoveredRef.current, new Set());
      };

      const handlePointerLeave = () => {
        if (hoveredRef.current.size === 0) return;
        syncStates(new Set(), pressedRef.current);
      };

      el.addEventListener("pointerover", handlePointerMove);
      el.addEventListener("pointermove", handlePointerMove);
      el.addEventListener("mouseleave", handlePointerLeave);
      el.addEventListener("pointerdown", handlePointerDown);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);

      return () => {
        el.removeEventListener("pointerover", handlePointerMove);
        el.removeEventListener("pointermove", handlePointerMove);
        el.removeEventListener("mouseleave", handlePointerLeave);
        el.removeEventListener("pointerdown", handlePointerDown);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
      };
    },
    [resetKey, holdReset]
  );

  const applyStates = useCallback(
    (list: DesignElement[]) =>
      applyRuntimeElementStates(list, animatedFrames, settledModes, hoveredIds, doc),
    [animatedFrames, settledModes, hoveredIds, doc]
  );

  const hasRuntimeStates =
    Object.keys(animatedFrames).length > 0 || Object.keys(settledModes).length > 0;
  const applyNodeState = useMemo(
    () =>
      hasRuntimeStates
        ? (el: DesignElement) =>
            applyRuntimeNodeState(el, animatedFrames, settledModes, hoveredIds, doc)
        : undefined,
    [hasRuntimeStates, animatedFrames, settledModes, hoveredIds, doc]
  );

  return { applyStates, applyNodeState, host };
}
