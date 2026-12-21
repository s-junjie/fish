import { useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { CanvasRenderer, type CameraState, type FrameStats } from "../../core/engine/canvas-renderer";
import { subscribeCamera } from "../../core/engine/camera-bus";
import { compileRenderScene, type RenderScene } from "../../core/engine/scene-graph";
import { useRefEffect } from "../hooks/lifecycle";

export interface CanvasStageProps {
  elements: DesignElement[];
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  zoom: number;
  pan: { x: number; y: number };
  isGesturing: boolean;
  backgroundColor: string;
  editingCanvasTextId?: string | null;
  hiddenIds?: ReadonlySet<string> | null;
  booleanPreview?: boolean;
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
  zoom,
  pan,
  isGesturing,
  backgroundColor,
  editingCanvasTextId,
  hiddenIds,
  booleanPreview = false,
  onElementMouseDown,
  onDoubleClickElement,
  overlaySvgRef,
  onSceneReady
}: CanvasStageProps) {
  const rendererRef = useRef<CanvasRenderer | null>(null);
  if (!rendererRef.current) rendererRef.current = new CanvasRenderer();
  const renderer = rendererRef.current;

  const cameraRef = useRef<CameraState>({ panX: pan.x, panY: pan.y, zoom });
  const lastPropsCamRef = useRef<{ panX: number; panY: number; zoom: number }>({
    panX: pan.x,
    panY: pan.y,
    zoom
  });
  const gesturingRef = useRef(isGesturing);
  const busDrivenRef = useRef(false);

  if (
    !busDrivenRef.current &&
    (lastPropsCamRef.current.panX !== pan.x ||
      lastPropsCamRef.current.panY !== pan.y ||
      lastPropsCamRef.current.zoom !== zoom)
  ) {
    cameraRef.current = { panX: pan.x, panY: pan.y, zoom };
    gesturingRef.current = isGesturing;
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

  const scene = useMemo(() => {
    const compiled = compileRenderScene(doc, elements, { booleanPreview });
    onSceneReady?.(compiled);
    return compiled;
  }, [doc, elements, booleanPreview]);

  renderer.setScene(scene);

  const hidden = useMemo(() => {
    if (!editingCanvasTextId && (!hiddenIds || hiddenIds.size === 0)) return null;
    const merged = new Set<string>(hiddenIds ?? undefined);
    if (editingCanvasTextId) merged.add(editingCanvasTextId);
    return merged;
  }, [editingCanvasTextId, hiddenIds]);
  renderer.setHiddenIds(hidden);

  const bgPropRef = useRef<string>(backgroundColor);
  bgPropRef.current = backgroundColor;
  const lastBgPropRef = useRef<string | null>(null);
  if (lastBgPropRef.current !== backgroundColor) {
    lastBgPropRef.current = backgroundColor;
    renderer.setBackground(resolveCssBackground(backgroundColor, canvasElRef.current));
  }

  if (canvasElRef.current) {
    scheduleDraw();
  }

  const canvasHost = useRefEffect<HTMLCanvasElement>((el) => {
    canvasElRef.current = el;
    renderer.attach(el);

    const syncBackground = () => {
      renderer.setBackground(resolveCssBackground(bgPropRef.current, el));
      scheduleDraw();
    };

    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      renderer.resize(rect.width || window.innerWidth, rect.height || window.innerHeight, dpr);
      renderer.setBackground(resolveCssBackground(bgPropRef.current, el));
      scheduleDraw();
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
    const unsubCam = subscribeCamera((cam, gesturing) => {
      busDrivenRef.current = gesturing;
      cameraRef.current = cam;
      gesturingRef.current = gesturing;
      const svg = overlaySvgRef?.current;
      if (svg) {
        svg.style.transform = `translate(${cam.panX}px, ${cam.panY}px) scale(${cam.zoom})`;
      }
      scheduleDraw();
    });

    if (typeof window !== "undefined") {
      window.__fishEngineStats = () => renderer.getStats();
    }

    return () => {
      ro?.disconnect();
      themeMo?.disconnect();
      unsubAsync();
      unsubCam();
      if (rafIdRef.current && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
      if (typeof window !== "undefined" && window.__fishEngineStats) {
        delete window.__fishEngineStats;
      }
      renderer.detach();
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
      data-canvas-stage="true"
      onMouseDown={handleMouseDown}
      onDblClick={handleDblClick}
      className="absolute inset-0 w-full h-full block"
    />
  );
}

function resolveCssBackground(color: string, el?: HTMLElement | null): string {
  if (!color || !color.includes("var(")) return color || "#f5f5f5";
  if (typeof window !== "undefined" && typeof getComputedStyle === "function") {
    const target = el?.parentElement ?? document.documentElement;
    const computed = getComputedStyle(target).backgroundColor;
    if (computed && computed !== "rgba(0, 0, 0, 0)" && computed !== "transparent") {
      return computed;
    }
  }
  return "#f5f5f5";
}
