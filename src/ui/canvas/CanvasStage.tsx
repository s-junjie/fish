import { useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { setActiveRenderScene } from "../../core/engine/active-scene";
import type { BitmapCache } from "../../core/engine/bitmap-cache";
import { CanvasRenderer, type CameraState, type FrameStats } from "../../core/engine/canvas-renderer";
import { subscribeCamera } from "../../core/engine/camera-bus";
import { subscribeDragPreview } from "../../core/engine/drag-bus";
import { hasAnimatedShaderPaints, isShaderPreviewPlaying, setShaderPreviewPlaying } from "../../core/engine/canvas2d-shader";
import { compileRenderScene, type RenderScene } from "../../core/engine/scene-graph";
import { subscribeAsyncFontLoaded } from "../../core/geometry/text-measure";
import { useRefEffect } from "../hooks/lifecycle";

export interface CanvasStageProps {
  elements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  scene?: RenderScene | null;
  pageId?: string | null;
  zoom: number;
  pan: { x: number; y: number };
  isGesturing: boolean;
  backgroundColor: string;
  editingCanvasTextId?: string | null;
  hiddenIds?: ReadonlySet<string> | null;
  excludedIds?: ReadonlySet<string> | null;
  selectedIds?: ReadonlySet<string> | null;
  booleanPreview?: boolean;
  isOverlayLayer?: boolean;
  directRender?: boolean;
  presentMode?: boolean;
  sharedBitmaps?: BitmapCache | null;
  applyNodeState?: (el: DesignElement) => DesignElement;
  onElementMouseDown: (e: MouseEvent, el: DesignElement) => void;
  onDoubleClickElement?: (e: MouseEvent, el: DesignElement) => void;
  overlaySvgRef?: { current: SVGSVGElement | null };
  onSceneReady?: (scene: RenderScene) => void;
}

declare global {
  interface Window {
    __fishEngineStats?: () => FrameStats | null;
  }
}

export function CanvasStage({
  elements,
  doc,
  scene: externalScene,
  pageId,
  zoom,
  pan,
  isGesturing,
  backgroundColor,
  editingCanvasTextId,
  hiddenIds,
  excludedIds,
  selectedIds,
  booleanPreview = false,
  isOverlayLayer = false,
  directRender = false,
  presentMode = false,
  sharedBitmaps,
  applyNodeState,
  onElementMouseDown,
  onDoubleClickElement,
  overlaySvgRef,
  onSceneReady
}: CanvasStageProps) {
  const rendererRef = useRef<CanvasRenderer | null>(null);
  if (!rendererRef.current) rendererRef.current = new CanvasRenderer(sharedBitmaps ?? undefined);
  const renderer = rendererRef.current;

  const cameraRef = useRef<CameraState>({ panX: pan.x, panY: pan.y, zoom });
  const lastPropsCamRef = useRef<{ panX: number; panY: number; zoom: number }>({
    panX: pan.x,
    panY: pan.y,
    zoom
  });
  const gesturingRef = useRef(isGesturing);
  const directRenderRef = useRef(directRender);
  directRenderRef.current = directRender;
  const busDrivenRef = useRef(false);
  const dragBusDrivenRef = useRef(false);

  if (!busDrivenRef.current) {
    gesturingRef.current = isGesturing;
    if (
      lastPropsCamRef.current.panX !== pan.x ||
      lastPropsCamRef.current.panY !== pan.y ||
      lastPropsCamRef.current.zoom !== zoom
    ) {
      cameraRef.current = { panX: pan.x, panY: pan.y, zoom };
    }
  }
  lastPropsCamRef.current = { panX: pan.x, panY: pan.y, zoom };

  const rafIdRef = useRef<number>(0);
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);

  const scheduleDraw = () => {
    if (rafIdRef.current) return;
    if (typeof requestAnimationFrame !== "function") {
      renderer.render(cameraRef.current, gesturingRef.current);
      return;
    }
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = 0;
      const needsMore = renderer.render(cameraRef.current, gesturingRef.current);
      if (needsMore) scheduleDraw();
    });
  };

  const compiledScene = useMemo(() => {
    if (externalScene) return externalScene;
    return compileRenderScene(doc, elements, { booleanPreview, applyNodeState });
  }, [externalScene, doc, elements, booleanPreview, applyNodeState]);
  onSceneReady?.(compiledScene);
  const scene = compiledScene;
  if (!isOverlayLayer && !presentMode) {
    setActiveRenderScene(scene);
  }

  const hidden = useMemo(() => {
    if (!editingCanvasTextId && (!hiddenIds || hiddenIds.size === 0)) return null;
    const merged = new Set<string>(hiddenIds ?? undefined);
    if (editingCanvasTextId) merged.add(editingCanvasTextId);
    return merged;
  }, [editingCanvasTextId, hiddenIds]);
  renderer.setDirectMode(directRender);
  renderer.setHiddenIds(hidden);
  renderer.setAnimatedShaderIds(presentMode || directRender ? null : selectedIds ?? null);
  renderer.setScene(scene, pageId);
  if (!dragBusDrivenRef.current && !renderer.isDragClearPending()) {
    renderer.setExcludedIds(excludedIds ?? null);
  }

  const previewPlaying = !presentMode && !directRender && isShaderPreviewPlaying();
  const selectedHasAnimatedShader =
    previewPlaying && scene.hasAnimatedShaders && selectionHasAnimatedShader(scene, selectedIds);
  if (previewPlaying && !isOverlayLayer && !selectedHasAnimatedShader) {
    queueMicrotask(() => {
      if (isShaderPreviewPlaying()) setShaderPreviewPlaying(false);
    });
  }

  const bgPropRef = useRef<string>(backgroundColor);
  bgPropRef.current = backgroundColor;
  const lastBgPropRef = useRef<string | null>(null);
  if (lastBgPropRef.current !== backgroundColor) {
    lastBgPropRef.current = backgroundColor;
    renderer.setBackground(resolveCssBackground(backgroundColor, canvasElRef.current));
  }

  const lastPageIdRef = useRef<string | null>(null);
  const pageChanged = pageId !== undefined && lastPageIdRef.current !== null && pageId !== lastPageIdRef.current;
  if (pageId !== undefined) lastPageIdRef.current = pageId;
  const lastDrawSigRef = useRef<string>("");
  const effectiveExcluded = dragBusDrivenRef.current ? null : excludedIds;
  const excludedKey =
    !effectiveExcluded || effectiveExcluded.size === 0
      ? ""
      : effectiveExcluded.size <= 32
        ? Array.from(effectiveExcluded).join(",")
        : `n:${effectiveExcluded.size}`;
  const shaderSelKey =
    previewPlaying && selectedIds && selectedIds.size > 0
      ? selectedIds.size <= 32
        ? Array.from(selectedIds).join(",")
        : `n:${selectedIds.size}`
      : "";
  const drawSig = `${pageId ?? ""}|${scene.revision}|${cameraRef.current.panX.toFixed(2)}|${cameraRef.current.panY.toFixed(2)}|${cameraRef.current.zoom.toFixed(4)}|${gesturingRef.current ? 1 : 0}|${backgroundColor}|${hidden ? Array.from(hidden).join(",") : ""}|${excludedKey}|${shaderSelKey}`;
  const drawSigRef = useRef(drawSig);
  drawSigRef.current = drawSig;
  const drawNow = (forceGesturing?: boolean) => {
    if (rafIdRef.current && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    lastDrawSigRef.current = drawSigRef.current;
    const needsMore = renderer.render(cameraRef.current, forceGesturing ?? gesturingRef.current);
    if (needsMore) scheduleDraw();
  };
  const hasExcluded = Boolean(effectiveExcluded && effectiveExcluded.size > 0);
  if (canvasElRef.current && (lastDrawSigRef.current !== drawSig || pageChanged)) {
    lastDrawSigRef.current = drawSig;
    if (hasExcluded || directRender || pageChanged) {
      drawNow(hasExcluded ? true : undefined);
    } else {
      scheduleDraw();
    }
  }

  const canvasHost = useRefEffect<HTMLCanvasElement>((el) => {
    canvasElRef.current = el;
    renderer.attach(el, { alpha: bgPropRef.current === "transparent" });

    const syncBackground = () => {
      renderer.setBackground(resolveCssBackground(bgPropRef.current, el));
      if (directRenderRef.current) drawNow();
      else scheduleDraw();
    };

    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      const resized = renderer.resize(rect.width || window.innerWidth, rect.height || window.innerHeight, dpr);
      renderer.setBackground(resolveCssBackground(bgPropRef.current, el));
      if (directRenderRef.current || resized) {
        drawNow();
      } else if (lastDrawSigRef.current === "") {
        scheduleDraw();
      }
    };

    syncSize();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncSize) : null;
    ro?.observe(el);

    const themeMo =
      typeof MutationObserver !== "undefined" && typeof document !== "undefined"
        ? new MutationObserver(syncBackground)
        : null;
    if (themeMo && document.documentElement) {
      themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
    }

    const unsubAsync = renderer.onAsyncUpdate(scheduleDraw);
    const onFontsLoaded = () => {
      renderer.invalidateTextTiles();
      scheduleDraw();
    };
    const unsubFontMeasure = subscribeAsyncFontLoaded(onFontsLoaded);
    if (typeof document !== "undefined" && document.fonts?.addEventListener) {
      document.fonts.addEventListener("loadingdone", onFontsLoaded);
    }
    const unsubCam = !presentMode
      ? subscribeCamera((cam, gesturing) => {
          busDrivenRef.current = gesturing;
          cameraRef.current = cam;
          gesturingRef.current = gesturing;
          const svg = overlaySvgRef?.current;
          if (svg) {
            svg.style.transform = `translate(${cam.panX}px, ${cam.panY}px) scale(${cam.zoom})`;
          }
          scheduleDraw();
        })
      : null;
    const unsubDrag = !presentMode
      ? subscribeDragPreview((drag) => {
          dragBusDrivenRef.current = drag.active;
          if (drag.active && drag.rootIds) {
            renderer.setDragPreview(drag.rootIds, drag.dx, drag.dy);
            if (rafIdRef.current && typeof cancelAnimationFrame === "function") {
              cancelAnimationFrame(rafIdRef.current);
              rafIdRef.current = 0;
            }
            const needsMore = renderer.render(cameraRef.current, true);
            if (needsMore) scheduleDraw();
          } else if (drag.deferUntilSceneUpdate) {
            renderer.deferClearDragPreview();
          } else {
            renderer.setDragPreview(null, 0, 0);
            scheduleDraw();
          }
        })
      : null;

    if (!isOverlayLayer && !presentMode && typeof window !== "undefined") {
      window.__fishEngineStats = () => renderer.getStats();
    }

    return () => {
      ro?.disconnect();
      themeMo?.disconnect();
      unsubAsync();
      unsubFontMeasure();
      if (typeof document !== "undefined" && document.fonts?.removeEventListener) {
        document.fonts.removeEventListener("loadingdone", onFontsLoaded);
      }
      unsubCam?.();
      unsubDrag?.();
      if (rafIdRef.current && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      if (!isOverlayLayer && !presentMode && typeof window !== "undefined" && window.__fishEngineStats) {
        delete window.__fishEngineStats;
      }
      renderer.detach();
      if (!isOverlayLayer && !presentMode) {
        setActiveRenderScene(null);
      }
      if (canvasElRef.current === el) canvasElRef.current = null;
    };
  }, []);

  const hitAtPointer = (e: MouseEvent): DesignElement | null => {
    const el = canvasElRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cam = cameraRef.current;
    const wx = (e.clientX - rect.left - cam.panX) / Math.max(1e-4, cam.zoom);
    const wy = (e.clientY - rect.top - cam.panY) / Math.max(1e-4, cam.zoom);
    return renderer.hitTest(wx, wy, { zoom: cam.zoom });
  };

  const handleMouseDown = (e: MouseEvent) => {
    const hit = hitAtPointer(e);
    if (hit) {
      onElementMouseDown(e, hit);
    }
  };

  const handleDblClick = (e: MouseEvent) => {
    const hit = hitAtPointer(e);
    if (hit && onDoubleClickElement) {
      onDoubleClickElement(e, hit);
    }
  };

  return (
    <canvas
      ref={canvasHost}
      data-canvas-stage={isOverlayLayer ? "overlay" : "true"}
      onMouseDown={isOverlayLayer ? undefined : handleMouseDown}
      onDblClick={isOverlayLayer ? undefined : handleDblClick}
      className={
        isOverlayLayer
          ? "absolute inset-0 w-full h-full block pointer-events-none"
          : "absolute inset-0 w-full h-full block"
      }
    />
  );
}

function selectionHasAnimatedShader(
  scene: RenderScene,
  selectedIds?: ReadonlySet<string> | null
): boolean {
  if (!selectedIds || selectedIds.size === 0) return false;
  for (const id of selectedIds) {
    const node = scene.byId.get(id);
    if (!node) continue;
    for (let k = node.index; k <= node.subtreeEndIndex; k++) {
      const n = scene.nodes[k];
      if (hasAnimatedShaderPaints(n.fills, n.strokes)) return true;
    }
  }
  return false;
}

function resolveCssBackground(color: string, el?: HTMLElement | null): string {
  if (!color || !color.includes("var(")) return color || "#f5f5f5";
  if (typeof window !== "undefined" && typeof getComputedStyle === "function") {
    const varMatch = color.match(/var\(\s*(--[\w-]+)\s*\)/);
    if (varMatch) {
      const raw = getComputedStyle(el ?? document.documentElement).getPropertyValue(varMatch[1]).trim();
      const parts = raw.split(/[\s,]+/).filter(Boolean);
      if (parts.length === 3 && parts.every((p) => Number.isFinite(Number(p)))) {
        return `rgb(${parts.join(", ")})`;
      }
      if (raw) return raw;
    }
    const target = el?.parentElement ?? document.documentElement;
    const computed = getComputedStyle(target).backgroundColor;
    if (computed && computed !== "rgba(0, 0, 0, 0)" && computed !== "transparent") {
      return computed;
    }
  }
  return "#f5f5f5";
}
