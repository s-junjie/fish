import { DesignDocument, DesignElement, OverlayPosition, Page } from "../../core/dsl/types";
import { relayoutDocumentTree } from "../../core/compile";
import { elementRotatedAABB } from "../../core/geometry/element-bounds";
import { resizeElementWithConstraints } from "../../core/geometry/constraints";
import { withAxisMode } from "../../core/geometry/resolve-axis";
import { instanceSizeResolver } from "../../core/interactions/instance-resolve";
import { PresentationFrame, mergeStageAllElements, overlayFrameById } from "../../core/presentation/frames";
import { ActiveOverlay } from "../../core/prototype/session";
import { overlayPaint } from "../../core/presentation/animate";
import { applyInstanceVariants, type VariantTransitionState } from "../../core/prototype/variant-change";
import { DocumentStage } from "../canvas/DocumentStage";
import type { PresentFitResult, PresentViewport } from "./presentScale";
import type { OverlayTransition } from "./usePresentation";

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
      return "items-center justify-center p-6";
  }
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
  applyStates?: (els: DesignElement[]) => DesignElement[];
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
  pageElements,
  instanceVariants,
  variantTransitions,
  applyStates
}: OverlayLayersProps) {
  const zoom = fit?.zoom ?? 1;

  return (
    <>
      {overlays.map((entry, idx) => {
        const ovFrame = overlayFrameById(page.children ?? [], entry.frameId);
        if (!ovFrame) return null;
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
        const targetW = customW ?? ovFrame.bounds.width;
        const targetH = customH ?? ovFrame.bounds.height;
        const hasCustomSize = targetW !== ovFrame.bounds.width || targetH !== ovFrame.bounds.height;
        const stageElements =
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
        const stageBounds = hasCustomSize && stageElements[0] ? elementRotatedAABB(stageElements[0]) : ovFrame.bounds;
        const w = Math.max(1, Math.round(stageBounds.width * zoom));
        const h = Math.max(1, Math.round(stageBounds.height * zoom));
        const dimmed = entry.overlay.backdrop === "dim";
        const isAnimating = overlayTransition?.overlayId === entry.id;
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
          isCustom || op
            ? {
                ...(isCustom
                  ? {
                      position: "fixed" as const,
                      left: `${customLeft}px`,
                      top: `${customTop}px`,
                      width: `${w}px`,
                      height: `${h}px`
                    }
                  : {}),
                ...(op ? { opacity: op.opacity, ...(stageTransform ? { transform: stageTransform } : {}) } : {})
              }
            : undefined;
        return (
          <div
            key={entry.id}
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
              className={isCustom ? "shadow-modal" : "max-h-full max-w-full shadow-modal"}
            >
              <svg
                width={w}
                height={h}
                viewBox={`${stageBounds.x} ${stageBounds.y} ${stageBounds.width} ${stageBounds.height}`}
                preserveAspectRatio="xMidYMid meet"
                className={isCustom ? "block" : "block max-h-screen max-w-screen"}
              >
                <DocumentStage
                  elements={(applyStates ?? ((els) => els))(
                    applyInstanceVariants(
                      stageElements,
                      instanceVariants,
                      docRef.current,
                      variantTransitions
                    )
                  )}
                  allElements={mergeStageAllElements(pageElements, stageElements)}
                  docRef={docRef}
                  zoom={zoom}
                  viewportBox={null}
                  assets={docRef.current.assets}
                  applyRuntimeStates={applyStates}
                  frameTitles={false}
                  defsPrefix={`present_ov_${idx}_`}
                />
              </svg>
            </div>
          </div>
        );
      })}
    </>
  );
}
