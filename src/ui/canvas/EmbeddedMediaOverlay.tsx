import { useMemo, useRef, useState } from "preact/hooks";
import { useLiveRef, useRefEffect } from "../hooks/lifecycle";
import type {
  AssetRef,
  CodeElement,
  DesignDocument,
  DesignElement
} from "../../core/dsl/types";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { formatCssCornerRadius } from "../../core/geometry/shape-path";
import { elementTransform3d } from "../../core/geometry/transforms";
import {
  identityMatrix,
  invert,
  multiply,
  type Matrix2D
} from "../../core/geometry/matrix";
import { subscribeCamera } from "../../core/engine/camera-bus";
import { subscribeDragPreview } from "../../core/engine/drag-bus";
import { getVideoBlobUrlReady, onVideoBlobReady } from "../../core/engine/video-poster-cache";
import { isIframeVideoUrl } from "../../core/interactions/video-loader";
import { buildReferenceRegistry } from "./reference-registry";
import { CodeEmbedFrame } from "./code-embed-frame";
import { Code2 } from "lucide-react";
import { t } from "../../i18n";
import { recordCodeError, selectLiveCodeFrameIds } from "../code/code-runtime-store";
import { findCodeModule } from "../../core/interactions/code-loader";
import { codeElementSnapshotSig, setCodeDomSnapshot } from "../../core/code/dom-snapshot-registry";
import { rasterizeCodeDomToPoster } from "../hooks/useCodeSnapshotListener";
import {
  collectMediaItems,
  collectMountedMediaIds,
  computeMediaLayerSplit,
  docHasAnyMedia,
  hasMediaOrInstance,
  MIN_LIVE_HTML_SCREEN_PX,
  MIN_LIVE_HTML_ZOOM,
  shouldAutoPlayVideo,
  shouldMountLiveCodeElement,
  shouldMountLiveVideo,
  type MediaItem,
  type MediaLayerSplit
} from "./embedded-media-collect";

export {
  collectMediaItems,
  collectMountedMediaIds,
  computeMediaLayerSplit,
  MIN_LIVE_HTML_SCREEN_PX,
  MIN_LIVE_HTML_ZOOM,
  shouldAutoPlayVideo,
  shouldMountLiveCodeElement,
  shouldMountLiveVideo,
  type MediaLayerSplit
};

export interface EmbeddedMediaOverlayProps {
  elements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  pan?: { x: number; y: number };
  zoom: number;
  lodZoom?: number;
  viewportBox?: ViewportBox | null;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  presentMode?: boolean;
  interactiveMediaId?: string | null;
  isGesturing?: boolean;
  canvasContainerRef?: { current: HTMLDivElement | null };
  onEmbedWheel?: (e: any) => void;
  onEmbedContextMenu?: (e: any) => void;
  onElementMouseDown: (e: any, el: DesignElement) => void;
}


function matrixCss(m: Matrix2D): string | undefined {
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
    return undefined;
  }
  return `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f})`;
}


export function EmbeddedMediaOverlay({
  elements,
  doc,
  docRef,
  pan = { x: 0, y: 0 },
  zoom,
  lodZoom,
  viewportBox,
  selectedIds,
  presentMode = false,
  interactiveMediaId = null,
  isGesturing = false,
  canvasContainerRef,
  onEmbedWheel,
  onEmbedContextMenu
}: EmbeddedMediaOverlayProps) {
  const registry = useMemo(
    () => (docHasAnyMedia(doc) && hasMediaOrInstance(elements) ? buildReferenceRegistry(doc) : undefined),
    [doc, elements]
  );
  const items = useMemo(() => {
    if (!registry) return [];
    const out: MediaItem[] = [];
    collectMediaItems(elements, identityMatrix(), 1, [], out, doc, registry);
    return out;
  }, [elements, doc, registry]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const cameraLayerRef = useRef<HTMLDivElement | null>(null);
  const outerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const innerRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [, setVideoBlobTick] = useState(0);

  const latestCamRef = useRef({ panX: pan.x, panY: pan.y, zoom });
  const busDrivenRef = useRef(false);
  const camRafRef = useRef(0);
  const applyCameraTransform = () => {
    const layer = cameraLayerRef.current;
    if (!layer) return;
    const c = latestCamRef.current;
    layer.style.transform = `translate(${c.panX}px, ${c.panY}px) scale(${c.zoom})`;
  };
  if (!busDrivenRef.current) {
    latestCamRef.current = { panX: pan.x, panY: pan.y, zoom };
    if (!presentMode) applyCameraTransform();
  }

  const hasHtml = items.some((item) => item.el.type === "code");
  const hasVideo = items.some((item) => item.el.type === "video");
  const onEmbedWheelRef = useLiveRef(onEmbedWheel);
  const onEmbedContextMenuRef = useLiveRef(onEmbedContextMenu);
  const canvasContainerRefLive = useLiveRef(canvasContainerRef);
  const liveDocRef = useLiveRef(doc);

  const overlayHost = useRefEffect<HTMLDivElement>(() => {
    const shifted = new Set<HTMLDivElement>();
    const clearShifted = () => {
      for (const node of shifted) {
        node.style.transform = "";
        node.style.willChange = "";
      }
      shifted.clear();
    };
    const unsubBlob = hasVideo
      ? onVideoBlobReady(() => {
          setVideoBlobTick((n) => n + 1);
        })
      : null;
    const unsubCam = !presentMode
      ? subscribeCamera((cam, gesturing) => {
          busDrivenRef.current = gesturing;
          latestCamRef.current = cam;
          if (camRafRef.current) return;
          if (typeof requestAnimationFrame !== "function") {
            applyCameraTransform();
            return;
          }
          camRafRef.current = requestAnimationFrame(() => {
            camRafRef.current = 0;
            applyCameraTransform();
          });
        })
      : null;
    const unsubDrag = !presentMode
      ? subscribeDragPreview((drag) => {
          clearShifted();
          if (!drag.active || !drag.rootIds || (drag.dx === 0 && drag.dy === 0)) return;
          for (const item of itemsRef.current) {
            let matches = false;
            for (let i = 0; i < item.ancestorIds.length; i++) {
              if (drag.rootIds.has(item.ancestorIds[i])) {
                matches = true;
                break;
              }
            }
            if (!matches) continue;
            const moveOuter =
              item.clips.length === 0 ||
              item.clips[0].ownerIds.some((id) => drag.rootIds!.has(id));
            if (moveOuter) {
              const target = outerRefs.current.get(item.el.id);
              if (target) {
                target.style.willChange = "transform";
                target.style.transform = `translate3d(${drag.dx}px, ${drag.dy}px, 0)`;
                shifted.add(target);
              }
            } else {
              const target = innerRefs.current.get(item.el.id);
              if (target) {
                const invClip = invert(item.clips[item.clips.length - 1].worldMatrix);
                const dx = invClip ? invClip.a * drag.dx + invClip.c * drag.dy : drag.dx;
                const dy = invClip ? invClip.b * drag.dx + invClip.d * drag.dy : drag.dy;
                target.style.willChange = "transform";
                target.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
                shifted.add(target);
              }
            }
          }
        })
      : null;
    const cleanupCamera = () => {
      unsubBlob?.();
      unsubCam?.();
      unsubDrag?.();
      if (camRafRef.current && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(camRafRef.current);
      }
      camRafRef.current = 0;
      busDrivenRef.current = false;
      clearShifted();
    };
    if (!hasHtml || typeof window === "undefined") {
      return cleanupCamera;
    }
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data as {
        type?: string;
        id?: string;
        deltaX?: number;
        deltaY?: number;
        deltaMode?: number;
        ctrlKey?: boolean;
        metaKey?: boolean;
        clientX?: number;
        clientY?: number;
      } | null;
      if (!data || typeof data.id !== "string" || !data.id) return;
      const root = canvasContainerRefLive.current?.current ?? document;
      const iframe = root.querySelector<HTMLIFrameElement>(`iframe[data-code-embed-id="${CSS.escape(data.id)}"]`);
      if (!iframe || ev.source !== iframe.contentWindow) return;

      if (data.type === "fish:code-dom-snapshot") {
        const snapData = data as { id?: string; html?: string };
        if (typeof snapData.id === "string" && typeof snapData.html === "string") {
          const match = itemsRef.current.find((it) => it.el.type === "code" && it.el.id === snapData.id);
          const mod = match?.el.type === "code" ? findCodeModule(liveDocRef.current, match.el.codeId) : undefined;
          const sig = match?.el.type === "code" && mod
            ? codeElementSnapshotSig(match.el, mod, liveDocRef.current.activeTheme, liveDocRef.current.activeNumberMode)
            : "";
          setCodeDomSnapshot(snapData.id, snapData.html, sig);
          rasterizeCodeDomToPoster(snapData.id, snapData.html, sig);
        }
        return;
      }

      if (data.type === "fish:code-error") {
        const errData = data as {
          id?: string;
          codeId?: string;
          phase?: "compile" | "runtime";
          message?: string;
          line?: number;
          column?: number;
          stack?: string;
        };
        const match = itemsRef.current.find((it) => it.el.type === "code" && it.el.id === errData.id);
        const codeId = (match?.el.type === "code" ? match.el.codeId : errData.codeId) || "";
        if (!codeId || typeof errData.message !== "string") return;
        recordCodeError({
          elementId: match?.el.id ?? errData.id,
          codeId,
          phase: errData.phase === "compile" ? "compile" : "runtime",
          message: errData.message,
          line: typeof errData.line === "number" ? errData.line : undefined,
          column: typeof errData.column === "number" ? errData.column : undefined,
          stack: typeof errData.stack === "string" ? errData.stack : undefined
        });
        return;
      }

      if (data.type === "fish:embed-contextmenu") {
        const cmHandler = onEmbedContextMenuRef.current;
        if (!cmHandler) return;
        const rect = iframe.getBoundingClientRect();
        const scaleX = rect.width / Math.max(1, iframe.offsetWidth || rect.width || 1);
        const scaleY = rect.height / Math.max(1, iframe.offsetHeight || rect.height || 1);
        const clientX = rect.left + (Number(data.clientX) || 0) * scaleX;
        const clientY = rect.top + (Number(data.clientY) || 0) * scaleY;
        cmHandler({
          target: iframe,
          clientX,
          clientY,
          preventDefault() {},
          stopPropagation() {}
        });
        return;
      }

      const wheelHandler = onEmbedWheelRef.current;
      if (data.type !== "fish:embed-wheel" || !wheelHandler) return;
      const rect = iframe.getBoundingClientRect();
      const scaleX = rect.width / Math.max(1, iframe.offsetWidth || rect.width || 1);
      const scaleY = rect.height / Math.max(1, iframe.offsetHeight || rect.height || 1);
      const clientX = rect.left + (Number(data.clientX) || 0) * scaleX;
      const clientY = rect.top + (Number(data.clientY) || 0) * scaleY;
      wheelHandler({
        deltaX: Number(data.deltaX) || 0,
        deltaY: Number(data.deltaY) || 0,
        deltaMode: Number(data.deltaMode) || 0,
        ctrlKey: Boolean(data.ctrlKey),
        metaKey: Boolean(data.metaKey),
        clientX,
        clientY,
        preventDefault() {},
        stopPropagation() {}
      });
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      cleanupCamera();
    };
  }, [hasHtml, hasVideo, presentMode]);

  if (items.length === 0) return null;

  const visibleItems = viewportBox
    ? items.filter(({ el, worldMatrix }) => {
        if (selectedIds.has(el.id)) return true;
        const box = transformBoundsToAABB(
          { x: 0, y: 0, width: Math.max(1, el.width), height: Math.max(1, el.height) },
          worldMatrix
        );
        return !box || isElementInViewport(box, viewportBox);
      })
    : items;

  if (visibleItems.length === 0) return null;

  const currentDoc = doc;
  const resolveAsset = (assetId: string): AssetRef | undefined =>
    registry ? registry.getAsset(assetId) : currentDoc.assets?.find((a) => a.id === assetId);

  const activeItem = interactiveMediaId
    ? visibleItems.find((it) => it.el.id === interactiveMediaId)?.el
    : undefined;
  const effectiveInteractiveMediaId =
    interactiveMediaId && activeItem ? interactiveMediaId : null;

  const effectiveLodZoom = lodZoom ?? zoom;

  const liveCodeCandidates = visibleItems
    .filter((it): it is MediaItem & { el: CodeElement } => it.el.type === "code")
    .filter(({ el }) =>
      shouldMountLiveCodeElement(el, currentDoc, {
        presentMode,
        isInteractive: presentMode || interactiveMediaId === el.id,
        isSelected: !presentMode && selectedIds.has(el.id),
        zoom: effectiveLodZoom
      })
    )
    .map(({ el }) => ({
      id: el.id,
      priority: presentMode || interactiveMediaId === el.id || selectedIds.has(el.id)
    }));
  const liveCodeIds = selectLiveCodeFrameIds(liveCodeCandidates);

  const renderedItems = visibleItems
    .map(({ el, worldMatrix, effectiveOpacity, clips, ancestorIds }) => {
      const isInteractive = presentMode || effectiveInteractiveMediaId === el.id;
      const radiusStyle = formatCssCornerRadius(el.borderRadius, el.borderRadiusY, el.width, el.height);
      const pe = isInteractive ? "auto" : "none";

      let mediaBody: preact.VNode | null = null;
      if (el.type === "code") {
        if (!liveCodeIds.has(el.id)) return null;
        const mod = findCodeModule(currentDoc, el.codeId);
        mediaBody = (
          <CodeEmbedFrame
            el={el}
            module={mod}
            doc={currentDoc}
            radiusStyle={radiusStyle}
            pointerEvents={pe}
          />
        );
      } else {
        const uri = resolveAsset(el.assetId)?.uri;
        if (!uri) return null;
        const isIframe = isIframeVideoUrl(uri);
        const isSelected = !presentMode && selectedIds.has(el.id);
        const isVideoInteractive = presentMode || interactiveMediaId === el.id;
        const mountLive = shouldMountLiveVideo(el, {
          presentMode,
          isInteractive: isVideoInteractive,
          isSelected,
          isGesturing,
          zoom: effectiveLodZoom,
          isIframe
        });
        if (!mountLive) return null;
        const videoSrc = isIframe ? uri : getVideoBlobUrlReady(uri);
        if (!videoSrc) return null;
        const shouldAutoPlay = shouldAutoPlayVideo(el, {
          presentMode,
          isSelected,
          isInteractive: isVideoInteractive,
          isGesturing
        });
        mediaBody = (
          <div
            style={{
              width: "100%",
              height: "100%",
              backgroundColor: isIframe ? "black" : "transparent",
              overflow: "hidden",
              borderRadius: radiusStyle,
              pointerEvents: pe
            }}
          >
            {isIframe ? (
              <iframe
                src={videoSrc}
                title={el.name || "Video"}
                style={{
                  width: "100%",
                  height: "100%",
                  border: "none",
                  display: "block",
                  borderRadius: radiusStyle,
                  pointerEvents: pe
                }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            ) : (
              <video
                data-video-id={el.id}
                src={videoSrc}
                autoPlay={shouldAutoPlay}
                loop={el.loop !== false}
                muted={el.muted !== false}
                controls={isInteractive && el.controls !== false}
                playsInline
                preload="auto"
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                  display: "block",
                  borderRadius: radiusStyle,
                  pointerEvents: pe
                }}
              />
            )}
          </div>
        );
      }

      const parentClipMatrix = clips.length > 0 ? clips[clips.length - 1].worldMatrix : null;
      const invParentClip = parentClipMatrix ? invert(parentClipMatrix) : null;
      const localMediaMatrix = invParentClip ? multiply(invParentClip, worldMatrix) : worldMatrix;
      const tilt3d = elementTransform3d(el);

      let content: preact.VNode = (
        <div
          ref={(node) => {
            if (node) innerRefs.current.set(el.id, node);
            else innerRefs.current.delete(el.id);
          }}
          style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, pointerEvents: "none" }}
        >
          <div
            data-element-id={el.id}
            data-locked={el.locked ? "true" : undefined}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: `${el.width}px`,
              height: `${el.height}px`,
              transform: matrixCss(localMediaMatrix),
              transformOrigin: "0 0",
              opacity: effectiveOpacity < 1 ? effectiveOpacity : undefined,
              ...(el.blendMode && el.blendMode !== "normal" ? { mixBlendMode: el.blendMode as any } : {}),
              borderRadius: tilt3d ? undefined : radiusStyle,
              overflow: tilt3d ? "visible" : "hidden",
              ...(el.type === "code" && !tilt3d ? { contain: "layout paint style" } : {}),
              pointerEvents: pe
            }}
          >
            {tilt3d ? (
              <div
                style={{
                  width: "100%",
                  height: "100%",
                  transform: tilt3d,
                  transformOrigin: "center center",
                  borderRadius: radiusStyle,
                  overflow: "hidden"
                }}
              >
                {mediaBody}
              </div>
            ) : (
              mediaBody
            )}
          </div>
          {!presentMode && el.type === "code" && ancestorIds.length === 1 && zoom >= MIN_LIVE_HTML_ZOOM && (
            <div
              data-code-canvas-badge={el.id}
              className="absolute left-0 top-0 pointer-events-none select-none flex items-center justify-center h-[16px] whitespace-nowrap"
              style={{
                transform: `matrix(${localMediaMatrix.a}, ${localMediaMatrix.b}, ${localMediaMatrix.c}, ${localMediaMatrix.d}, ${localMediaMatrix.e}, ${localMediaMatrix.f}) scale(${1 / Math.max(0.05, zoom)}) translateY(-20px)`,
                transformOrigin: "0 0"
              }}
            >
              <Code2 size={12} className="text-code-accent shrink-0" />
            </div>
          )}
        </div>
      );

      for (let i = clips.length - 1; i >= 0; i--) {
        const clip = clips[i];
        const prevClipMatrix = i > 0 ? clips[i - 1].worldMatrix : null;
        const invPrev = prevClipMatrix ? invert(prevClipMatrix) : null;
        const clipLocalMatrix = invPrev ? multiply(invPrev, clip.worldMatrix) : clip.worldMatrix;
        content = (
          <div
            data-media-clip-id={clip.id}
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: `${clip.width}px`,
              height: `${clip.height}px`,
              transform: matrixCss(clipLocalMatrix),
              transformOrigin: "0 0",
              overflow: "hidden",
              borderRadius: clip.borderRadiusCss,
              pointerEvents: "none"
            }}
          >
            {content}
          </div>
        );
      }

      return (
        <div
          key={el.id}
          ref={(node) => {
            if (node) outerRefs.current.set(el.id, node);
            else outerRefs.current.delete(el.id);
          }}
          style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0, pointerEvents: "none" }}
        >
          {content}
        </div>
      );
    })
    .filter((node): node is preact.VNode => node !== null);

  if (renderedItems.length === 0) return null;

  return (
    <div
      ref={overlayHost}
      data-embedded-media-overlay="true"
      className="absolute inset-0 overflow-hidden pointer-events-none"
    >
      <div
        ref={(node) => {
          cameraLayerRef.current = node;
          if (node && !presentMode) applyCameraTransform();
        }}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          ...(presentMode ? { transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` } : {}),
          transformOrigin: "0 0",
          pointerEvents: "none"
        }}
      >
        {renderedItems}
      </div>
    </div>
  );
}
