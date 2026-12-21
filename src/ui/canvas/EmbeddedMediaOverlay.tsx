import { useMemo, useRef, useState } from "preact/hooks";
import { useLiveRef, useRefEffect } from "../hooks/lifecycle";
import type {
  DesignDocument,
  DesignElement,
  HtmlEmbedElement,
  VideoElement
} from "../../core/dsl/types";
import { clipsContent } from "../../core/dsl/overflow";
import { isElementInViewport, type ViewportBox } from "../../core/geometry/cull";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import { getShapeLocalPath } from "../../core/geometry/gradient-utils";
import {
  identityMatrix,
  multiply,
  translation,
  type Matrix2D
} from "../../core/geometry/matrix";
import { childScrollOffset } from "../../core/geometry/scroll-bounds";
import { elementPivot, elementTransformMatrix } from "../../core/geometry/transforms";
import { deviceScale } from "./device-scale";
import { buildReferenceRegistry } from "./reference-registry";
import type { NodeRenderContext } from "./NodeRenderContext";
import { SvgHtmlEmbedNode } from "./SvgHtmlEmbedNode";
import { SvgVideoNode } from "./SvgVideoNode";
import { embedSourceKey } from "./html-embed-cache";

interface MediaClip {
  id: string;
  worldMatrix: Matrix2D;
  pathD: string;
}

interface MediaItem {
  el: HtmlEmbedElement | VideoElement;
  worldMatrix: Matrix2D;
  effectiveOpacity: number;
  clips: MediaClip[];
}

export interface EmbeddedMediaOverlayProps {
  elements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  zoom: number;
  viewportBox?: ViewportBox | null;
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  activeTool: string;
  interactiveMediaId?: string | null;
  canvasContainerRef?: { current: HTMLDivElement | null };
  onEmbedWheel?: (e: any) => void;
  onElementMouseDown: (e: any, el: DesignElement) => void;
}

const noop = () => {};
const NO_REF: { current: HTMLTextAreaElement | null } = { current: null };

function matrixAttr(m: Matrix2D): string | undefined {
  if (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0) {
    return undefined;
  }
  return `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;
}

function readyKeyOf(el: HtmlEmbedElement): string {
  return `${el.id}\0${embedSourceKey(el)}`;
}

export function collectMediaItems(
  list: DesignElement[],
  parentMatrix: Matrix2D,
  parentOpacity: number,
  parentClips: MediaClip[],
  out: MediaItem[]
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

    if (el.type === "html" || el.type === "video") {
      if (effectiveOpacity > 0.001) {
        out.push({ el, worldMatrix, effectiveOpacity, clips: parentClips });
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
      const childClips =
        clipped && shapeD
          ? [...parentClips, { id: `em_clip_${el.id}`, worldMatrix, pathD: shapeD }]
          : parentClips;

      const sx = (el as { scrollX?: number }).scrollX || 0;
      const sy = (el as { scrollY?: number }).scrollY || 0;
      const hasScroll = (sx !== 0 || sy !== 0) && clipped;

      if (!hasScroll) {
        collectMediaItems(el.children, worldMatrix, effectiveOpacity, childClips, out);
      } else {
        for (const child of el.children) {
          const { offsetX, offsetY } = childScrollOffset(child, el as any, sx, sy);
          const childBase =
            offsetX !== 0 || offsetY !== 0
              ? multiply(worldMatrix, translation(offsetX, offsetY))
              : worldMatrix;
          collectMediaItems([child], childBase, effectiveOpacity, childClips, out);
        }
      }
    }
  }
}

export function EmbeddedMediaOverlay({
  elements,
  doc,
  docRef,
  zoom,
  viewportBox,
  selectedIds,
  setSelectedIds,
  activeTool,
  interactiveMediaId = null,
  canvasContainerRef,
  onEmbedWheel,
  onElementMouseDown
}: EmbeddedMediaOverlayProps) {
  const items = useMemo(() => {
    const out: MediaItem[] = [];
    collectMediaItems(elements, identityMatrix(), 1, [], out);
    return out;
  }, [elements]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [readyEmbedKeys, setReadyEmbedKeys] = useState<Set<string>>(() => new Set());

  const hasHtml = items.some((item) => item.el.type === "html");
  const onEmbedWheelRef = useLiveRef(onEmbedWheel);
  const canvasContainerRefLive = useLiveRef(canvasContainerRef);

  const overlayHost = useRefEffect<SVGGElement>(() => {
    if (!hasHtml || typeof window === "undefined") return;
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
    return () => window.removeEventListener("message", onMessage);
  }, [hasHtml]);

  const registry = useMemo(() => (items.length > 0 ? buildReferenceRegistry(doc) : undefined), [doc, items.length]);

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

  const uniqueClips = new Map<string, MediaClip>();
  for (const item of visibleItems) {
    for (const clip of item.clips) {
      if (!uniqueClips.has(clip.id)) uniqueClips.set(clip.id, clip);
    }
  }

  const resolveAssetUri = (assetId: string): string | undefined =>
    (registry ? registry.getAsset(assetId) : docRef.current.assets?.find((a) => a.id === assetId))?.uri;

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

  const ctx: NodeRenderContext = {
    docRef,
    registry,
    zoom,
    rasterScale: deviceScale(zoom),
    worldBounds: new Map(),
    viewportBox: viewportBox ?? null,
    selectedIds,
    setSelectedIds,
    activeTool,
    dragOverFrameId: null,
    editingCanvasTextId: null,
    interactiveMediaId: effectiveInteractiveMediaId,
    forwardEmbedZoom: true,
    canvasTextDraft: "",
    setCanvasTextDraft: noop,
    canvasTextInputRef: NO_REF,
    onElementMouseDown,
    onStartCanvasTextEdit: noop,
    onCommitCanvasText: noop,
    onCancelCanvasText: noop,
    frameTitles: true,
    presentMode: false,
    defsPrefix: "em_"
  };

  return (
    <g ref={overlayHost} data-embedded-media-overlay="true">
      {uniqueClips.size > 0 && (
        <defs>
          {[...uniqueClips.values()].map((clip) => (
            <clipPath key={clip.id} id={clip.id}>
              <path d={clip.pathD} transform={matrixAttr(clip.worldMatrix)} />
            </clipPath>
          ))}
        </defs>
      )}
      {visibleItems.map(({ el, worldMatrix, effectiveOpacity, clips }) => {
        const wrapperMatrix = multiply(worldMatrix, translation(-el.x, -el.y));
        const shapeLocalD = getShapeLocalPath(el);
        const onDoubleClick = (e: MouseEvent) => {
          e.stopPropagation();
          setSelectedIds(new Set([el.id]));
        };

        let content: preact.VNode = (
          <g
            data-element-id={el.id}
            data-locked={el.locked ? "true" : undefined}
            transform={matrixAttr(wrapperMatrix)}
            opacity={effectiveOpacity < 1 ? effectiveOpacity : undefined}
            style={{ mixBlendMode: (el.blendMode || "normal") as any }}
          >
            {el.type === "html" ? (
              <SvgHtmlEmbedNode
                el={el}
                shapeLocalD={shapeLocalD}
                resolveAssetUri={resolveAssetUri}
                isSelected={selectedIds.has(el.id)}
                ctx={ctx}
                onDoubleClick={onDoubleClick}
              />
            ) : (
              <SvgVideoNode
                el={el}
                shapeLocalD={shapeLocalD}
                resolveAssetUri={resolveAssetUri}
                ctx={ctx}
                onDoubleClick={onDoubleClick}
              />
            )}
          </g>
        );

        for (let i = clips.length - 1; i >= 0; i--) {
          content = <g clipPath={`url(#${clips[i].id})`}>{content}</g>;
        }

        return <g key={el.id}>{content}</g>;
      })}
    </g>
  );
}
