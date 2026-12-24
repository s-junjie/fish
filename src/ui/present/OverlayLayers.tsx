import { useMemo } from "preact/hooks";
import { DesignDocument, DesignElement, OverlayPosition, Page } from "../../core/dsl/types";
import { relayoutDocumentTree } from "../../core/compile";
import { elementRotatedAABB } from "../../core/geometry/element-bounds";
import { resizeElementWithConstraints } from "../../core/geometry/constraints";
import { withAxisMode } from "../../core/geometry/resolve-axis";
import { instanceSizeResolver } from "../../core/interactions/instance-resolve";
import { PresentationFrame, overlayFrameById } from "../../core/presentation/frames";
import { ActiveOverlay } from "../../core/prototype/session";
import { overlayPaint } from "../../core/presentation/animate";
import { applyInstanceVariants, type VariantTransitionState } from "../../core/prototype/variant-change";
import type { BitmapCache } from "../../core/engine/bitmap-cache";
import type { RenderScene } from "../../core/engine/scene-graph";
import type { PresentFitResult, PresentViewport } from "./presentScale";
import type { OverlayTransition } from "./usePresentation";
import { PresentCanvasStage } from "./PresentCanvasStage";

function overlayPositionClass(position: OverlayPosition): string {
  switch (position) {
    case "top-left":
      return "items-start justify-start";
    case "top-center":
      return "items-start justify-center";
    case "top-right":
      return "items-start justify-end";
    case "bottom-left":
      return "items-end justify-start";
    case "bottom-center":
      return "items-end justify-center";
    case "bottom-right":
      return "items-end justify-end";
    case "left":
      return "items-center justify-start";
    case "right":
      return "items-center justify-end";
    case "center":
    default:
      return "items-center justify-center";
  }
}

export interface OverlayStageRegistration {
  id: string;
  frameId: string;
  scene: RenderScene | null;
  container: HTMLElement | null;
  pan: { x: number; y: number };
  zoom: number;
}

export interface OverlayLayersProps {
  overlays: ActiveOverlay[];
  overlayTransition: OverlayTransition | null;
  page: Page;
  frame: PresentationFrame | null;
  fit: PresentFitResult | null;
  scrollY: number;
  viewport: PresentViewport;
  docRef: { current: DesignDocument };
  pageElements: DesignElement[];
  instanceVariants: Readonly<Record<string, string>>;
  variantTransitions: Readonly<Record<string, VariantTransitionState>>;
  sharedBitmaps?: BitmapCache | null;
  applyStates?: (els: DesignElement[]) => DesignElement[];
  applyNodeState?: (el: DesignElement) => DesignElement;
  onOverlayStageUpdate?: (reg: OverlayStageRegistration) => void;
}

export function OverlayLayers({
  overlays,
  overlayTransition,
  page,
  frame,
  fit,
  scrollY,
  viewport,
  docRef,
  instanceVariants,
  variantTransitions,
  sharedBitmaps,
  applyStates,
  applyNodeState,
  onOverlayStageUpdate
}: OverlayLayersProps) {
  const zoom = fit?.zoom ?? 1;

  return (
    <>
      {overlays.map((entry, idx) => (
        <OverlayLayerItem
          key={entry.id}
          entry={entry}
          idx={idx}
          overlayTransition={overlayTransition?.overlayId === entry.id ? overlayTransition : null}
          page={page}
          frame={frame}
          fit={fit}
          scrollY={scrollY}
          viewport={viewport}
          zoom={zoom}
          docRef={docRef}
          instanceVariants={instanceVariants}
          variantTransitions={variantTransitions}
          sharedBitmaps={sharedBitmaps}
          applyStates={applyStates}
          applyNodeState={applyNodeState}
          onOverlayStageUpdate={onOverlayStageUpdate}
        />
      ))}
    </>
  );
}

function OverlayLayerItem({
  entry,
  idx,
  overlayTransition,
  page,
  frame,
  fit,
  scrollY,
  viewport,
  zoom,
  docRef,
  instanceVariants,
  variantTransitions,
  sharedBitmaps,
  applyStates,
  applyNodeState,
  onOverlayStageUpdate
}: {
  entry: ActiveOverlay;
  idx: number;
  overlayTransition: OverlayTransition | null;
  page: Page;
  frame: PresentationFrame | null;
  fit: PresentFitResult | null;
  scrollY: number;
  viewport: PresentViewport;
  zoom: number;
  docRef: { current: DesignDocument };
  instanceVariants: Readonly<Record<string, string>>;
  variantTransitions: Readonly<Record<string, VariantTransitionState>>;
  sharedBitmaps?: BitmapCache | null;
  applyStates?: (els: DesignElement[]) => DesignElement[];
  applyNodeState?: (el: DesignElement) => DesignElement;
  onOverlayStageUpdate?: (reg: OverlayStageRegistration) => void;
}) {
  const ovFrame = useMemo(() => overlayFrameById(page.children ?? [], entry.frameId), [page.children, entry.frameId]);
  const customW =
    entry.overlay.position === "custom" &&
    typeof entry.overlay.width === "number" &&
    Number.isFinite(entry.overlay.width) &&
    entry.overlay.width > 0
      ? entry.overlay.width
      : null;
  const customH =
    entry.overlay.position === "custom" &&
    typeof entry.overlay.height === "number" &&
    Number.isFinite(entry.overlay.height) &&
    entry.overlay.height > 0
      ? entry.overlay.height
      : null;

  const { stageElements, stageBounds } = useMemo(() => {
    if (!ovFrame) return { stageElements: [] as DesignElement[], stageBounds: { x: 0, y: 0, width: 1, height: 1 } };
    const targetW = customW ?? ovFrame.bounds.width;
    const targetH = customH ?? ovFrame.bounds.height;
    const hasCustomSize = targetW !== ovFrame.bounds.width || targetH !== ovFrame.bounds.height;
    const elements =
      hasCustomSize && ovFrame.elements[0]
        ? relayoutDocumentTree(
            [
              withAxisMode(
                withAxisMode(
                  resizeElementWithConstraints(ovFrame.elements[0], { width: targetW, height: targetH }),
                  "width",
                  "fixed"
                ),
                "height",
                "fixed"
              )
            ],
            instanceSizeResolver(docRef.current)
          )
        : ovFrame.elements;
    const bounds = hasCustomSize && elements[0] ? elementRotatedAABB(elements[0]) : ovFrame.bounds;
    return { stageElements: elements, stageBounds: bounds };
  }, [ovFrame, customW, customH, docRef]);

  const rendered = useMemo(
    () =>
      (applyStates ?? ((els) => els))(
        applyInstanceVariants(stageElements, instanceVariants, docRef.current, variantTransitions)
      ),
    [applyStates, stageElements, instanceVariants, docRef, variantTransitions]
  );

  const bleed = useMemo(() => overlayEffectBleedPx(rendered[0], zoom), [rendered, zoom]);
  const pan = useMemo(
    () => ({ x: -stageBounds.x * zoom + bleed, y: -stageBounds.y * zoom + bleed }),
    [stageBounds.x, stageBounds.y, zoom, bleed]
  );

  if (!ovFrame) return null;
  const w = Math.max(1, Math.round(stageBounds.width * zoom));
  const h = Math.max(1, Math.round(stageBounds.height * zoom));
  const canvasW = w + bleed * 2;
  const canvasH = h + bleed * 2;
  const dimmed = entry.overlay.backdrop === "dim";
  const isAnimating = overlayTransition !== null;
  const op = isAnimating
    ? overlayPaint(
        overlayTransition.motion.transition,
        overlayTransition.motion.direction,
        entry.overlay.position,
        overlayTransition.phase === "enter" ? overlayTransition.progress : 1 - overlayTransition.progress,
        w,
        h,
        viewport.width,
        viewport.height
      )
    : null;
  const stageTransform =
    op && (op.shift.x !== 0 || op.shift.y !== 0 || op.scale !== 1)
      ? `translate3d(${op.shift.x}px, ${op.shift.y}px, 0) scale(${op.scale})`
      : undefined;
  const exiting = isAnimating && overlayTransition.phase === "exit";
  const isCustom = entry.overlay.position === "custom" && Boolean(frame && fit);
  const customLeft =
    isCustom && frame && fit ? Math.round(fit.pan.x + (frame.bounds.x + (entry.overlay.x ?? 0)) * fit.zoom) : 0;
  const customTop =
    isCustom && frame && fit
      ? Math.round(fit.pan.y - scrollY + (frame.bounds.y + (entry.overlay.y ?? 0)) * fit.zoom)
      : 0;
  const stageStyle =
    isCustom || op || bleed > 0
      ? {
          ...(isCustom
            ? {
                position: "fixed" as const,
                left: `${customLeft}px`,
                top: `${customTop}px`,
                width: `${w}px`,
                height: `${h}px`
              }
            : bleed > 0
              ? {
                  position: "relative" as const,
                  width: `${w}px`,
                  height: `${h}px`
                }
              : {}),
          ...(op ? { opacity: op.opacity, ...(stageTransform ? { transform: stageTransform, willChange: "transform, opacity" } : { willChange: "opacity" }) } : {})
        }
      : undefined;
  const canvasStyle =
    bleed > 0
      ? {
          position: "absolute" as const,
          left: `${-bleed}px`,
          top: `${-bleed}px`,
          pointerEvents: "none" as const
        }
      : undefined;

  return (
    <div
      data-present-overlay-backdrop={entry.frameId}
      style={{
        zIndex: 10 + idx,
        ...(op && dimmed ? { backgroundColor: `rgb(0 0 0 / ${(0.5 * op.backdropOpacity).toFixed(3)})` } : {})
      }}
      className={`fixed inset-0 ${isCustom ? "" : `flex ${overlayPositionClass(entry.overlay.position)}`} ${
        exiting ? "pointer-events-none" : ""
      } ${!op && dimmed ? "bg-black/50" : !dimmed ? "bg-transparent" : ""}`.trim()}
    >
      <div
        data-present-overlay-stage={entry.frameId}
        style={stageStyle}
        className={isCustom ? undefined : "max-h-full max-w-full"}
      >
        <PresentCanvasStage
          elements={rendered}
          doc={docRef.current}
          docRef={docRef}
          pan={pan}
          zoom={zoom}
          width={canvasW}
          height={canvasH}
          style={canvasStyle}
          className={isCustom || bleed > 0 ? "block" : "block max-h-screen max-w-screen"}
          sharedBitmaps={sharedBitmaps}
          applyNodeState={applyNodeState}
          onStageRef={(container) =>
            onOverlayStageUpdate?.({ id: entry.id, frameId: entry.frameId, scene: null, container, pan, zoom })
          }
          onSceneReady={(scene) =>
            onOverlayStageUpdate?.({ id: entry.id, frameId: entry.frameId, scene, container: null, pan, zoom })
          }
        />
      </div>
    </div>
  );
}

function overlayEffectBleedPx(el: DesignElement | undefined, zoom: number): number {
  if (!el || zoom <= 0) return 0;
  let worldPad = 0;
  for (const ef of el.effects ?? []) {
    if (!ef || ef.enabled === false) continue;
    if (ef.type === "drop-shadow") {
      const blur = Number((ef as { blur?: number }).blur) || 0;
      const spread = Number((ef as { spread?: number }).spread) || 0;
      const ox = Math.abs(Number((ef as { offset?: { x?: number } }).offset?.x) || 0);
      const oy = Math.abs(Number((ef as { offset?: { y?: number } }).offset?.y) || 0);
      const reach = Math.max(ox, oy) + blur * 2 + Math.max(0, spread) + 4;
      if (reach > worldPad) worldPad = reach;
    } else if (ef.type === "layer-blur") {
      const blur = Number((ef as { blur?: number }).blur) || 0;
      const reach = blur * 2.5 + 4;
      if (reach > worldPad) worldPad = reach;
    } else if (ef.type === "tear") {
      const scale = Number((ef as { scale?: number }).scale) || 12;
      const reach = Math.max(16, scale * 2);
      if (reach > worldPad) worldPad = reach;
    }
  }
  for (const s of ((el as { strokes?: Array<{ enabled?: boolean; width?: number; align?: string }> }).strokes ?? [])) {
    if (!s || s.enabled === false) continue;
    const sw = typeof s.width === "number" ? s.width : 0;
    const out = s.align === "outside" ? sw : s.align === "center" ? sw * 0.5 : 0;
    if (out + 2 > worldPad) worldPad = out + 2;
  }
  return worldPad > 0 ? Math.min(256, Math.ceil(worldPad * zoom)) : 0;
}
