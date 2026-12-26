import { useRef, useState } from "preact/hooks";
import { signal } from "@preact/signals";
import { useRefEffect } from "./hooks/lifecycle";
import { useSignalValue } from "./hooks/useSignalValue";
import { createPortal } from "preact/compat";
import type { ComponentChildren } from "preact";
import { X } from "lucide-react";
import { t } from "../i18n";
import type { PluginResizeMode } from "../core/plugins/plugin-contract";
import {
  clampWindowPosition,
  clampWindowSize,
  resizeWindowRect,
  type ResizeDirection,
  type WindowViewport
} from "./floating-window-geometry";

export interface FloatingWindowProps {
  title: string;
  icon?: ComponentChildren;
  onClose: () => void;
  children: ComponentChildren;
  initialX?: number;
  initialY?: number;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  resize?: PluginResizeMode;
  zIndexClass?: string;
  headerActions?: ComponentChildren;
  headerBadge?: ComponentChildren;
  hidden?: boolean;
  storageKey?: string;
  persistPositionOnly?: boolean;
}

interface StoredWindowPos {
  x: number;
  y: number;
}

interface StoredWindowRect extends StoredWindowPos {
  width: number;
  height: number;
}

function readStoredPosition(storageKey?: string): StoredWindowPos | null {
  if (!storageKey) return null;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(storageKey) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWindowPos>;
    if (
      typeof parsed.x === "number" && Number.isFinite(parsed.x) &&
      typeof parsed.y === "number" && Number.isFinite(parsed.y)
    ) {
      return { x: parsed.x, y: parsed.y };
    }
  } catch {
  }
  return null;
}

function readStoredRect(storageKey?: string): StoredWindowRect | null {
  if (!storageKey) return null;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(storageKey) : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredWindowRect>;
    if (
      typeof parsed.x === "number" && Number.isFinite(parsed.x) &&
      typeof parsed.y === "number" && Number.isFinite(parsed.y) &&
      typeof parsed.width === "number" && Number.isFinite(parsed.width) &&
      typeof parsed.height === "number" && Number.isFinite(parsed.height)
    ) {
      return parsed as StoredWindowRect;
    }
  } catch {
  }
  return null;
}

function writeStoredRect(storageKey: string | undefined, rect: StoredWindowRect): void {
  if (!storageKey) return;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(storageKey, JSON.stringify(rect));
    }
  } catch {
  }
}

function writeStoredPosition(storageKey: string | undefined, pos: StoredWindowPos): void {
  if (!storageKey) return;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(storageKey, JSON.stringify(pos));
    }
  } catch {
  }
}

function getViewport(): WindowViewport {
  if (typeof window === "undefined") return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

let nextWindowId = 1;
const focusedWindowId = signal<number | null>(null);

export function FloatingWindow({
  title,
  icon,
  onClose,
  children,
  initialX = 120,
  initialY = 80,
  width = 340,
  height,
  minWidth = 280,
  minHeight = 240,
  resize = "none",
  zIndexClass,
  headerActions,
  headerBadge,
  hidden = false,
  storageKey,
  persistPositionOnly = false
}: FloatingWindowProps) {
  const winIdRef = useRef<number>(0);
  if (winIdRef.current === 0) winIdRef.current = nextWindowId++;
  const activeWinId = useSignalValue(focusedWindowId);
  const isFocused = activeWinId === winIdRef.current;
  const bringToFront = () => {
    if (focusedWindowId.peek() !== winIdRef.current) focusedWindowId.value = winIdRef.current;
  };
  const hasExplicitHeight = Boolean(height !== undefined || resize === "vertical" || resize === "both");
  const targetWidth = width || 340;
  const targetHeight = height || 480;

  const targetKey = `${targetWidth}|${targetHeight}|${minWidth}|${minHeight}|${hasExplicitHeight}`;
  const [sharedPos, setSharedPos] = useState<StoredWindowPos | null>(() =>
    persistPositionOnly ? readStoredPosition(storageKey) : null
  );
  const [edited, setEdited] = useState<{
    key: string;
    size: { width: number; height: number };
    pos: { x: number; y: number };
  } | null>(() => {
    if (persistPositionOnly) return null;
    const saved = readStoredRect(storageKey);
    if (!saved) return null;
    const vp = getViewport();
    const clampedSize = clampWindowSize({ width: saved.width, height: saved.height }, vp, { minWidth, minHeight });
    const clampedPos = clampWindowPosition(
      { x: saved.x, y: saved.y },
      { width: clampedSize.width, height: hasExplicitHeight ? clampedSize.height : undefined },
      vp
    );
    return { key: targetKey, size: clampedSize, pos: clampedPos };
  });
  const [resizeEpoch, setResizeEpoch] = useState(0);
  void resizeEpoch;

  const vp = getViewport();
  const size =
    edited && edited.key === targetKey
      ? edited.size
      : clampWindowSize(
          { width: targetWidth, height: edited ? edited.size.height : targetHeight },
          vp,
          { minWidth, minHeight }
        );
  const hasSavedPos = persistPositionOnly ? sharedPos !== null : edited !== null;
  const posRaw = persistPositionOnly
    ? sharedPos ?? { x: initialX, y: initialY }
    : edited
      ? edited.pos
      : { x: initialX, y: initialY };
  const pos = clampWindowPosition(
    posRaw,
    { width: size.width, height: hasExplicitHeight ? size.height : undefined },
    vp,
    { fitHeight: hasSavedPos ? false : hasExplicitHeight }
  );

  const posRef = useRef(pos);
  posRef.current = pos;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const boundsRef = useRef({ minWidth, minHeight });
  boundsRef.current = { minWidth, minHeight };
  const storageKeyRef = useRef(storageKey);
  storageKeyRef.current = storageKey;
  const persistPositionOnlyRef = useRef(persistPositionOnly);
  persistPositionOnlyRef.current = persistPositionOnly;

  const setPos = (next: { x: number; y: number }) => {
    if (persistPositionOnlyRef.current) setSharedPos(next);
    setEdited({ key: targetKey, size, pos: next });
  };

  const isDraggingRef = useRef(false);
  const dragStartRef = useRef({ mouseX: 0, mouseY: 0, startX: 0, startY: 0 });

  const isResizingRef = useRef(false);
  const resizeStartRef = useRef<{
    mouseX: number;
    mouseY: number;
    direction: ResizeDirection;
    startRect: { x: number; y: number; width: number; height: number };
  }>({
    mouseX: 0,
    mouseY: 0,
    direction: "se",
    startRect: { x: 0, y: 0, width: 0, height: 0 }
  });

  const gestureCleanupRef = useRef<(() => void) | null>(null);

  const rootHost = useRefEffect<HTMLDivElement>(() => {
    if (!hidden) bringToFront();
    const onWindowResize = () => setResizeEpoch((n) => n + 1);
    window.addEventListener("resize", onWindowResize);
    return () => {
      window.removeEventListener("resize", onWindowResize);
      gestureCleanupRef.current?.();
      gestureCleanupRef.current = null;
    };
  }, [hidden]);

  const bindGesture = () => {
    gestureCleanupRef.current?.();
    const onPointerMove = (e: PointerEvent) => {
      if (isDraggingRef.current) {
        const dx = e.clientX - dragStartRef.current.mouseX;
        const dy = e.clientY - dragStartRef.current.mouseY;
        const nextPos = clampWindowPosition(
          {
            x: dragStartRef.current.startX + dx,
            y: dragStartRef.current.startY + dy
          },
          sizeRef.current,
          getViewport()
        );
        posRef.current = nextPos;
        setPos(nextPos);
      } else if (isResizingRef.current) {
        const dx = e.clientX - resizeStartRef.current.mouseX;
        const dy = e.clientY - resizeStartRef.current.mouseY;
        const nextRect = resizeWindowRect(
          resizeStartRef.current.startRect,
          { dx, dy },
          resizeStartRef.current.direction,
          getViewport(),
          boundsRef.current
        );
        posRef.current = { x: nextRect.x, y: nextRect.y };
        sizeRef.current = { width: nextRect.width, height: nextRect.height };
        if (persistPositionOnlyRef.current) setSharedPos({ x: nextRect.x, y: nextRect.y });
        setEdited({
          key: targetKey,
          size: { width: nextRect.width, height: nextRect.height },
          pos: { x: nextRect.x, y: nextRect.y }
        });
      }
    };
    const cleanupListeners = () => {
      isDraggingRef.current = false;
      isResizingRef.current = false;
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endGesture);
      window.removeEventListener("pointercancel", endGesture);
      if (gestureCleanupRef.current === cleanupListeners) gestureCleanupRef.current = null;
    };
    const endGesture = () => {
      const movedOrResized = isDraggingRef.current || isResizingRef.current;
      cleanupListeners();
      if (movedOrResized) {
        if (persistPositionOnlyRef.current) {
          writeStoredPosition(storageKeyRef.current, {
            x: posRef.current.x,
            y: posRef.current.y
          });
        } else {
          writeStoredRect(storageKeyRef.current, {
            x: posRef.current.x,
            y: posRef.current.y,
            width: sizeRef.current.width,
            height: sizeRef.current.height
          });
        }
      }
    };
    gestureCleanupRef.current = cleanupListeners;
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endGesture);
    window.addEventListener("pointercancel", endGesture);
  };

  const handleHeaderPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, a, [data-no-drag]")) return;
    e.preventDefault();
    isDraggingRef.current = true;
    bindGesture();
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startX: posRef.current.x,
      startY: posRef.current.y
    };
  };

  const handleResizePointerDown = (e: PointerEvent, direction: ResizeDirection) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    isResizingRef.current = true;
    bindGesture();
    resizeStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      direction,
      startRect: {
        x: posRef.current.x,
        y: posRef.current.y,
        width: sizeRef.current.width,
        height: sizeRef.current.height
      }
    };
  };

  const canResizeH = resize === "horizontal" || resize === "both";
  const canResizeV = resize === "vertical" || resize === "both";
  const canResizeCorners = resize === "both";

  return createPortal(
    <div
      ref={rootHost}
      data-floating-window="true"
      onPointerDownCapture={bringToFront}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${size.width}px`,
        height: hasExplicitHeight ? `${size.height}px` : undefined,
        ...(zIndexClass ? {} : { zIndex: isFocused ? 45 : 44 })
      }}
      className={`fixed ${zIndexClass ?? ""} bg-panel shadow-popover rounded-panel flex flex-col overflow-hidden font-sans animate-pop-in ${hidden ? "hidden" : ""}`}
    >
      {}
      <div
        data-floating-window-header="true"
        onPointerDown={handleHeaderPointerDown}
        className="flex items-center justify-between px-3 h-10 border-b border-rule cursor-grab active:cursor-grabbing bg-panel text-ink font-sans flex-none gap-2 select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <span className="text-ui font-medium shrink-0 truncate">{title}</span>
          {headerBadge}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {headerActions}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center justify-center w-6 h-6 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised transition-colors shrink-0"
            title={t("common.close")}
            aria-label={t("common.close")}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {}
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative z-0">
        {children}
      </div>

      {}
      {canResizeV && (
        <>
          <div
            data-resize-edge="n"
            onPointerDown={(e) => handleResizePointerDown(e, "n")}
            className={`absolute top-0 ${canResizeCorners ? "left-2.5 right-2.5" : "inset-x-0"} h-1.5 cursor-ns-resize z-20`}
            aria-hidden="true"
          />
          {canResizeCorners ? (
            <div
              data-resize-edge="s"
              onPointerDown={(e) => handleResizePointerDown(e, "s")}
              className="absolute bottom-0 left-2.5 right-3.5 h-1.5 cursor-ns-resize z-20"
              aria-hidden="true"
            />
          ) : (
            <div
              data-resize-edge="s"
              onPointerDown={(e) => handleResizePointerDown(e, "s")}
              className="absolute bottom-0 inset-x-0 h-2.5 cursor-ns-resize z-20 flex items-center justify-center group"
              aria-hidden="true"
            >
              <div className="w-8 h-1 rounded-full bg-rule-strong group-hover:bg-ink-dim transition-colors" />
            </div>
          )}
        </>
      )}

      {canResizeH && (
        <>
          <div
            data-resize-edge="w"
            onPointerDown={(e) => handleResizePointerDown(e, "w")}
            className={`absolute left-0 ${canResizeCorners ? "top-2.5 bottom-2.5" : "inset-y-0"} w-1.5 cursor-ew-resize z-20`}
            aria-hidden="true"
          />
          <div
            data-resize-edge="e"
            onPointerDown={(e) => handleResizePointerDown(e, "e")}
            className={`absolute right-0 ${canResizeCorners ? "top-2.5 bottom-3.5" : "inset-y-0"} w-1.5 cursor-ew-resize z-20`}
            aria-hidden="true"
          />
        </>
      )}

      {canResizeCorners && (
        <>
          <div
            data-resize-edge="nw"
            onPointerDown={(e) => handleResizePointerDown(e, "nw")}
            className="absolute top-0 left-0 w-2.5 h-2.5 cursor-nwse-resize z-30"
            aria-hidden="true"
          />
          <div
            data-resize-edge="ne"
            onPointerDown={(e) => handleResizePointerDown(e, "ne")}
            className="absolute top-0 right-0 w-2.5 h-2.5 cursor-nesw-resize z-30"
            aria-hidden="true"
          />
          <div
            data-resize-edge="sw"
            onPointerDown={(e) => handleResizePointerDown(e, "sw")}
            className="absolute bottom-0 left-0 w-2.5 h-2.5 cursor-nesw-resize z-30"
            aria-hidden="true"
          />
          <div
            data-resize-edge="se"
            onPointerDown={(e) => handleResizePointerDown(e, "se")}
            className="absolute bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize z-30"
            aria-hidden="true"
          />
        </>
      )}
    </div>,
    document.body
  );
}
