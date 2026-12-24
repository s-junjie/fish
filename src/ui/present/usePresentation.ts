import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { DesignDocument, Interaction, Page, SlideEasing, SlideSpec } from "../../core/dsl/types";
import { isSlideHost } from "../../core/dsl/slide";
import { getActivePage } from "../../core/dsl/document-ops";
import {
  PresentationFrame,
  presentationFrames,
  presentablePages,
  findPresentationSlideIndex,
  overlayFrameById,
  deckEdgeIndex,
  deckStepIndex
} from "../../core/presentation/frames";
import { ResolvedSlide, createSlideClock, easeAt, resolveJump, resolveSlide, resolveStep } from "../../core/presentation/slide";
import { extractSlideSpec, runInteractions } from "../../core/prototype/engine";
import { resolveChangeToTarget, type VariantTransitionState } from "../../core/prototype/variant-change";
import {
  ActiveOverlay,
  HistoryEntry,
  createActiveOverlay,
  popHistoryEntry,
  pushHistoryEntry
} from "../../core/prototype/session";
import { openLinkInNewTab } from "../link-activation";
import { isLaidOut, relayoutDocumentTree } from "../../core/compile";
import { useHostLifecycle } from "../hooks/lifecycle";
import { t } from "../../i18n";
import { PresentationKeys } from "./presentKeys";

export interface PresentTransition {
  outgoing: PresentationFrame | null;
  progress: number;
  motion: ResolvedSlide | null;
  onProgress?: (listener: (p: number) => void) => () => void;
}

export interface OverlayTransition {
  overlayId: string;
  phase: "enter" | "exit";
  progress: number;
  motion: ResolvedSlide;
}

export interface PresentPageEntry {
  id: string;
  name: string;
}

export interface PresentHost {
  active: boolean;
  index: number;
  total: number;
  frame: PresentationFrame | null;
  page: Page;
  pages: PresentPageEntry[];
  overlays: ActiveOverlay[];
  overlayTransition: OverlayTransition | null;
  instanceVariants: Readonly<Record<string, string>>;
  variantTransitions: Readonly<Record<string, VariantTransitionState>>;
  transition: PresentTransition;
  canPrev: boolean;
  canNext: boolean;
  keys: PresentationKeys;
  start: () => void;
  exit: () => void;
  toggle: () => void;
  selectPage: (pageId: string) => void;
  jumpToFrame: (frameId: string, slide?: SlideSpec) => boolean;
  openOverlay: (frameId: string, interaction: Interaction) => boolean;
  swapOverlay: (frameId: string, interaction: Interaction) => boolean;
  closeOverlay: (frameId?: string) => boolean;
  changeTo: (
    interaction: Interaction,
    sourceElementId?: string,
    registerRevert?: (revert: () => void) => void
  ) => boolean;
  back: () => boolean;
  startAt: (frameId: string, initialInteractions?: readonly Interaction[]) => boolean;
}

function specOf(frame: PresentationFrame | null): SlideSpec | undefined {
  if (!frame || frame.elements.length !== 1) return undefined;
  return isSlideHost(frame.elements[0]) ? frame.elements[0].slide : undefined;
}

export function usePresentation(
  doc: DesignDocument,
  primarySelectedId: string | null,
  showHint: (message: string) => void,
  page?: Page,
  onPageChange?: (pageId: string) => void,
  options?: { canExit?: boolean }
): PresentHost {
  const canExit = options?.canExit !== false;
  const [active, setActive] = useState(false);
  const [index, setIndex] = useState(0);
  const [pageId, setPageId] = useState<string | null>(null);
  const [outgoing, setOutgoing] = useState<PresentationFrame | null>(null);
  const [progress, setProgress] = useState(1);
  const [motion, setMotion] = useState<ResolvedSlide | null>(null);
  const [overlays, setOverlays] = useState<ActiveOverlay[]>([]);
  const [overlayTransition, setOverlayTransition] = useState<OverlayTransition | null>(null);
  const [instanceVariants, setInstanceVariants] = useState<Record<string, string>>({});
  const [variantTransitions, setVariantTransitions] = useState<Record<string, VariantTransitionState>>({});
  const [, setHistory] = useState<HistoryEntry[]>([]);

  const historyRef = useRef<HistoryEntry[]>([]);
  const overlaysRef = useRef<ActiveOverlay[]>([]);
  const instanceVariantsRef = useRef<Record<string, string>>({});
  instanceVariantsRef.current = instanceVariants;
  const instanceVariantEpochsRef = useRef<Record<string, number>>({});
  const variantAnimsRef = useRef<
    Record<
      string,
      {
        fromComponentId: string;
        toComponentId: string;
        transition: "dissolve" | "morph";
        startedAt: number;
        durationMs: number;
        easing: SlideEasing;
      }
    >
  >({});
  const variantRafRef = useRef(0);
  const overlaySeqRef = useRef(0);
  const overlayClock = useMemo(() => createSlideClock(), []);
  const overlayFrameRef = useRef(0);
  const overlayClosingRef = useRef<string | null>(null);

  const hostPage = page ?? getActivePage(doc);
  const picked = useMemo(() => {
    if (!pageId || pageId === hostPage.id) return hostPage;
    return doc.pages?.find((p) => p.id === pageId) ?? hostPage;
  }, [doc, pageId, hostPage]);

  const playedPage = useMemo(() => {
    const children = picked.children ?? [];
    return isLaidOut(children) ? picked : { ...picked, children: relayoutDocumentTree(children) };
  }, [picked]);

  const frames = useMemo(() => (active ? presentationFrames(doc, playedPage) : []), [active, doc, playedPage]);

  const deckPages = useMemo<PresentPageEntry[]>(
    () => (active ? presentablePages(doc).map((p) => ({ id: p.id, name: p.name })) : []),
    [active, doc]
  );

  const clock = useMemo(() => createSlideClock(), []);
  const frameRef = useRef(0);
  const busy = useRef(false);
  const progressListenersRef = useRef(new Set<(p: number) => void>());
  const onProgress = useCallback((listener: (p: number) => void) => {
    progressListenersRef.current.add(listener);
    return () => {
      progressListenersRef.current.delete(listener);
    };
  }, []);

  const indexRef = useRef(0);
  indexRef.current = index;

  const settleOverlay = useCallback(() => {
    if (overlayFrameRef.current) cancelAnimationFrame(overlayFrameRef.current);
    overlayFrameRef.current = 0;
    overlayClock.cancel();
    const closingId = overlayClosingRef.current;
    overlayClosingRef.current = null;
    if (closingId) {
      const next = overlaysRef.current.filter((ov) => ov.id !== closingId);
      overlaysRef.current = next;
      setOverlays(next);
    }
    setOverlayTransition(null);
  }, [overlayClock]);

  const settle = useCallback(() => {
    if (frameRef.current) cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    busy.current = false;
    clock.cancel();
    setOutgoing(null);
    setProgress(1);
    setMotion(null);
  }, [clock]);

  useHostLifecycle(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      if (overlayFrameRef.current) cancelAnimationFrame(overlayFrameRef.current);
      if (variantRafRef.current) cancelAnimationFrame(variantRafRef.current);
    }
  );

  const resetFlow = useCallback(() => {
    if (overlayFrameRef.current) cancelAnimationFrame(overlayFrameRef.current);
    overlayFrameRef.current = 0;
    if (variantRafRef.current) cancelAnimationFrame(variantRafRef.current);
    variantRafRef.current = 0;
    variantAnimsRef.current = {};
    setVariantTransitions({});
    overlayClock.cancel();
    overlayClosingRef.current = null;
    setOverlayTransition(null);
    historyRef.current = [];
    setHistory([]);
    overlaysRef.current = [];
    setOverlays([]);
    instanceVariantsRef.current = {};
    setInstanceVariants({});
    instanceVariantEpochsRef.current = {};
  }, [overlayClock]);

  const goTo = useCallback(
    (target: number, jump?: SlideSpec, jumpReversed?: boolean) => {
      if (busy.current) return;
      const here = indexRef.current;
      const to = frames[target];
      if (!to || target === here) return;
      const from = frames[here] ?? null;

      const backwards = jumpReversed ?? target < here;
      const resolved = jump ? resolveJump(jump, backwards) : resolveStep(specOf(to), specOf(from), backwards);
      if (!from || resolved.durationMs === 0) {
        setIndex(target);
        return;
      }

      busy.current = true;
      setOutgoing(from);
      setProgress(0);
      setMotion(resolved);
      setIndex(target);
      const needsReactTick = resolved.transition === "morph";
      const clickTime = performance.now();
      let started = false;

      const tick = (now: number) => {
        if (!started) {
          started = true;
          clock.begin(Math.max(clickTime, now - 16.67), resolved.durationMs, resolved.easing);
        }
        const p = clock.advance(now);
        if (needsReactTick) {
          setProgress(p);
        } else {
          for (const listener of progressListenersRef.current) listener(p);
        }
        if (!clock.active) settle();
        else frameRef.current = requestAnimationFrame(tick);
      };
      frameRef.current = requestAnimationFrame(tick);
    },
    [clock, frames, settle]
  );

  const exit = useCallback(() => {
    if (!canExit) return;
    settle();
    resetFlow();
    setActive(false);
  }, [canExit, resetFlow, settle]);

  const runOverlayClock = useCallback(
    (overlayId: string, phase: "enter" | "exit", resolved: ResolvedSlide) => {
      if (resolved.durationMs === 0) return;
      if (phase === "exit") overlayClosingRef.current = overlayId;
      setOverlayTransition({ overlayId, phase, progress: 0, motion: resolved });
      overlayClock.begin(performance.now(), resolved.durationMs, resolved.easing);
      const tick = (now: number) => {
        const p = overlayClock.advance(now);
        if (!overlayClock.active) {
          overlayFrameRef.current = 0;
          const closingId = overlayClosingRef.current;
          overlayClosingRef.current = null;
          if (closingId) {
            const next = overlaysRef.current.filter((ov) => ov.id !== closingId);
            overlaysRef.current = next;
            setOverlays(next);
          }
          setOverlayTransition(null);
        } else {
          setOverlayTransition({ overlayId, phase, progress: p, motion: resolved });
          overlayFrameRef.current = requestAnimationFrame(tick);
        }
      };
      overlayFrameRef.current = requestAnimationFrame(tick);
    },
    [overlayClock]
  );

  const closeOverlay = useCallback(
    (frameId?: string) => {
      const list = overlaysRef.current;
      if (list.length === 0) return false;
      let targetIndex = list.length - 1;
      if (frameId) {
        targetIndex = -1;
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].frameId === frameId) {
            targetIndex = i;
            break;
          }
        }
        if (targetIndex < 0) return false;
      }
      const target = list[targetIndex];
      if (overlayClosingRef.current === target.id) return true;
      const isTop = targetIndex === list.length - 1;
      const resolved = resolveSlide(target.slide);
      if (!isTop || resolved.durationMs === 0) {
        if (isTop) settleOverlay();
        const nextOverlays = list.filter((ov) => ov.id !== target.id);
        overlaysRef.current = nextOverlays;
        setOverlays(nextOverlays);
        return true;
      }
      settleOverlay();
      runOverlayClock(target.id, "exit", resolved);
      return true;
    },
    [runOverlayClock, settleOverlay]
  );

  const openOverlay = useCallback(
    (frameId: string, interaction: Interaction) => {
      const ovFrame = overlayFrameById(playedPage.children ?? [], frameId);
      if (!ovFrame) return false;
      const top = overlaysRef.current[overlaysRef.current.length - 1];
      if (top && top.frameId === frameId && overlayClosingRef.current !== top.id) return true;
      settleOverlay();
      const entry = createActiveOverlay(
        frameId,
        interaction.overlay,
        extractSlideSpec(interaction),
        ++overlaySeqRef.current
      );
      const nextOverlays = [...overlaysRef.current, entry];
      overlaysRef.current = nextOverlays;
      setOverlays(nextOverlays);
      runOverlayClock(entry.id, "enter", resolveSlide(entry.slide));
      return true;
    },
    [playedPage.children, runOverlayClock, settleOverlay]
  );

  const swapOverlay = useCallback(
    (frameId: string, interaction: Interaction) => {
      const ovFrame = overlayFrameById(playedPage.children ?? [], frameId);
      if (!ovFrame) return false;
      const top = overlaysRef.current[overlaysRef.current.length - 1];
      if (top && top.frameId === frameId && overlayClosingRef.current !== top.id) return true;
      settleOverlay();
      const currentTop = overlaysRef.current[overlaysRef.current.length - 1];
      const baseOverlay = currentTop ? { ...currentTop.overlay, ...interaction.overlay } : interaction.overlay;
      const entry = createActiveOverlay(
        frameId,
        baseOverlay,
        extractSlideSpec(interaction),
        ++overlaySeqRef.current
      );
      const nextOverlays = currentTop ? [...overlaysRef.current.slice(0, -1), entry] : [entry];
      overlaysRef.current = nextOverlays;
      setOverlays(nextOverlays);
      runOverlayClock(entry.id, "enter", resolveSlide(entry.slide));
      return true;
    },
    [playedPage.children, runOverlayClock, settleOverlay]
  );

  const scheduleVariantAnimTick = useCallback(() => {
    if (variantRafRef.current) return;
    const tick = (now: number) => {
      const next: Record<string, VariantTransitionState> = {};
      let activeCount = 0;
      for (const [id, anim] of Object.entries(variantAnimsRef.current)) {
        const raw = (now - anim.startedAt) / anim.durationMs;
        if (raw >= 1) {
          delete variantAnimsRef.current[id];
          continue;
        }
        activeCount += 1;
        next[id] = {
          fromComponentId: anim.fromComponentId,
          toComponentId: anim.toComponentId,
          transition: anim.transition,
          progress: easeAt(anim.easing, raw < 0 ? 0 : raw)
        };
      }
      setVariantTransitions(next);
      if (activeCount > 0) {
        variantRafRef.current = requestAnimationFrame(tick);
      } else {
        variantRafRef.current = 0;
      }
    };
    variantRafRef.current = requestAnimationFrame(tick);
  }, []);

  const applyVariantTransition = useCallback(
    (instanceId: string, fromId: string, toId: string, spec: ResolvedSlide) => {
      if ((spec.transition === "dissolve" || spec.transition === "morph") && spec.durationMs > 0) {
        variantAnimsRef.current[instanceId] = {
          fromComponentId: fromId,
          toComponentId: toId,
          transition: spec.transition,
          startedAt: performance.now(),
          durationMs: spec.durationMs,
          easing: spec.easing
        };
        setVariantTransitions((prev) => ({
          ...prev,
          [instanceId]: {
            fromComponentId: fromId,
            toComponentId: toId,
            transition: spec.transition as "dissolve" | "morph",
            progress: 0
          }
        }));
        scheduleVariantAnimTick();
      } else if (variantAnimsRef.current[instanceId]) {
        delete variantAnimsRef.current[instanceId];
        setVariantTransitions((prev) => {
          if (!prev[instanceId]) return prev;
          const copy = { ...prev };
          delete copy[instanceId];
          return copy;
        });
      }
    },
    [scheduleVariantAnimTick]
  );

  const changeTo = useCallback(
    (
      interaction: Interaction,
      sourceElementId?: string,
      registerRevert?: (revert: () => void) => void
    ) => {
      const resolved = resolveChangeToTarget(
        doc,
        playedPage.children ?? [],
        instanceVariantsRef.current,
        interaction,
        sourceElementId
      );
      if (!resolved) return false;
      const { instanceId, prevComponentId, nextComponentId } = resolved;
      const nextEpoch = (instanceVariantEpochsRef.current[instanceId] ?? 0) + 1;
      instanceVariantEpochsRef.current[instanceId] = nextEpoch;
      const spec = resolveSlide(interaction);
      if (nextComponentId !== prevComponentId) {
        const nextMap = { ...instanceVariantsRef.current, [instanceId]: nextComponentId };
        instanceVariantsRef.current = nextMap;
        setInstanceVariants(nextMap);
        applyVariantTransition(instanceId, prevComponentId, nextComponentId, spec);
        registerRevert?.(() => {
          if (instanceVariantEpochsRef.current[instanceId] !== nextEpoch) return;
          const restored = { ...instanceVariantsRef.current, [instanceId]: prevComponentId };
          instanceVariantsRef.current = restored;
          setInstanceVariants(restored);
          applyVariantTransition(instanceId, nextComponentId, prevComponentId, spec);
        });
      }
      return true;
    },
    [applyVariantTransition, doc, playedPage.children]
  );

  const next = useCallback(() => {
    if (overlaysRef.current.length > 0) return;
    goTo(deckStepIndex(frames, indexRef.current, 1));
  }, [frames, goTo]);
  const prev = useCallback(() => {
    if (overlaysRef.current.length > 0) return;
    goTo(deckStepIndex(frames, indexRef.current, -1));
  }, [frames, goTo]);
  const first = useCallback(() => {
    if (overlaysRef.current.length > 0) return;
    const at = deckEdgeIndex(frames, 1);
    goTo(at >= 0 ? at : 0);
  }, [frames, goTo]);
  const last = useCallback(() => {
    if (overlaysRef.current.length > 0) return;
    const at = deckEdgeIndex(frames, -1);
    goTo(at >= 0 ? at : frames.length - 1);
  }, [frames, goTo]);
  const handleEscape = useCallback(() => {
    const top = overlaysRef.current[overlaysRef.current.length - 1];
    if (top) {
      if (top.overlay.closeOn.includes("escape")) closeOverlay();
      return;
    }
    exit();
  }, [closeOverlay, exit]);

  const keys = useMemo<PresentationKeys>(
    () => ({ next, prev, first, last, exit: handleEscape }),
    [next, prev, first, last, handleEscape]
  );

  const selectPage = useCallback(
    (nextPageId: string) => {
      if (nextPageId === playedPage.id) return;
      const nextPage = doc.pages?.find((p) => p.id === nextPageId);
      if (!nextPage) return;
      settle();
      resetFlow();
      const laidOutNext = isLaidOut(nextPage.children ?? [])
        ? nextPage
        : { ...nextPage, children: relayoutDocumentTree(nextPage.children ?? []) };
      const nextFrames = presentationFrames(doc, laidOutNext);
      const nextAt = findPresentationSlideIndex(nextFrames, doc, null, laidOutNext);
      indexRef.current = nextAt;
      setIndex(nextAt);
      setPageId(nextPageId);
      onPageChange?.(nextPageId);
    },
    [doc, playedPage.id, resetFlow, settle, onPageChange]
  );

  const start = useCallback(() => {
    setPageId(null);
    resetFlow();
    const targetPage = page ?? getActivePage(doc);
    const list = presentationFrames(doc, targetPage);
    if (list.length === 0) {
      showHint(t("present.empty"));
      return;
    }
    const at = findPresentationSlideIndex(list, doc, primarySelectedId, targetPage);
    indexRef.current = at;
    setIndex(at);
    setActive(true);
  }, [doc, page, primarySelectedId, resetFlow, showHint]);

  const toggle = useCallback(() => {
    if (active) exit();
    else start();
  }, [active, exit, start]);

  const jumpToFrame = useCallback(
    (frameId: string, slide?: SlideSpec) => {
      if (busy.current) return false;
      const target = frames.findIndex((f) => f.id === frameId);
      if (target < 0 || target === indexRef.current) return false;
      const here = frames[indexRef.current];
      if (here) {
        const nextHistory = pushHistoryEntry(historyRef.current, here.id, slide);
        historyRef.current = nextHistory;
        setHistory(nextHistory);
      }
      overlaysRef.current = [];
      setOverlays([]);
      settleOverlay();
      goTo(target, slide, false);
      return true;
    },
    [frames, goTo, settleOverlay]
  );

  const back = useCallback(() => {
    if (busy.current) return false;
    const { entry, rest } = popHistoryEntry(historyRef.current);
    if (!entry) return false;
    const target = frames.findIndex((f) => f.id === entry.frameId);
    if (target < 0) return false;
    historyRef.current = rest;
    setHistory(rest);
    overlaysRef.current = [];
    setOverlays([]);
    settleOverlay();
    goTo(target, entry.slide, true);
    return true;
  }, [frames, goTo, settleOverlay]);

  const startAt = useCallback(
    (frameId: string, initialInteractions?: readonly Interaction[]) => {
      const targetPage = page ?? getActivePage(doc);
      const list = presentationFrames(doc, targetPage);
      let at = list.findIndex((f) => f.id === frameId);
      if (at < 0) return false;
      settle();
      resetFlow();
      setPageId(null);
      if (initialInteractions && initialInteractions.length > 0) {
        let openedOverlay: ActiveOverlay | null = null;
        let jumpedHistory: HistoryEntry | null = null;
        runInteractions(initialInteractions, "click", {
          openUrl: openLinkInNewTab,
          navigate: (destFrameId, slide) => {
            const destIdx = list.findIndex((f) => f.id === destFrameId);
            if (destIdx < 0 || destIdx === at) return false;
            jumpedHistory = { frameId: list[at].id, slide };
            at = destIdx;
            return true;
          },
          openOverlay: (ovId, interaction) => {
            if (!overlayFrameById(targetPage.children ?? [], ovId)) return false;
            openedOverlay = createActiveOverlay(
              ovId,
              interaction.overlay,
              extractSlideSpec(interaction),
              ++overlaySeqRef.current
            );
            return true;
          },
          swapOverlay: (ovId, interaction) => {
            if (!overlayFrameById(targetPage.children ?? [], ovId)) return false;
            openedOverlay = createActiveOverlay(
              ovId,
              openedOverlay ? { ...openedOverlay.overlay, ...interaction.overlay } : interaction.overlay,
              extractSlideSpec(interaction),
              ++overlaySeqRef.current
            );
            return true;
          }
        });
        if (jumpedHistory) {
          historyRef.current = [jumpedHistory];
          setHistory([jumpedHistory]);
        }
        const initialOverlay = openedOverlay as ActiveOverlay | null;
        if (initialOverlay) {
          overlaysRef.current = [initialOverlay];
          setOverlays([initialOverlay]);
          runOverlayClock(initialOverlay.id, "enter", resolveSlide(initialOverlay.slide));
        }
      }
      indexRef.current = at;
      setIndex(at);
      setActive(true);
      return true;
    },
    [doc, page, resetFlow, runOverlayClock, settle]
  );

  const transition = useMemo<PresentTransition>(
    () => ({ outgoing, progress, motion, onProgress }),
    [outgoing, progress, motion, onProgress]
  );

  return {
    active,
    index,
    total: frames.length,
    frame: frames[index] ?? null,
    page: playedPage,
    pages: deckPages,
    overlays,
    overlayTransition,
    instanceVariants,
    variantTransitions,
    transition,
    canPrev: deckStepIndex(frames, index, -1) >= 0,
    canNext: deckStepIndex(frames, index, 1) >= 0,
    keys,
    start,
    exit,
    toggle,
    selectPage,
    jumpToFrame,
    openOverlay,
    swapOverlay,
    closeOverlay,
    changeTo,
    back,
    startAt
  };
}
