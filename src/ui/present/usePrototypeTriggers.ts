import { useCallback, useRef } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { INTERACTION_ATTRIBUTE, interactionTriggerOf, parseInteractionsAttr } from "../../core/dsl/interactions";
import { PrototypeHost, runInteractions } from "../../core/prototype/engine";
import { ActiveOverlay } from "../../core/prototype/session";
import type { Interaction, InteractionTrigger } from "../../core/dsl/types";

interface UsePrototypeTriggersArgs {
  host: PrototypeHost;
  frameId: string | null;
  pageId: string;
  overlays: readonly ActiveOverlay[];
  settled: boolean;
  touch: boolean;
}

interface HoverRevertState {
  frameId: string | null;
  triggerEl: Element;
  fallbackRect: DOMRect;
  reverts: Array<() => void>;
}

interface TriggerHostWithRevert extends PrototypeHost {
  changeTo?(
    interaction: Interaction,
    sourceElementId?: string,
    registerRevert?: (revert: () => void) => void
  ): boolean;
}

const DRAG_TRIGGER_THRESHOLD_PX = 12;

function sourceIdOf(el: Element): string | undefined {
  return el.getAttribute("data-element-id") ?? undefined;
}

function asElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== "object") return null;
  if ("hasAttribute" in target) return target as Element;
  const parent = (target as Node).parentElement;
  return parent ?? null;
}

export function interactiveChainAt(target: EventTarget | null): Element[] {
  const chain: Element[] = [];
  let cursor = asElement(target);
  while (cursor) {
    if (cursor.hasAttribute?.(INTERACTION_ATTRIBUTE)) {
      chain.push(cursor);
    }
    cursor = cursor.parentElement;
  }
  return chain;
}

export function firstListForTrigger(
  chain: readonly Element[],
  trigger: InteractionTrigger
): { element: Element; list: Interaction[] } | null {
  for (const element of chain) {
    const list = parseInteractionsAttr(element.getAttribute(INTERACTION_ATTRIBUTE));
    if (list.some((item) => interactionTriggerOf(item) === trigger)) {
      return { element, list };
    }
  }
  return null;
}

function collectStageInteractiveNodes(root: Element): Element[] {
  const nodes: Element[] = [];
  if (root.hasAttribute(INTERACTION_ATTRIBUTE)) nodes.push(root);
  nodes.push(...Array.from(root.querySelectorAll(`[${INTERACTION_ATTRIBUTE}]`)));
  return nodes;
}

function groupDelaysByMs(list: readonly Interaction[]): Array<{ delayMs: number; items: Interaction[] }> {
  const groups = new Map<number, Interaction[]>();
  for (const item of list) {
    if (interactionTriggerOf(item) !== "delay") continue;
    const ms = typeof item.delayMs === "number" && Number.isFinite(item.delayMs) ? item.delayMs : 1000;
    const bucket = groups.get(ms);
    if (bucket) bucket.push(item);
    else groups.set(ms, [item]);
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([delayMs, items]) => ({ delayMs, items }));
}

function pointInsideRect(x: number, y: number, rect: DOMRect): boolean {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function usePrototypeTriggers({
  host,
  frameId,
  pageId,
  overlays,
  settled,
  touch
}: UsePrototypeTriggersArgs) {
  const hostRef = useRef(host);
  hostRef.current = host;

  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;

  const clickConsumedRef = useRef(false);
  const hoveredElementsRef = useRef<Set<Element>>(new Set());
  const hoveredHoverHostRef = useRef<Element | null>(null);
  const hoverStateRef = useRef<HoverRevertState | null>(null);
  const cleanupActiveGestureRef = useRef<(() => void) | null>(null);

  const topOverlay = overlays[overlays.length - 1] ?? null;
  const topOverlayId = topOverlay?.id ?? null;
  const topOverlayFrameId = topOverlay?.frameId ?? null;

  const stageKey = `${pageId}:${frameId ?? ""}`;
  const stageKeyRef = useRef(stageKey);
  if (stageKeyRef.current !== stageKey) {
    stageKeyRef.current = stageKey;
    hoveredElementsRef.current = new Set();
    hoveredHoverHostRef.current = null;
    hoverStateRef.current = null;
    cleanupActiveGestureRef.current?.();
  }

  const stageHost = useRefEffect<HTMLDivElement>(
    (container) => {
      const timers: number[] = [];
      const activeRoot = settled
        ? topOverlayFrameId
          ? container.querySelector(`[data-present-overlay-stage="${CSS.escape(topOverlayFrameId)}"]`)
          : container.querySelector('[data-present-stage="true"]')
        : null;

      if (activeRoot) {
        for (const node of collectStageInteractiveNodes(activeRoot)) {
          const list = parseInteractionsAttr(node.getAttribute(INTERACTION_ATTRIBUTE));
          if (list.length === 0) continue;
          for (const { delayMs, items } of groupDelaysByMs(list)) {
            timers.push(
              window.setTimeout(() => {
                runInteractions(items, "delay", hostRef.current, { sourceElementId: sourceIdOf(node) });
              }, delayMs)
            );
          }
        }
      }

      return () => {
        for (const timerId of timers) window.clearTimeout(timerId);
      };
    },
    [settled, frameId, pageId, topOverlayId, topOverlayFrameId]
  );

  const gestureHost = useRefEffect<HTMLDivElement>(() => () => cleanupActiveGestureRef.current?.());

  const handlePointerDown = useCallback((e: PointerEvent) => {
    cleanupActiveGestureRef.current?.();
    if (typeof e.button === "number" && e.button !== 0) {
      clickConsumedRef.current = false;
      return;
    }

    const startX = typeof e.clientX === "number" ? e.clientX : 0;
    const startY = typeof e.clientY === "number" ? e.clientY : 0;
    const chain = interactiveChainAt(e.target);

    let pressOverlayFrameId: string | null = null;
    const pressReverts: Array<() => void> = [];
    const baseHost = hostRef.current as TriggerHostWithRevert;
    const pressMatch = firstListForTrigger(chain, "press");
    const pressHost: TriggerHostWithRevert = {
      ...baseHost,
      openOverlay(ovFrameId, interaction) {
        const opened = Boolean(baseHost.openOverlay?.(ovFrameId, interaction));
        if (opened) pressOverlayFrameId = ovFrameId;
        return opened;
      },
      changeTo(interaction, sourceElId) {
        return Boolean(baseHost.changeTo?.(interaction, sourceElId, (fn) => pressReverts.push(fn)));
      }
    };
    const pressHandled = Boolean(
      pressMatch &&
        runInteractions(pressMatch.list, "press", pressHost, {
          sourceElementId: sourceIdOf(pressMatch.element)
        })
    );
    const downMatch = firstListForTrigger(chain, "mouse-down");
    const downHandled = Boolean(
      downMatch &&
        runInteractions(downMatch.list, "mouse-down", hostRef.current, {
          sourceElementId: sourceIdOf(downMatch.element)
        })
    );
    const dragMatch = firstListForTrigger(chain, "drag");

    clickConsumedRef.current = pressHandled || downHandled;

    if (!pressOverlayFrameId && pressReverts.length === 0 && !dragMatch && typeof window === "undefined") {
      return;
    }

    let dragTriggered = false;
    const revertPress = () => {
      if (pressOverlayFrameId) {
        const frameToClose = pressOverlayFrameId;
        pressOverlayFrameId = null;
        hostRef.current.closeOverlay?.(frameToClose);
      }
      while (pressReverts.length > 0) {
        pressReverts.pop()?.();
      }
    };

    const detach = () => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowCancel);
      if (cleanupActiveGestureRef.current === abortGesture) {
        cleanupActiveGestureRef.current = null;
      }
    };

    const abortGesture = () => {
      detach();
      revertPress();
    };

    const onWindowMove = (moveEv: PointerEvent) => {
      if (!dragMatch || dragTriggered) return;
      if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < DRAG_TRIGGER_THRESHOLD_PX) {
        return;
      }
      dragTriggered = true;
      revertPress();
      if (
        runInteractions(dragMatch.list, "drag", hostRef.current, {
          sourceElementId: sourceIdOf(dragMatch.element)
        })
      ) {
        clickConsumedRef.current = true;
      }
    };

    const onWindowUp = (upEv: PointerEvent) => {
      detach();
      revertPress();
      if (!dragTriggered) {
        const upMatch = firstListForTrigger(interactiveChainAt(upEv.target), "mouse-up");
        if (
          upMatch &&
          runInteractions(upMatch.list, "mouse-up", hostRef.current, {
            sourceElementId: sourceIdOf(upMatch.element)
          })
        ) {
          clickConsumedRef.current = true;
        }
      }
    };

    const onWindowCancel = () => {
      abortGesture();
      clickConsumedRef.current = false;
    };

    cleanupActiveGestureRef.current = abortGesture;
    if (dragMatch) window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowCancel);
  }, []);

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (touch || e.pointerType === "touch") return;
      const target = asElement(e.target);

      const activeHover = hoverStateRef.current;
      if (activeHover) {
        const overlayAlive = activeHover.frameId
          ? overlaysRef.current.some((ov) => ov.frameId === activeHover.frameId)
          : false;
        const triggerRect = activeHover.triggerEl.isConnected
          ? activeHover.triggerEl.getBoundingClientRect()
          : activeHover.fallbackRect;
        const overTrigger =
          typeof e.clientX === "number" &&
          typeof e.clientY === "number" &&
          pointInsideRect(e.clientX, e.clientY, triggerRect);
        const overOverlayStage = Boolean(
          overlayAlive &&
            activeHover.frameId &&
            target?.closest?.(`[data-present-overlay-stage="${CSS.escape(activeHover.frameId)}"]`)
        );
        if (!overTrigger && !overOverlayStage) {
          hoverStateRef.current = null;
          hoveredHoverHostRef.current = null;
          if (overlayAlive && activeHover.frameId) {
            hostRef.current.closeOverlay?.(activeHover.frameId);
          }
          for (const revert of activeHover.reverts) revert();
        }
      }

      const nextChain = interactiveChainAt(target);
      const nextSet = new Set(nextChain);
      const prevSet = hoveredElementsRef.current;

      if (settled) {
        for (const prevEl of prevSet) {
          if (nextSet.has(prevEl) || !prevEl.isConnected) continue;
          const list = parseInteractionsAttr(prevEl.getAttribute(INTERACTION_ATTRIBUTE));
          if (list.length > 0) {
            runInteractions(list, "mouse-leave", hostRef.current, { sourceElementId: sourceIdOf(prevEl) });
          }
        }
        for (let i = nextChain.length - 1; i >= 0; i--) {
          const el = nextChain[i];
          if (prevSet.has(el)) continue;
          const list = parseInteractionsAttr(el.getAttribute(INTERACTION_ATTRIBUTE));
          if (list.length > 0) {
            runInteractions(list, "mouse-enter", hostRef.current, { sourceElementId: sourceIdOf(el) });
          }
        }
      }
      hoveredElementsRef.current = nextSet;

      const hoverMatch = firstListForTrigger(nextChain, "hover");
      const nextHoverHost = hoverMatch?.element ?? null;
      if (nextHoverHost !== hoveredHoverHostRef.current) {
        hoveredHoverHostRef.current = nextHoverHost;
        if (hoverMatch && settled) {
          let openedFrameId: string | null = null;
          const hoverReverts: Array<() => void> = [];
          const baseHost = hostRef.current as TriggerHostWithRevert;
          const hoverHost: TriggerHostWithRevert = {
            ...baseHost,
            openOverlay(ovFrameId, interaction) {
              const opened = Boolean(baseHost.openOverlay?.(ovFrameId, interaction));
              if (opened) openedFrameId = ovFrameId;
              return opened;
            },
            changeTo(interaction, sourceElId) {
              return Boolean(baseHost.changeTo?.(interaction, sourceElId, (fn) => hoverReverts.push(fn)));
            }
          };
          runInteractions(hoverMatch.list, "hover", hoverHost, {
            sourceElementId: sourceIdOf(hoverMatch.element)
          });
          if (openedFrameId || hoverReverts.length > 0) {
            hoverStateRef.current = {
              frameId: openedFrameId,
              triggerEl: hoverMatch.element,
              fallbackRect: hoverMatch.element.getBoundingClientRect(),
              reverts: hoverReverts
            };
          }
        }
      }
    },
    [settled, touch]
  );

  const handlePointerLeave = useCallback(() => {
    const activeHover = hoverStateRef.current;
    hoverStateRef.current = null;
    hoveredHoverHostRef.current = null;
    if (activeHover) {
      if (activeHover.frameId) hostRef.current.closeOverlay?.(activeHover.frameId);
      for (const revert of activeHover.reverts) revert();
    }
    const prevSet = hoveredElementsRef.current;
    hoveredElementsRef.current = new Set();
    for (const prevEl of prevSet) {
      if (!prevEl.isConnected) continue;
      const list = parseInteractionsAttr(prevEl.getAttribute(INTERACTION_ATTRIBUTE));
      if (list.length > 0) {
        runInteractions(list, "mouse-leave", hostRef.current, { sourceElementId: sourceIdOf(prevEl) });
      }
    }
  }, []);

  const consumePressClick = useCallback(() => {
    if (!clickConsumedRef.current) return false;
    clickConsumedRef.current = false;
    return true;
  }, []);

  const clearPressConsumed = useCallback(() => {
    clickConsumedRef.current = false;
  }, []);

  return {
    stageHost,
    gestureHost,
    handlePointerDown,
    handlePointerMove,
    handlePointerLeave,
    consumePressClick,
    clearPressConsumed
  };
}
