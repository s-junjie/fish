import { useState, useRef, useCallback, useMemo } from "preact/hooks";
import { DesignDocument, DesignElement, Interaction, Page, SlideSpec } from "../../core/dsl/types";
import { presentationBackdrop } from "../../core/presentation/backdrop";
import { mergeStageAllElements, PresentationFrame } from "../../core/presentation/frames";
import { interactionTriggerOf } from "../../core/dsl/interactions";
import { BitmapCache } from "../../core/engine/bitmap-cache";
import type { RenderScene } from "../../core/engine/scene-graph";
import { runInteractions } from "../../core/prototype/engine";
import { ActiveOverlay } from "../../core/prototype/session";
import { PresentCanvasStage } from "./PresentCanvasStage";
import { isPointInteractive, type PresentStageHitTarget } from "./present-hit";
import { useElementSize } from "../hooks/useElementSize";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { openLinkInNewTab } from "../link-activation";
import { useDismiss } from "../hooks/useDismiss";
import { useWindowKeydown } from "../hooks/useWindowKeydown";
import { t } from "../../i18n";
import {
  PresentScaleMode,
  calculatePresentFit,
  presentClipInset,
  presentFrameBox,
  presentFrameSpan,
  unionPresentBox
} from "./presentScale";
import { OverlayTransition, PresentPageEntry, PresentTransition } from "./usePresentation";
import { firstListForTrigger, interactiveChainAt, usePrototypeTriggers } from "./usePrototypeTriggers";
import { matchSlides } from "../../core/presentation/morph";
import { morphSlide, slidePaint } from "../../core/presentation/animate";
import { flattenElements } from "../../core/geometry/tree-ops";
import { applyInstanceVariants, type VariantTransitionState } from "../../core/prototype/variant-change";
import { Maximize, Minimize, X } from "lucide-react";
import { PRESENT_VOID_BG, chromeClusterClass, chromeRoundClass } from "./presentChrome";
import { ScaleMenu } from "./ScaleMenu";
import { PageMenu } from "./PageMenu";
import { PresentHud } from "./PresentHud";
import { OverlayLayers, type OverlayStageRegistration } from "./OverlayLayers";
import { usePresentScroll } from "./usePresentScroll";
import { targetTriggersPressedState, useElementStateTransitions } from "./useElementStateTransitions";

interface PresentOverlayProps {
  frame: PresentationFrame | null;
  index: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  transition: PresentTransition;
  page: Page;
  pages: PresentPageEntry[];
  overlays: ActiveOverlay[];
  overlayTransition?: OverlayTransition | null;
  instanceVariants?: Readonly<Record<string, string>>;
  variantTransitions?: Readonly<Record<string, VariantTransitionState>>;
  docRef: { current: DesignDocument };
  canExit?: boolean;
  onExit: () => void;
  onNext: () => void;
  onPrev: () => void;
  onJumpToFrame: (frameId: string, slide?: SlideSpec) => boolean;
  onOpenOverlay: (frameId: string, interaction: Interaction) => boolean;
  onSwapOverlay?: (frameId: string, interaction: Interaction) => boolean;
  onCloseOverlay: (frameId?: string) => boolean;
  onChangeTo?: (
    interaction: Interaction,
    sourceElementId?: string,
    registerRevert?: (revert: () => void) => void
  ) => boolean;
  onBack: () => boolean;
  onSelectPage: (pageId: string) => void;
}

const AUTO_HIDE_DELAY_MS = 2500;
const CLICK_DRAG_THRESHOLD_PX = 6;

const BACK_ZONE = 0.3;

function hasMediaElement(elements: readonly DesignElement[]): boolean {
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.type === "html" || el.type === "video") return true;
    if ("children" in el && Array.isArray(el.children) && hasMediaElement(el.children)) return true;
  }
  return false;
}

export function PresentOverlay({
  frame,
  index,
  total,
  canPrev,
  canNext,
  transition,
  page,
  pages,
  overlays,
  overlayTransition = null,
  instanceVariants = {},
  variantTransitions = {},
  docRef,
  canExit = true,
  onExit,
  onNext,
  onPrev,
  onJumpToFrame,
  onOpenOverlay,
  onSwapOverlay,
  onCloseOverlay,
  onChangeTo,
  onBack,
  onSelectPage
}: PresentOverlayProps) {
  const screenRef = useRef<HTMLDivElement>(null);
  const sharedBitmapsRef = useRef<BitmapCache | null>(null);
  if (!sharedBitmapsRef.current) sharedBitmapsRef.current = new BitmapCache();
  const sharedBitmaps = sharedBitmapsRef.current;
  const mainStageContainerRef = useRef<HTMLDivElement | null>(null);
  const outStageElRef = useRef<HTMLDivElement | null>(null);
  const outSnapshotHostRef = useRef<HTMLDivElement | null>(null);
  const outSnapshotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevOutgoingRef = useRef<PresentationFrame | null>(null);
  const useOutSnapshotRef = useRef(false);
  const inStageElRef = useRef<HTMLDivElement | null>(null);
  const mainStageSceneRef = useRef<RenderScene | null>(null);
  const overlayStagesRef = useRef<Map<string, OverlayStageRegistration>>(new Map());
  const scaleButtonRef = useRef<HTMLButtonElement>(null);
  const scaleMenuRef = useRef<HTMLDivElement>(null);
  const pageButtonRef = useRef<HTMLButtonElement>(null);
  const pageMenuRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);
  const [size, sizeHost] = useElementSize<HTMLDivElement>();

  const [scaleMode, setScaleMode] = useState<PresentScaleMode>("responsive");
  const [scaleMenuOpen, setScaleMenuOpen] = useState(false);
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [uiVisible, setUiVisible] = useState(true);
  const [pointerCursor, setPointerCursor] = useState(false);

  const [touch] = useState(
    () => typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false
  );
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const pageElements = useMemo(
    () =>
      applyInstanceVariants(
        flattenElements(page.children ?? []),
        instanceVariants,
        docRef.current,
        variantTransitions
      ),
    [page, instanceVariants, docRef, variantTransitions]
  );

  const scaleMenuHost = useDismiss(() => setScaleMenuOpen(false), scaleMenuRef, scaleButtonRef);
  const pageMenuHost = useDismiss(() => setPageMenuOpen(false), pageMenuRef, pageButtonRef);

  const fullscreenHost = useRefEffect<HTMLDivElement>(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      sharedBitmaps.clear();
    };
  });

  const resetAutoHide = useCallback(() => {
    setUiVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (!scaleMenuOpen && !pageMenuOpen) {
      hideTimerRef.current = window.setTimeout(() => {
        setUiVisible(false);
      }, AUTO_HIDE_DELAY_MS);
    }
  }, [scaleMenuOpen, pageMenuOpen]);

  const autoHideHost = useRefEffect<HTMLDivElement>(
    () => {
      resetAutoHide();
      return () => {
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
        }
      };
    },
    [scaleMenuOpen, pageMenuOpen]
  );

  const canFullscreen =
    typeof document !== "undefined" && typeof document.documentElement.requestFullscreen === "function";

  const toggleFullscreen = useCallback(() => {
    const root = document.documentElement;
    if (!document.fullscreenElement) {
      const request = root.requestFullscreen?.();
      if (request && typeof request.catch === "function") request.catch(() => { });
      return;
    }
    const exit = document.exitFullscreen?.();
    if (exit && typeof exit.catch === "function") exit.catch(() => { });
  }, []);

  const handleExit = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { });
    }
    onExit();
  }, [onExit]);

  const stageVideoHost = useRefEffect<HTMLDivElement>(
    (stageEl) => {
      mainStageContainerRef.current = stageEl;
      const videos = stageEl.querySelectorAll("video");
      videos.forEach((v) => {
        const vid = v.getAttribute("data-video-id");
        const el = pageElements.find((e) => e.id === vid) as any;
        if (el && el.type === "video" && el.autoplay) {
          v.currentTime = 0;
          v.play().catch(() => { });
        }
      });
    },
    [index, frame, pageElements]
  );

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as any).keyCode === 229) return;
    resetAutoHide();
    if (!e.metaKey && !e.ctrlKey) {
      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        toggleFullscreen();
      }
    }
  };
  const keyHost = useWindowKeydown(handleKeyDown, [resetAutoHide, toggleFullscreen]);

  const viewport = {
    width: size.width || (typeof window !== "undefined" ? window.innerWidth : 0),
    height: size.height || (typeof window !== "undefined" ? window.innerHeight : 0)
  };

  const resolved = transition.motion;

  const morphPair = useMemo(() => {
    const previous = transition.outgoing?.elements[0];
    const target = frame?.elements[0];
    if (resolved?.transition !== "morph" || !previous || !target) return null;
    return { previous, target, match: matchSlides(previous, target) };
  }, [transition.outgoing, frame, resolved?.transition]);

  const incoming = useMemo<DesignElement[] | null>(() => {
    if (!morphPair) return null;
    return [morphSlide(morphPair.previous, morphPair.target, morphPair.match, transition.progress)];
  }, [morphPair, transition.progress]);

  const stageAllElements = useMemo(
    () => mergeStageAllElements(pageElements, incoming ?? frame?.elements ?? []),
    [pageElements, incoming, frame?.elements]
  );

  const baseElements = useMemo(
    () =>
      applyInstanceVariants(
        incoming ?? frame?.elements ?? [],
        instanceVariants,
        docRef.current,
        variantTransitions
      ),
    [incoming, frame?.elements, instanceVariants, docRef, variantTransitions]
  );

  const fit = calculatePresentFit(frame?.bounds ?? null, viewport, scaleMode);
  const fitOut = calculatePresentFit(transition.outgoing?.bounds ?? null, viewport, scaleMode);

  const travel = presentFrameSpan(frame?.bounds ?? null, fit, viewport);

  const paint = slidePaint(
    resolved?.transition ?? "none",
    resolved?.direction ?? "right",
    transition.progress,
    travel.width,
    travel.height,
    resolved?.reversed ?? false
  );

  const {
    slideY: scrollY,
    elements: scrolledElements,
    queueWheel,
    scrollTo
  } = usePresentScroll({
    elements: baseElements,
    doc: docRef.current,
    frame,
    fit,
    paint,
    viewport,
    resetKey: `${index}:${frame?.id ?? ""}`
  });

  const edgeTransition = resolved?.transition === "push" || resolved?.transition === "slide";
  const clipBox = (() => {
    if (!edgeTransition || !paint.drawOutgoing) return null;
    const inBox = presentFrameBox(frame?.bounds ?? null, fit, scrollY);
    const outBox = presentFrameBox(transition.outgoing?.bounds ?? null, fitOut, 0);
    return inBox && outBox ? unionPresentBox(inBox, outBox) : inBox ?? outBox;
  })();
  const stageClip = clipBox ? { clipPath: presentClipInset(clipBox, viewport) } : undefined;

  const selectScale = (mode: PresentScaleMode) => {
    setScaleMode(mode);
    setScaleMenuOpen(false);
  };

  const prototypeHost = useMemo(
    () => ({
      navigate: onJumpToFrame,
      openOverlay: onOpenOverlay,
      swapOverlay: onSwapOverlay ?? onOpenOverlay,
      closeOverlay: onCloseOverlay,
      changeTo: onChangeTo,
      back: onBack,
      scrollTo,
      openUrl: openLinkInNewTab
    }),
    [onJumpToFrame, onOpenOverlay, onSwapOverlay, onCloseOverlay, onChangeTo, onBack, scrollTo]
  );

  const baseMainPan = useMemo(
    () => (fit ? { x: fit.pan.x, y: fit.pan.y - scrollY } : { x: 0, y: 0 }),
    [fit?.pan.x, fit?.pan.y, scrollY]
  );
  const baseOutPan = useMemo(
    () => (fitOut ? { x: fitOut.pan.x, y: fitOut.pan.y } : { x: 0, y: 0 }),
    [fitOut?.pan.x, fitOut?.pan.y]
  );
  const mainPan = { x: baseMainPan.x + paint.inShift.x, y: baseMainPan.y + paint.inShift.y };
  const mainZoom = fit?.zoom ?? 1;
  const mainPanRef = useRef(mainPan);
  mainPanRef.current = mainPan;
  const mainZoomRef = useRef(mainZoom);
  mainZoomRef.current = mainZoom;
  const animConfigRef = useRef({ motion: resolved, travel, baseMainPan });
  animConfigRef.current = { motion: resolved, travel, baseMainPan };

  const transitionAnimHost = useRefEffect<HTMLDivElement>(() => {
    if (!transition.onProgress || !transition.outgoing || !resolved || resolved.transition === "morph") return;
    return transition.onProgress((p) => {
      const cfg = animConfigRef.current;
      if (!cfg.motion) return;
      const nextPaint = slidePaint(
        cfg.motion.transition,
        cfg.motion.direction,
        p,
        cfg.travel.width,
        cfg.travel.height,
        cfg.motion.reversed
      );
      const outEl = useOutSnapshotRef.current ? outSnapshotHostRef.current : outStageElRef.current;
      if (outEl) {
        outEl.style.transform = `translate3d(${nextPaint.outShift.x}px, ${nextPaint.outShift.y}px, 0)`;
        outEl.style.opacity = String(nextPaint.outOpacity);
      }
      const inEl = inStageElRef.current;
      if (inEl) {
        inEl.style.transform = `translate3d(${nextPaint.inShift.x}px, ${nextPaint.inShift.y}px, 0)`;
        inEl.style.opacity = String(nextPaint.inOpacity);
      }
      mainPanRef.current = {
        x: cfg.baseMainPan.x + nextPaint.inShift.x,
        y: cfg.baseMainPan.y + nextPaint.inShift.y
      };
    });
  }, [transition.onProgress, transition.outgoing, resolved]);

  const mainStageHost = useMemo(
    () =>
      mergeRefs(stageVideoHost, (el: HTMLDivElement | null) => {
        inStageElRef.current = el;
      }),
    [stageVideoHost]
  );

  const handleOverlayStageUpdate = useCallback((reg: OverlayStageRegistration) => {
    const prev = overlayStagesRef.current.get(reg.id);
    overlayStagesRef.current.set(reg.id, {
      id: reg.id,
      frameId: reg.frameId,
      scene: reg.scene ?? prev?.scene ?? null,
      container: reg.container ?? prev?.container ?? null,
      pan: reg.pan,
      zoom: reg.zoom
    });
  }, []);

  const getStages = useCallback((): PresentStageHitTarget[] => {
    const list: PresentStageHitTarget[] = [
      {
        kind: "main",
        frameId: frame?.id ?? null,
        scene: mainStageSceneRef.current,
        container: mainStageContainerRef.current,
        pan: mainPanRef.current,
        zoom: mainZoomRef.current
      }
    ];
    for (const ov of overlays) {
      const reg = overlayStagesRef.current.get(ov.id);
      if (reg) {
        list.push({
          kind: "overlay",
          frameId: ov.frameId,
          scene: reg.scene,
          container: reg.container,
          pan: reg.pan,
          zoom: reg.zoom
        });
      }
    }
    return list;
  }, [frame?.id, overlays]);

  const triggers = usePrototypeTriggers({
    host: prototypeHost,
    frameId: frame?.id ?? null,
    pageId: page.id,
    overlays,
    settled: transition.outgoing === null && overlayTransition === null,
    touch,
    docRef,
    getStages
  });

  const { applyStates, applyNodeState, host: statesHost } = useElementStateTransitions({
    elements: stageAllElements,
    doc: docRef.current,
    resetKey: `${page.id}:${index}:${frame?.id ?? ""}`,
    holdReset: transition.outgoing !== null,
    getStages
  });

  const rootHost = useMemo(() => mergeRefs(fullscreenHost, autoHideHost, keyHost), [fullscreenHost, autoHideHost, keyHost]);
  const screenHost = useMemo(
    () =>
      mergeRefs(triggers.stageHost, statesHost, sizeHost, (el: HTMLDivElement | null) => {
        screenRef.current = el;
      }),
    [triggers.stageHost, statesHost, sizeHost]
  );
  const gestureStageHost = useMemo(
    () => mergeRefs(triggers.gestureHost, transitionAnimHost),
    [triggers.gestureHost, transitionAnimHost]
  );

  const renderedElements = useMemo(() => applyStates(scrolledElements), [applyStates, scrolledElements]);
  const renderedAllElements = useMemo(() => applyStates(stageAllElements), [applyStates, stageAllElements]);
  if (transition.outgoing !== prevOutgoingRef.current) {
    prevOutgoingRef.current = transition.outgoing;
    if (transition.outgoing && !hasMediaElement(transition.outgoing.elements)) {
      const mainCanvas = mainStageContainerRef.current?.querySelector<HTMLCanvasElement>(
        'canvas[data-canvas-stage="true"]'
      );
      const snapCanvas = outSnapshotCanvasRef.current;
      if (mainCanvas && snapCanvas && mainCanvas.width > 0 && mainCanvas.height > 0) {
        if (snapCanvas.width !== mainCanvas.width) snapCanvas.width = mainCanvas.width;
        if (snapCanvas.height !== mainCanvas.height) snapCanvas.height = mainCanvas.height;
        const sctx = snapCanvas.getContext("2d");
        if (sctx) {
          sctx.setTransform(1, 0, 0, 1, 0, 0);
          sctx.clearRect(0, 0, snapCanvas.width, snapCanvas.height);
          sctx.drawImage(mainCanvas, 0, 0);
          useOutSnapshotRef.current = true;
        } else {
          useOutSnapshotRef.current = false;
        }
      } else {
        useOutSnapshotRef.current = false;
      }
    } else {
      useOutSnapshotRef.current = false;
    }
  }
  const useOutSnapshot = useOutSnapshotRef.current && Boolean(transition.outgoing) && paint.drawOutgoing;

  const outgoingElements = useMemo(
    () =>
      transition.outgoing && !useOutSnapshot
        ? applyStates(
            applyInstanceVariants(
              transition.outgoing.elements,
              instanceVariants,
              docRef.current,
              variantTransitions
            )
          )
        : null,
    [transition.outgoing, useOutSnapshot, applyStates, instanceVariants, docRef, variantTransitions]
  );
  const outStageStyle = {
    transform: `translate3d(${paint.outShift.x}px, ${paint.outShift.y}px, 0)`,
    willChange: "transform, opacity"
  };
  const inStageStyle = {
    transform: `translate3d(${paint.inShift.x}px, ${paint.inShift.y}px, 0)`,
    willChange: "transform, opacity"
  };

  const presentationBg = presentationBackdrop(page, docRef.current);

  return (
    <div
      ref={rootHost}
      data-present-overlay="true"
      role="dialog"
      aria-modal="true"
      aria-label={t("present.title")}
      style={{ backgroundColor: presentationBg ?? PRESENT_VOID_BG }}
      className={`fixed inset-0 z-[100] select-none overflow-hidden text-ink ${!uiVisible ? "cursor-none" : pointerCursor ? "cursor-pointer" : "cursor-default"
        }`}
      onMouseMove={resetAutoHide}
      onPointerMove={(e: any) => {
        triggers.handlePointerMove(e);
        if (typeof e.clientX === "number" && typeof e.clientY === "number") {
          const next = isPointInteractive(getStages(), e.clientX, e.clientY, docRef.current);
          setPointerCursor((prev) => (prev === next ? prev : next));
        }
      }}
      onPointerLeave={() => {
        setPointerCursor(false);
        triggers.handlePointerLeave();
      }}
      onPointerCancel={triggers.clearPressConsumed}
      onPointerDown={(e: any) => {
        resetAutoHide();
        if (typeof e.clientX === "number" && typeof e.clientY === "number") {
          pointerDownPos.current = { x: e.clientX, y: e.clientY };
        }
        triggers.handlePointerDown(e);
      }}
      onClick={(e: any) => {
        resetAutoHide();
        const down = pointerDownPos.current;
        pointerDownPos.current = null;
        if (triggers.consumePressClick()) {
          return;
        }
        if (down && typeof e.clientX === "number" && typeof e.clientY === "number" && e.detail > 0) {
          if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_DRAG_THRESHOLD_PX) return;
        }
        if (scaleMenuOpen || pageMenuOpen) {
          setScaleMenuOpen(false);
          setPageMenuOpen(false);
          return;
        }
        const resolvedClick = triggers.resolveChain(e).find((item) =>
          item.list.some((it) => interactionTriggerOf(it) === "click")
        );
        if (
          resolvedClick &&
          runInteractions(resolvedClick.list, "click", prototypeHost, {
            sourceElementId: resolvedClick.id || undefined
          })
        ) {
          return;
        }
        const clickMatch = firstListForTrigger(interactiveChainAt(e.target), "click");
        if (
          clickMatch &&
          runInteractions(clickMatch.list, "click", prototypeHost, {
            sourceElementId: clickMatch.element.getAttribute("data-element-id") ?? undefined
          })
        ) {
          return;
        }
        const topOverlay = overlays[overlays.length - 1];
        if (topOverlay) {
          const target = e.target as HTMLElement | null;
          if (!target?.closest("[data-present-overlay-stage]") && topOverlay.overlay.closeOn.includes("outside")) {
            onCloseOverlay();
          }
          return;
        }
        if (!touch) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.closest('video, iframe, [data-element-states~="pressed"]') ||
            targetTriggersPressedState(target, screenRef.current))
        ) {
          return;
        }
        if (typeof e.clientX === "number" && e.clientX < window.innerWidth * BACK_ZONE) {
          onPrev();
          return;
        }
        onNext();
      }}
      onWheel={(e: any) => {
        resetAutoHide();

        const target = e.target as HTMLElement | null;
        if (target && target.closest("video, iframe")) {
          return;
        }

        e.preventDefault();
        queueWheel(e.deltaX, e.deltaY, e.clientX, e.clientY);
      }}
    >
      <div ref={screenHost} className="absolute inset-0">
        <div ref={gestureStageHost} className="absolute inset-0" style={stageClip}>
          <div
            ref={outSnapshotHostRef}
            data-present-outgoing={useOutSnapshot ? "active" : "idle"}
            className="absolute inset-0 h-full w-full pointer-events-none overflow-hidden"
            style={
              useOutSnapshot
                ? {
                    opacity: paint.outOpacity,
                    zIndex: paint.outAbove ? 2 : 0,
                    ...outStageStyle
                  }
                : { visibility: "hidden", zIndex: -1 }
            }
          >
            <canvas ref={outSnapshotCanvasRef} className="absolute inset-0 w-full h-full block" />
          </div>
          {!useOutSnapshot && outgoingElements && fitOut && paint.drawOutgoing && (
            <PresentCanvasStage
              elements={outgoingElements}
              doc={docRef.current}
              docRef={docRef}
              pan={baseOutPan}
              zoom={fitOut.zoom}
              opacity={paint.outOpacity}
              zIndex={paint.outAbove ? 2 : 0}
              stageAttr="outgoing"
              style={outStageStyle}
              sharedBitmaps={sharedBitmaps}
              applyNodeState={applyNodeState}
              onStageRef={(el) => {
                outStageElRef.current = el;
              }}
            />
          )}

          {frame && fit && (
            <PresentCanvasStage
              elements={renderedElements}
              doc={docRef.current}
              docRef={docRef}
              pan={baseMainPan}
              zoom={mainZoom}
              opacity={paint.inOpacity}
              zIndex={1}
              stageAttr="true"
              style={inStageStyle}
              isGesturing={Boolean(morphPair)}
              sharedBitmaps={sharedBitmaps}
              applyNodeState={applyNodeState}
              onStageRef={mainStageHost}
              onSceneReady={(scene) => {
                mainStageSceneRef.current = scene;
              }}
            />
          )}
        </div>

        <OverlayLayers
          overlays={overlays}
          overlayTransition={overlayTransition}
          page={page}
          frame={frame}
          fit={fit}
          scrollY={scrollY}
          viewport={viewport}
          docRef={docRef}
          pageElements={renderedAllElements}
          instanceVariants={instanceVariants}
          variantTransitions={variantTransitions}
          sharedBitmaps={sharedBitmaps}
          applyStates={applyStates}
          applyNodeState={applyNodeState}
          onOverlayStageUpdate={handleOverlayStageUpdate}
        />
      </div>

      <div
        className={chromeClusterClass("top-left", uiVisible)}
        onClick={(e: MouseEvent) => e.stopPropagation()}
      >
        {canExit && (
          <button
            type="button"
            data-present-exit="true"
            aria-label={t("present.exit")}
            title={`${t("present.exit")} (Esc)`}
            className={chromeRoundClass(touch)}
            onClick={handleExit}
          >
            <X size={14} />
          </button>
        )}

        <PageMenu
          page={page}
          pages={pages}
          open={pageMenuOpen}
          onOpenChange={setPageMenuOpen}
          onSelectPage={onSelectPage}
          buttonRef={pageButtonRef}
          menuRef={pageMenuHost}
          touch={touch}
        />
      </div>

      <div
        className={chromeClusterClass("top-right", uiVisible)}
        onClick={(e: MouseEvent) => e.stopPropagation()}
      >
        <ScaleMenu
          mode={scaleMode}
          open={scaleMenuOpen}
          onOpenChange={setScaleMenuOpen}
          onSelect={selectScale}
          buttonRef={scaleButtonRef}
          menuRef={scaleMenuHost}
          touch={touch}
        />

        {canFullscreen && (
          <button
            type="button"
            data-testid="present-fullscreen-toggle"
            aria-label={isFullscreen ? t("present.exitFullscreen") : t("present.fullscreen")}
            title={isFullscreen ? `${t("present.exitFullscreen")} (F)` : `${t("present.fullscreen")} (F)`}
            className={chromeRoundClass(touch)}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
          </button>
        )}
      </div>

      <PresentHud
        index={index}
        total={total}
        canPrev={canPrev}
        canNext={canNext}
        visible={uiVisible}
        touch={touch}
        onPrev={onPrev}
        onNext={onNext}
      />
    </div>
  );
}
