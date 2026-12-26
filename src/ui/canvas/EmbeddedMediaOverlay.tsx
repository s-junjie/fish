import { useMemo, useRef, useState } from "preact/hooks";
import { useLiveRef, useRefEffect } from "../hooks/lifecycle";
import type {
  AssetRef,
  DesignDocument,
  DesignElement,
  HtmlEmbedElement,
  InstanceElement,
  VideoElement
} from "../../core/dsl/types";
import { clipsAxes, clipsContent, resolveOverflow } from "../../core/dsl/overflow";
import {
  resolveInstanceBox,
  resolveInstanceNumberMode,
  resolveInstanceTheme
} from "../../core/interactions/instance-inherit";
import { resolveInstanceContent } from "../../core/interactions/instance-resolve";
import { getActiveNumberMode, getActiveTheme } from "../../core/interactions/mode-ops";
import { styleTables } from "../../core/interactions/style-tables";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import { formatCssCornerRadius, resolveInstanceShapePath } from "../../core/geometry/shape-path";
import {
  identityMatrix,
  invert,
  multiply,
  translation,
  type Matrix2D
} from "../../core/geometry/matrix";
import { childScrollOffset } from "../../core/geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../../core/geometry/transforms";
import { subscribeCamera } from "../../core/engine/camera-bus";
import { subscribeDragPreview } from "../../core/engine/drag-bus";
import { getVideoBlobUrlReady, onVideoBlobReady } from "../../core/engine/video-poster-cache";
import { expandHtmlAssetRefs, resolveHtmlSource } from "../../core/interactions/html-embed-loader";
import { isIframeVideoUrl } from "../../core/interactions/video-loader";
import { sourceUriFor } from "../../core/assets/render-uri";
import { t } from "../../i18n";
import { buildReferenceRegistry, findMasterComponentFast, type ReferenceRegistry } from "./reference-registry";
import { drawsCanvas, embedSourceKey, injectedSrcdoc, zoomGuardedSrcdoc } from "./html-embed-cache";

export const HTML_EMBED_SANDBOX = "allow-scripts allow-forms allow-popups allow-modals";
export const MIN_LIVE_HTML_ZOOM = 0.08;
export const MIN_LIVE_HTML_SCREEN_PX = 64;

interface MediaClip {
  id: string;
  ownerIds: readonly string[];
  worldMatrix: Matrix2D;
  pathD: string;
  width: number;
  height: number;
  borderRadiusCss?: string;
}

interface MediaItem {
  el: HtmlEmbedElement | VideoElement;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  clips: MediaClip[];
  ancestorIds: readonly string[];
}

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
  onElementMouseDown: (e: any, el: DesignElement) => void;
}

const frameRefs = new Map<string, (node: HTMLIFrameElement | null) => void>();

function frameRef(id: string): (node: HTMLIFrameElement | null) => void {
  const cached = frameRefs.get(id);
  if (cached) return cached;
  let current: HTMLIFrameElement | null = null;
  const ref = (node: HTMLIFrameElement | null) => {
    if (node) {
      current = node;
      return;
    }
    const last = current;
    current = null;
    frameRefs.delete(id);
    if (!last) return;
    last.removeAttribute("srcdoc");
    last.setAttribute("src", "about:blank");
  };
  frameRefs.set(id, ref);
  return ref;
}

function matrixCss(m: Matrix2D): string | undefined {
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
    return undefined;
  }
  return `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f})`;
}

function readyKeyOf(el: HtmlEmbedElement): string {
  return `${el.id}\0${embedSourceKey(el)}`;
}

export function shouldMountLiveHtmlEmbed(
  el: HtmlEmbedElement,
  options: { presentMode: boolean; isInteractive: boolean; isSelected?: boolean; zoom: number }
): boolean {
  const hasSource = Boolean(el.src || el.srcdoc);
  if (!hasSource) return false;
  if (options.presentMode) return true;
  const fitsLiveLod =
    options.zoom >= MIN_LIVE_HTML_ZOOM &&
    Math.min(el.width, el.height) * options.zoom >= MIN_LIVE_HTML_SCREEN_PX;
  if (!fitsLiveLod) return false;
  return options.isInteractive || options.isSelected === true || el.alwaysLive === true;
}

export function shouldAutoPlayVideo(
  el: VideoElement,
  options: {
    presentMode: boolean;
    isSelected?: boolean;
    isInteractive?: boolean;
    isGesturing?: boolean;
  }
): boolean {
  if (el.autoplay !== true) return false;
  if (options.presentMode) return true;
  if (options.isGesturing) return false;
  return options.isSelected === true || options.isInteractive === true;
}

export function shouldMountLiveVideo(
  el: VideoElement,
  options: {
    presentMode: boolean;
    isInteractive: boolean;
    isSelected?: boolean;
    isGesturing?: boolean;
    zoom: number;
    isIframe: boolean;
  }
): boolean {
  if (options.presentMode) return true;
  if (options.isIframe) return true;
  if (options.isGesturing) return false;
  if (!options.isInteractive && options.isSelected !== true) return false;
  if (options.isInteractive) return true;
  return (
    options.zoom >= MIN_LIVE_HTML_ZOOM &&
    Math.min(el.width, el.height) * options.zoom >= MIN_LIVE_HTML_SCREEN_PX
  );
}

export interface MediaLayerSplit {
  aboveMediaIds: Set<string>;
  belowAndMediaIds: Set<string>;
}

export function collectMountedMediaIds(
  elements: DesignElement[],
  doc: DesignDocument,
  options: {
    presentMode: boolean;
    zoom: number;
    selectedIds?: ReadonlySet<string>;
    interactiveMediaId?: string | null;
    isGesturing?: boolean;
    viewportBox?: ViewportBox | null;
  }
): Set<string> | null {
  if (!docHasAnyMedia(doc) || !hasMediaOrInstance(elements)) return null;
  const registry = buildReferenceRegistry(doc);
  const items: MediaItem[] = [];
  collectMediaItems(elements, identityMatrix(), 1, [], items, doc, registry);
  if (items.length === 0) return null;

  const mounted = new Set<string>();
  const selectedIds = options.selectedIds;
  const viewportBox = options.viewportBox;
  for (let i = 0; i < items.length; i++) {
    const { el, worldMatrix } = items[i];
    if (viewportBox && !(selectedIds && selectedIds.has(el.id))) {
      const box = transformBoundsToAABB(
        { x: 0, y: 0, width: Math.max(1, el.width), height: Math.max(1, el.height) },
        worldMatrix
      );
      if (box && !isElementInViewport(box, viewportBox)) continue;
    }
    const isInteractive = options.presentMode || options.interactiveMediaId === el.id;
    if (el.type === "html") {
      if (
        shouldMountLiveHtmlEmbed(el, {
          presentMode: options.presentMode,
          isInteractive,
          isSelected: !options.presentMode && Boolean(selectedIds?.has(el.id)),
          zoom: options.zoom
        })
      ) {
        mounted.add(el.id);
      }
    } else {
      const uri = registry.getAsset(el.assetId)?.uri;
      if (!uri) continue;
      const isIframe = isIframeVideoUrl(uri);
      if (
        shouldMountLiveVideo(el, {
          presentMode: options.presentMode,
          isInteractive,
          isSelected: !options.presentMode && Boolean(selectedIds?.has(el.id)),
          isGesturing: options.isGesturing,
          zoom: options.zoom,
          isIframe
        }) &&
        (isIframe || Boolean(getVideoBlobUrlReady(uri)))
      ) {
        mounted.add(el.id);
      }
    }
  }
  return mounted.size > 0 ? mounted : null;
}

export function computeMediaLayerSplit(
  scene: import("../../core/engine/scene-graph").RenderScene | null | undefined,
  mountedMediaIds: ReadonlySet<string> | null | undefined
): MediaLayerSplit | null {
  if (!scene || !mountedMediaIds || mountedMediaIds.size === 0) return null;
  let minMediaIndex = Infinity;
  for (const id of mountedMediaIds) {
    const node = scene.byId.get(id);
    if (node && node.index < minMediaIndex) {
      minMediaIndex = node.index;
    }
  }
  if (!Number.isFinite(minMediaIndex)) return null;

  const aboveMediaIds = new Set<string>();
  for (let i = minMediaIndex + 1; i < scene.nodes.length; i++) {
    const node = scene.nodes[i];
    if (!mountedMediaIds.has(node.id)) {
      aboveMediaIds.add(node.id);
    }
  }
  if (aboveMediaIds.size === 0) return null;

  const belowAndMediaIds = new Set<string>();
  for (let i = 0; i <= minMediaIndex; i++) {
    belowAndMediaIds.add(scene.nodes[i].id);
  }
  for (const id of mountedMediaIds) {
    belowAndMediaIds.add(id);
  }
  return { aboveMediaIds, belowAndMediaIds };
}

export function collectMediaItems(
  list: DesignElement[],
  parentMatrix: Matrix2D,
  parentOpacity: number,
  parentClips: MediaClip[],
  out: MediaItem[],
  doc?: DesignDocument,
  registry?: ReferenceRegistry,
  parentAncestors: readonly string[] = []
): void {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el || el.visible === false) continue;

    const w = Number.isFinite(el.width) ? el.width : 0;
    const h = Number.isFinite(el.height) ? el.height : 0;
    const x = Number.isFinite(el.x) ? el.x : 0;
    const y = Number.isFinite(el.y) ? el.y : 0;
    const pivot = elementPivot(el, w, h);
    const localTransform = elementTransformMatrix(el, pivot.x, pivot.y);
    const localOrigin = multiply(localTransform, translation(x, y));
    const worldMatrix = multiply(parentMatrix, localOrigin);
    const opacity = typeof el.opacity === "number" ? el.opacity : 1;
    const effectiveOpacity = parentOpacity * opacity;
    const ancestorIds = [...parentAncestors, el.id];

    if (el.type === "html" || el.type === "video") {
      if (effectiveOpacity > 0.001) {
        out.push({ el, worldMatrix, effectiveOpacity, clips: parentClips, ancestorIds });
      }
      continue;
    }

    if (el.type === "instance" && doc && registry) {
      const inst = el as InstanceElement;
      const master = findMasterComponentFast(doc, inst.componentId, registry);
      if (master) {
        const opts = {
          theme: resolveInstanceTheme(inst, master, getActiveTheme(doc)),
          numberMode: resolveInstanceNumberMode(inst, master, getActiveNumberMode(doc)),
          tables: styleTables(doc)
        };
        const content = resolveInstanceContent(inst, master, opts);
        const box = resolveInstanceBox(inst, master, content, opts);
        if (content.children.length > 0) {
          const clipped = clipsAxes(resolveOverflow(inst, box));
          const shapeD = clipped ? resolveInstanceShapePath(inst, box, w, h) : "";
          const borderRadiusCss = clipped
            ? formatCssCornerRadius(box.borderRadius, box.borderRadiusY, w, h)
            : undefined;
          const childClips =
            clipped && shapeD
              ? [
                  ...parentClips,
                  {
                    id: `em_clip_${el.id}`,
                    ownerIds: ancestorIds,
                    worldMatrix,
                    pathD: shapeD,
                    width: w,
                    height: h,
                    borderRadiusCss
                  }
                ]
              : parentClips;
          const sx = (inst.scrollX !== undefined ? inst.scrollX : box.scrollX) || 0;
          const sy = (inst.scrollY !== undefined ? inst.scrollY : box.scrollY) || 0;
          if ((sx !== 0 || sy !== 0) && clipped) {
            for (const child of content.children) {
              const { offsetX, offsetY } = childScrollOffset(child, inst as any, sx, sy, master);
              const childBase =
                offsetX !== 0 || offsetY !== 0
                  ? multiply(worldMatrix, translation(offsetX, offsetY))
                  : worldMatrix;
              collectMediaItems([child], childBase, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
            }
          } else {
            collectMediaItems(content.children, worldMatrix, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
          }
        }
      }
      continue;
    }

    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0
    ) {
      const clipped = el.type !== "componentSet" && clipsContent(el);
      const shapeD = clipped ? getShapeLocalPath(el) : "";
      const borderRadiusCss = clipped
        ? formatCssCornerRadius(el.borderRadius, el.borderRadiusY, w, h)
        : undefined;
      const childClips =
        clipped && shapeD
          ? [
              ...parentClips,
              {
                id: `em_clip_${el.id}`,
                ownerIds: ancestorIds,
                worldMatrix,
                pathD: shapeD,
                width: w,
                height: h,
                borderRadiusCss
              }
            ]
          : parentClips;

      const sx = (el as { scrollX?: number }).scrollX || 0;
      const sy = (el as { scrollY?: number }).scrollY || 0;
      const hasScroll = (sx !== 0 || sy !== 0) && clipped;

      if (!hasScroll) {
        collectMediaItems(el.children, worldMatrix, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
      } else {
        for (const child of el.children) {
          const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
          const childBase =
            offsetX !== 0 || offsetY !== 0
              ? multiply(worldMatrix, translation(offsetX, offsetY))
              : worldMatrix;
          collectMediaItems([child], childBase, effectiveOpacity, childClips, out, doc, registry, ancestorIds);
        }
      }
    }
  }
}

const pageHasMediaCache = new WeakMap<readonly DesignElement[], boolean>();
const docHasMediaCache = new WeakMap<DesignDocument, boolean>();

function listHasRawMedia(list: readonly DesignElement[] | undefined): boolean {
  if (!list || list.length === 0) return false;
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el) continue;
    if (el.type === "html" || el.type === "video") return true;
    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0 &&
      listHasRawMedia(el.children)
    ) {
      return true;
    }
  }
  return false;
}

function cachedListHasRawMedia(list: readonly DesignElement[] | undefined): boolean {
  if (!list || list.length === 0) return false;
  const hit = pageHasMediaCache.get(list);
  if (hit !== undefined) return hit;
  const res = listHasRawMedia(list);
  pageHasMediaCache.set(list, res);
  return res;
}

function docHasAnyMedia(doc: DesignDocument): boolean {
  const hit = docHasMediaCache.get(doc);
  if (hit !== undefined) return hit;
  let found = false;
  const pages = doc.pages;
  if (pages) {
    for (let i = 0; i < pages.length; i++) {
      if (cachedListHasRawMedia(pages[i]?.children)) {
        found = true;
        break;
      }
    }
  }
  if (!found && doc.components) {
    const comps = Array.isArray(doc.components) ? doc.components : Object.values(doc.components);
    if (listHasRawMedia(comps as readonly DesignElement[])) {
      found = true;
    }
  }
  docHasMediaCache.set(doc, found);
  return found;
}

function hasMediaOrInstance(list: readonly DesignElement[]): boolean {
  for (let i = 0; i < list.length; i++) {
    const el = list[i];
    if (!el || el.visible === false) continue;
    if (el.type === "html" || el.type === "video" || el.type === "instance") return true;
    if (
      (el.type === "frame" || el.type === "component" || el.type === "componentSet") &&
      el.children &&
      el.children.length > 0 &&
      hasMediaOrInstance(el.children)
    ) {
      return true;
    }
  }
  return false;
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
  onEmbedWheel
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
  const [readyEmbedKeys, setReadyEmbedKeys] = useState<Set<string>>(() => new Set());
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

  const hasHtml = items.some((item) => item.el.type === "html");
  const hasVideo = items.some((item) => item.el.type === "video");
  const onEmbedWheelRef = useLiveRef(onEmbedWheel);
  const canvasContainerRefLive = useLiveRef(canvasContainerRef);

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
      if (!data || typeof data.id !== "string") return;

      if (data.type === "fish:embed-ready") {
        const match = itemsRef.current.find((it) => it.el.type === "html" && it.el.id === data.id);
        if (!match || match.el.type !== "html") return;
        const key = readyKeyOf(match.el);
        setReadyEmbedKeys((prev) => {
          if (prev.has(key)) return prev;
          const next = new Set(prev);
          next.add(key);
          return next;
        });
        return;
      }

      const wheelHandler = onEmbedWheelRef.current;
      if (data.type !== "fish:embed-wheel" || !wheelHandler) return;
      const root = canvasContainerRefLive.current?.current ?? document;
      const iframe = root.querySelector<HTMLIFrameElement>(`iframe[data-html-embed-id="${CSS.escape(data.id)}"]`);
      if (!iframe) return;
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

  const currentDoc = docRef.current;
  const resolveAsset = (assetId: string): AssetRef | undefined =>
    registry ? registry.getAsset(assetId) : currentDoc.assets?.find((a) => a.id === assetId);

  const activeItem = interactiveMediaId
    ? visibleItems.find((it) => it.el.id === interactiveMediaId)?.el
    : undefined;
  const effectiveInteractiveMediaId =
    interactiveMediaId &&
    activeItem &&
    (activeItem.type !== "html" ||
      !activeItem.srcdoc ||
      readyEmbedKeys.has(readyKeyOf(activeItem)))
      ? interactiveMediaId
      : null;

  const effectiveLodZoom = lodZoom ?? zoom;

  const renderedItems = visibleItems
    .map(({ el, worldMatrix, effectiveOpacity, clips }) => {
      const isInteractive = presentMode || effectiveInteractiveMediaId === el.id;
      const radiusStyle = formatCssCornerRadius(el.borderRadius, el.borderRadiusY, el.width, el.height);
      const pe = isInteractive ? "auto" : "none";

      let mediaBody: preact.VNode | null = null;
      if (el.type === "html") {
        const mountLive = shouldMountLiveHtmlEmbed(el, {
          presentMode,
          isInteractive: presentMode || interactiveMediaId === el.id,
          isSelected: !presentMode && selectedIds.has(el.id),
          zoom: effectiveLodZoom
        });
        if (!mountLive) return null;

        const posterAsset = el.posterAssetId ? resolveAsset(el.posterAssetId) : undefined;
        const inlineRaw = !el.src ? resolveHtmlSource(currentDoc ?? {}, el.srcdoc) : "";
        const inline =
          inlineRaw && currentDoc
            ? expandHtmlAssetRefs(inlineRaw, currentDoc, (uri, id) =>
                sourceUriFor(resolveAsset(id)?.uri ?? uri)
              )
            : inlineRaw;
        const inlineKey = inline ? embedSourceKey(el) : null;
        const baseSrcdoc =
          el.src || !inline
            ? ""
            : posterAsset?.uri || !drawsCanvas(inline, inlineKey)
              ? inline
              : injectedSrcdoc(el.id, inline, inlineKey);
        const finalSrcdoc =
          baseSrcdoc && !presentMode ? zoomGuardedSrcdoc(el.id, baseSrcdoc, inlineKey) : baseSrcdoc;
        const source: Record<string, string> | null = el.src
          ? { src: el.src }
          : finalSrcdoc
            ? { srcdoc: finalSrcdoc }
            : null;
        if (!source) return null;

        const titleText = el.cachedTitle || el.name || t("htmlEmbed.title");
        mediaBody = (
          <div
            style={{
              width: "100%",
              height: "100%",
              backgroundColor: "transparent",
              overflow: "hidden",
              borderRadius: radiusStyle,
              pointerEvents: pe
            }}
          >
            <iframe
              ref={frameRef(el.id)}
              data-html-embed-id={el.id}
              {...source}
              title={titleText}
              sandbox={HTML_EMBED_SANDBOX}
              style={{
                width: "100%",
                height: "100%",
                border: "none",
                display: "block",
                borderRadius: radiusStyle,
                pointerEvents: pe
              }}
            />
          </div>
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
              borderRadius: radiusStyle,
              overflow: "hidden",
              ...(el.type === "html" ? { contain: "layout paint style" } : {}),
              pointerEvents: pe
            }}
          >
            {mediaBody}
          </div>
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
