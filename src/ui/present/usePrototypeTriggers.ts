import { useCallback, useRef } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { INTERACTION_ATTRIBUTE, interactionTriggerOf, parseInteractionsAttr } from "../../core/dsl/interactions";
import { PrototypeHost, runInteractions } from "../../core/prototype/engine";
import { ActiveOverlay } from "../../core/prototype/session";
import type { DesignDocument, Interaction, InteractionTrigger } from "../../core/dsl/types";
import {
  effectiveNodeInteractions,
  hitChainAtPoint,
  nodeClientRect,
  type PresentStageHitTarget
} from "./present-hit";

interface UsePrototypeTriggersArgs {
  host: PrototypeHost;
  frameId: string | null;
  pageId: string;
  overlays: readonly ActiveOverlay[];
  settled: boolean;
  touch: boolean;
  docRef?: { current: DesignDocument };
  getStages?: () => PresentStageHitTarget[];
}

interface HoverRevertState {
  frameId: string | null;
  triggerId: string;
  triggerEl: Element | null;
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

interface ChainItem {
  id: string;
  list: Interaction[];
  domEl: Element | null;
  rect: () => DOMRect | null;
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

function firstChainItemForTrigger(
  chain: readonly ChainItem[],
  trigger: InteractionTrigger
): ChainItem | null {
  for (const item of chain) {
    if (item.list.some((it) => interactionTriggerOf(it) === trigger)) {
      return item;
    }
  }
  return null;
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
  touch,
  docRef,
  getStages
}: UsePrototypeTriggersArgs) {
  const hostRef = useRef(host);
  hostRef.current = host;

  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;

  const getStagesRef = useRef(getStages);
  getStagesRef.current = getStages;

  const clickConsumedRef = useRef(false);
  const hoveredItemsRef = useRef<Map<string, ChainItem>>(new Map());
  const hoveredHoverIdRef = useRef<string | null>(null);
  const hoverStateRef = useRef<HoverRevertState | null>(null);
  const cleanupActiveGestureRef = useRef<(() => void) | null>(null);

  const topOverlay = overlays[overlays.length - 1] ?? null;
  const topOverlayId = topOverlay?.id ?? null;
  const topOverlayFrameId = topOverlay?.frameId ?? null;

  const stageKey = `${pageId}:${frameId ?? ""}`;
  const stageKeyRef = useRef(stageKey);
  if (stageKeyRef.current !== stageKey) {
    stageKeyRef.current = stageKey;
    hoveredItemsRef.current = new Map();
    hoveredHoverIdRef.current = null;
    hoverStateRef.current = null;
    cleanupActiveGestureRef.current?.();
  }

  const resolveChain = useCallback(
    (e: { target: EventTarget | null; clientX?: number; clientY?: number }): ChainItem[] => {
      const stages = getStagesRef.current?.() ?? [];
      if (
        stages.length > 0 &&
        docRef?.current &&
        typeof e.clientX === "number" &&
        typeof e.clientY === "number"
      ) {
        const hit = hitChainAtPoint(stages, e.clientX, e.clientY, docRef.current);
        if (hit && hit.chain.length > 0) {
          return hit.chain
            .filter((item) => item.interactions.length > 0)
            .map((item) => ({
              id: item.id,
              list: item.interactions,
              domEl: null,
              rect: () => nodeClientRect(item.stage, item.node)
            }));
        }
      }
      return interactiveChainAt(e.target).map((el) => ({
        id: el.getAttribute("data-element-id") ?? "",
        list: parseInteractionsAttr(el.getAttribute(INTERACTION_ATTRIBUTE)),
        domEl: el,
        rect: () => (el.isConnected ? el.getBoundingClientRect() : null)
      }));
    },
    [docRef]
  );

  const stageHost = useRefEffect<HTMLDivElement>(
    (container) => {
      const timers: number[] = [];
      if (settled) {
        const stages = getStagesRef.current?.() ?? [];
        const activeStage = topOverlayFrameId
          ? stages.find((s) => s.kind === "overlay" && s.frameId === topOverlayFrameId)
          : stages.find((s) => s.kind === "main");
        if (activeStage?.scene && docRef?.current) {
          for (const node of activeStage.scene.nodes) {
            const list = effectiveNodeInteractions(node.el, docRef.current);
            if (list.length === 0) continue;
            for (const { delayMs, items } of groupDelaysByMs(list)) {
              timers.push(
                window.setTimeout(() => {
                  runInteractions(items, "delay", hostRef.current, { sourceElementId: node.id });
                }, delayMs)
              );
            }
          }
        } else {
          const activeRoot = topOverlayFrameId
            ? container.querySelector(`[data-present-overlay-stage="${CSS.escape(topOverlayFrameId)}"]`)
            : container.querySelector('[data-present-stage="true"]');
          if (activeRoot) {
            const nodes = [
              ...(activeRoot.hasAttribute(INTERACTION_ATTRIBUTE) ? [activeRoot] : []),
              ...Array.from(activeRoot.querySelectorAll(`[${INTERACTION_ATTRIBUTE}]`))
            ];
            for (const node of nodes) {
              const list = parseInteractionsAttr(node.getAttribute(INTERACTION_ATTRIBUTE));
              if (list.length === 0) continue;
              const srcId = node.getAttribute("data-element-id") ?? undefined;
              for (const { delayMs, items } of groupDelaysByMs(list)) {
                timers.push(
                  window.setTimeout(() => {
                    runInteractions(items, "delay", hostRef.current, { sourceElementId: srcId });
                  }, delayMs)
                );
              }
            }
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

  const handlePointerDown = useCallback(
    (e: PointerEvent) => {
      cleanupActiveGestureRef.current?.();
      if (typeof e.button === "number" && e.button !== 0) {
        clickConsumedRef.current = false;
        return;
      }

      const startX = typeof e.clientX === "number" ? e.clientX : 0;
      const startY = typeof e.clientY === "number" ? e.clientY : 0;
      const chain = resolveChain(e);

      let pressOverlayFrameId: string | null = null;
      const pressReverts: Array<() => void> = [];
      const baseHost = hostRef.current as TriggerHostWithRevert;
      const pressMatch = firstChainItemForTrigger(chain, "press");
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
            sourceElementId: pressMatch.id || undefined
          })
      );
      const downMatch = firstChainItemForTrigger(chain, "mouse-down");
      const downHandled = Boolean(
        downMatch &&
          runInteractions(downMatch.list, "mouse-down", hostRef.current, {
            sourceElementId: downMatch.id || undefined
          })
      );
      const dragMatch = firstChainItemForTrigger(chain, "drag");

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
            sourceElementId: dragMatch.id || undefined
          })
        ) {
          clickConsumedRef.current = true;
        }
      };

      const onWindowUp = (upEv: PointerEvent) => {
        detach();
        revertPress();
        if (!dragTriggered) {
          const upMatch = firstChainItemForTrigger(resolveChain(upEv), "mouse-up");
          if (
            upMatch &&
            runInteractions(upMatch.list, "mouse-up", hostRef.current, {
              sourceElementId: upMatch.id || undefined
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
    },
    [resolveChain]
  );

  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      if (touch || e.pointerType === "touch") return;
      const target = asElement(e.target);

      const activeHover = hoverStateRef.current;
      if (activeHover) {
        const overlayAlive = activeHover.frameId
          ? overlaysRef.current.some((ov) => ov.frameId === activeHover.frameId)
          : false;
        const triggerRect =
          activeHover.triggerEl && activeHover.triggerEl.isConnected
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
          hoveredHoverIdRef.current = null;
          if (overlayAlive && activeHover.frameId) {
            hostRef.current.closeOverlay?.(activeHover.frameId);
          }
          for (const revert of activeHover.reverts) revert();
        }
      }

      const nextChain = resolveChain(e);
      const nextMap = new Map<string, ChainItem>();
      for (const item of nextChain) nextMap.set(item.id, item);
      const prevMap = hoveredItemsRef.current;

      if (settled) {
        for (const [prevId, prevItem] of prevMap) {
          if (nextMap.has(prevId)) continue;
          if (prevItem.list.length > 0) {
            runInteractions(prevItem.list, "mouse-leave", hostRef.current, {
              sourceElementId: prevId || undefined
            });
          }
        }
        for (let i = nextChain.length - 1; i >= 0; i--) {
          const item = nextChain[i];
          if (prevMap.has(item.id)) continue;
          if (item.list.length > 0) {
            runInteractions(item.list, "mouse-enter", hostRef.current, {
              sourceElementId: item.id || undefined
            });
          }
        }
      }
      hoveredItemsRef.current = nextMap;

      const hoverMatch = firstChainItemForTrigger(nextChain, "hover");
      const nextHoverId = hoverMatch?.id ?? null;
      if (nextHoverId !== hoveredHoverIdRef.current) {
        hoveredHoverIdRef.current = nextHoverId;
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
            sourceElementId: hoverMatch.id || undefined
          });
          if (openedFrameId || hoverReverts.length > 0) {
            const rect = hoverMatch.rect() ?? {
              x: 0,
              y: 0,
              left: 0,
              top: 0,
              right: 0,
              bottom: 0,
              width: 0,
              height: 0,
              toJSON: () => ({})
            };
            hoverStateRef.current = {
              frameId: openedFrameId,
              triggerId: hoverMatch.id,
              triggerEl: hoverMatch.domEl,
              fallbackRect: rect,
              reverts: hoverReverts
            };
          }
        }
      }
    },
    [settled, touch, resolveChain]
  );

  const handlePointerLeave = useCallback(() => {
    const activeHover = hoverStateRef.current;
    hoverStateRef.current = null;
    hoveredHoverIdRef.current = null;
    if (activeHover) {
      if (activeHover.frameId) hostRef.current.closeOverlay?.(activeHover.frameId);
      for (const revert of activeHover.reverts) revert();
    }
    const prevMap = hoveredItemsRef.current;
    hoveredItemsRef.current = new Map();
    for (const [prevId, prevItem] of prevMap) {
      if (prevItem.list.length > 0) {
        runInteractions(prevItem.list, "mouse-leave", hostRef.current, {
          sourceElementId: prevId || undefined
        });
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
    resolveChain,
    handlePointerDown,
    handlePointerMove,
    handlePointerLeave,
    consumePressClick,
    clearPressConsumed
  };
}
