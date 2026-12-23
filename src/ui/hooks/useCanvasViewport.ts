import { useState, useRef, useCallback } from "preact/hooks";
import { useHostLifecycle } from "./lifecycle";
import type { Rect } from "../../core/geometry/bounds";
import { fitRect } from "../../core/geometry/fit";
import { clampZoom, wheelZoomFactor, zoomStep, MIN_ZOOM, MAX_ZOOM, visibleRectOf, centerInRect } from "../../core/geometry/viewport";
import { publishCamera } from "../../core/engine/camera-bus";

const FIT_MARGIN = 48;

interface Camera {
  zoom: number;
  pan: { x: number; y: number };
}

export function useCanvasViewport() {
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.8);
  const [pan, setPan] = useState({ x: 390, y: 80 });
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [isCanvasPanning, setIsCanvasPanning] = useState(false);
  const isDraggingCanvas = useRef(false);
  const lastMousePos = useRef({ x: 0, y: 0 });

  const pendingRef = useRef<Camera | null>(null);
  const frameRef = useRef(0);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);
  if (!pendingRef.current) {
    zoomRef.current = zoom;
    panRef.current = pan;
  }

  const flushPending = useCallback(() => {
    frameRef.current = 0;
    const next = pendingRef.current;
    pendingRef.current = null;
    if (!next) return;
    setZoom(next.zoom);
    setPan(next.pan);
  }, []);

  const scheduleCamera = useCallback(
    (next: Camera) => {
      pendingRef.current = next;
      zoomRef.current = next.zoom;
      panRef.current = next.pan;
      publishCamera({ panX: next.pan.x, panY: next.pan.y, zoom: next.zoom }, true);
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        if (!isDraggingCanvas.current) {
          publishCamera({ panX: panRef.current.x, panY: panRef.current.y, zoom: zoomRef.current }, false);
        }
      }, 120);
      if (frameRef.current) return;
      frameRef.current =
        typeof requestAnimationFrame === "function"
          ? requestAnimationFrame(flushPending)
          : (setTimeout(flushPending, 16) as unknown as number);
    },
    [flushPending]
  );

  const currentCamera = useCallback(
    (): Camera => pendingRef.current ?? { zoom: zoomRef.current, pan: panRef.current },
    []
  );

  const commitCamera = useCallback((next: Camera) => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    pendingRef.current = null;
    zoomRef.current = next.zoom;
    panRef.current = next.pan;
    publishCamera({ panX: next.pan.x, panY: next.pan.y, zoom: next.zoom }, false);
    setZoom(next.zoom);
    setPan(next.pan);
  }, []);

  useHostLifecycle(() => () => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (frameRef.current) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frameRef.current);
      else clearTimeout(frameRef.current);
    }
    frameRef.current = 0;
  });

  const containerRectRef = useRef<DOMRect | null>(null);
  useHostLifecycle(() => {
    const invalidate = () => {
      containerRectRef.current = null;
    };
    window.addEventListener("resize", invalidate);
    return () => window.removeEventListener("resize", invalidate);
  });

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const camera = currentCamera();
    if (e.ctrlKey || e.metaKey) {
      const container = canvasContainerRef.current;
      if (!container) return;
      const rect = (containerRectRef.current ??= container.getBoundingClientRect());
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const zoomFactor = wheelZoomFactor(e.deltaY, e.deltaMode);
      const nextZoom = clampZoom(camera.zoom * zoomFactor);

      const worldX = (mouseX - camera.pan.x) / camera.zoom;
      const worldY = (mouseY - camera.pan.y) / camera.zoom;

      scheduleCamera({
        zoom: nextZoom,
        pan: { x: mouseX - worldX * nextZoom, y: mouseY - worldY * nextZoom }
      });
    } else {
      scheduleCamera({
        zoom: camera.zoom,
        pan: { x: camera.pan.x - e.deltaX, y: camera.pan.y - e.deltaY }
      });
    }
  };

  const startCanvasPan = (clientX: number, clientY: number) => {
    isDraggingCanvas.current = true;
    setIsCanvasPanning(true);
    lastMousePos.current = { x: clientX, y: clientY };
  };

  const updateCanvasPan = (clientX: number, clientY: number) => {
    if (!isDraggingCanvas.current) return false;
    const dx = clientX - lastMousePos.current.x;
    const dy = clientY - lastMousePos.current.y;
    lastMousePos.current = { x: clientX, y: clientY };
    const camera = currentCamera();
    scheduleCamera({ zoom: camera.zoom, pan: { x: camera.pan.x + dx, y: camera.pan.y + dy } });
    return true;
  };

  const endCanvasPan = () => {
    isDraggingCanvas.current = false;
    setIsCanvasPanning(false);
    flushPending();
    publishCamera({ panX: panRef.current.x, panY: panRef.current.y, zoom: zoomRef.current }, false);
  };

  const unobstructedArea = useCallback((): Rect => {
    const container = canvasContainerRef.current;
    const view = container?.getBoundingClientRect();
    const width = view?.width ?? window.innerWidth;
    const height = view?.height ?? window.innerHeight;
    const originX = view?.left ?? 0;
    const originY = view?.top ?? 0;
    let left = 0;
    let top = 0;
    let right = width;
    let bottom = height;
    for (const panel of document.querySelectorAll<HTMLElement>("[data-ui-panel]")) {
      const box = panel.getBoundingClientRect();
      const l = box.left - originX;
      const r = box.right - originX;
      const t = box.top - originY;
      const b = box.bottom - originY;
      if (Math.min(r, right) <= Math.max(l, left) || Math.min(b, bottom) <= Math.max(t, top)) continue;
      if (panel.dataset.uiPanel === "left") left = Math.max(left, r);
      else if (panel.dataset.uiPanel === "right") right = Math.min(right, l);
      else if (panel.dataset.uiPanel === "dock") bottom = Math.min(bottom, t);
      else if (panel.dataset.uiPanel === "top") top = Math.max(top, b);
    }
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }, []);

  const fitBounds = useCallback(
    (bounds: Rect | null) => {
      const fit = fitRect(bounds, unobstructedArea(), {
        margin: FIT_MARGIN,
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM
      });
      if (!fit) return;
      commitCamera({ zoom: fit.zoom, pan: fit.pan });
    },
    [unobstructedArea, commitCamera]
  );

  const focusOn = useCallback(
    (bounds: Rect | null) => {
      if (!bounds) return;
      const area = unobstructedArea();
      if (area.width <= 0 || area.height <= 0) return;
      const current = zoomRef.current;
      const usableWidth = Math.max(1, area.width - FIT_MARGIN * 2);
      const usableHeight = Math.max(1, area.height - FIT_MARGIN * 2);
      const fits =
        bounds.width <= 0 || bounds.height <= 0
          ? current
          : clampZoom(Math.min(usableWidth / bounds.width, usableHeight / bounds.height));
      const nextZoom = Math.min(current, fits);
      commitCamera({
        zoom: nextZoom,
        pan: {
          x: area.x + area.width / 2 - (bounds.x + bounds.width / 2) * nextZoom,
          y: area.y + area.height / 2 - (bounds.y + bounds.height / 2) * nextZoom
        }
      });
    },
    [unobstructedArea, commitCamera]
  );

  const zoomToActualSize = useCallback(() => {
    const area = unobstructedArea();
    if (area.width <= 0 || area.height <= 0) return;
    const camera = currentCamera();
    const focusX = area.x + area.width / 2;
    const focusY = area.y + area.height / 2;
    const worldX = (focusX - camera.pan.x) / camera.zoom;
    const worldY = (focusY - camera.pan.y) / camera.zoom;
    commitCamera({ zoom: 1, pan: { x: focusX - worldX, y: focusY - worldY } });
  }, [unobstructedArea, currentCamera, commitCamera]);

  const zoomByStep = useCallback(
    (direction: 1 | -1) => {
      const area = unobstructedArea();
      if (area.width <= 0 || area.height <= 0) return;
      const camera = currentCamera();
      const focusX = area.x + area.width / 2;
      const focusY = area.y + area.height / 2;
      const next = zoomStep(camera.zoom, direction);
      if (next === camera.zoom) return;
      const worldX = (focusX - camera.pan.x) / camera.zoom;
      const worldY = (focusY - camera.pan.y) / camera.zoom;
      commitCamera({ zoom: next, pan: { x: focusX - worldX * next, y: focusY - worldY * next } });
    },
    [unobstructedArea, currentCamera, commitCamera]
  );

  const visibleWorldRect = useCallback((): Rect => {
    const raw = unobstructedArea();
    const area =
      raw.width > 0 && raw.height > 0
        ? raw
        : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    return visibleRectOf(area, zoomRef.current, panRef.current);
  }, [unobstructedArea]);

  const revealBounds = useCallback(
    (bounds: Rect | null) => {
      if (!bounds) return;
      const area = unobstructedArea();
      if (area.width <= 0 || area.height <= 0) return;
      const camera = currentCamera();
      const view = visibleRectOf(area, camera.zoom, camera.pan);
      const inside =
        bounds.x >= view.x &&
        bounds.y >= view.y &&
        bounds.x + bounds.width <= view.x + view.width &&
        bounds.y + bounds.height <= view.y + view.height;
      if (inside) return;

      const pad = Math.min(FIT_MARGIN / camera.zoom, view.width * 0.1, view.height * 0.1);
      let shiftX = 0;
      let shiftY = 0;

      if (bounds.width + pad * 2 <= view.width) {
        if (bounds.x < view.x + pad) shiftX = bounds.x - (view.x + pad);
        else if (bounds.x + bounds.width > view.x + view.width - pad) {
          shiftX = bounds.x + bounds.width - (view.x + view.width - pad);
        }
      } else {
        shiftX = bounds.x + bounds.width / 2 - (view.x + view.width / 2);
      }

      if (bounds.height + pad * 2 <= view.height) {
        if (bounds.y < view.y + pad) shiftY = bounds.y - (view.y + pad);
        else if (bounds.y + bounds.height > view.y + view.height - pad) {
          shiftY = bounds.y + bounds.height - (view.y + view.height - pad);
        }
      } else {
        shiftY = bounds.y + bounds.height / 2 - (view.y + view.height / 2);
      }

      if (shiftX === 0 && shiftY === 0) return;
      commitCamera({
        zoom: camera.zoom,
        pan: {
          x: camera.pan.x - shiftX * camera.zoom,
          y: camera.pan.y - shiftY * camera.zoom
        }
      });
    },
    [unobstructedArea, currentCamera, commitCamera]
  );

  const dropTopLeft = useCallback(
    (size: { width: number; height: number }) => centerInRect(visibleWorldRect(), size),
    [visibleWorldRect]
  );

  return {
    canvasContainerRef,
    zoom,
    setZoom,
    pan,
    setPan,
    isSpacePressed,
    setIsSpacePressed,
    isCanvasPanning,
    setIsCanvasPanning,
    isDraggingCanvas,
    handleWheel,
    startCanvasPan,
    updateCanvasPan,
    endCanvasPan,
    fitBounds,
    focusOn,
    zoomByStep,
    zoomToActualSize,
    visibleWorldRect,
    revealBounds,
    dropTopLeft
  };
}
