import type { PanelPos } from "./workspace-state";

export interface PanelDragOptions {
  enabled: boolean;
  getStartPos: () => PanelPos;
  onMove: (pos: PanelPos, persist: boolean) => void;
  minY?: number;
  minVisibleWidth?: number;
  minVisibleHeight?: number;
}

export function clampFloatingPos(
  pos: PanelPos,
  minY = 58,
  minVisibleWidth = 120,
  minVisibleHeight = 80
): PanelPos {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  return {
    x: Math.round(Math.max(8, Math.min(vw - minVisibleWidth, pos.x))),
    y: Math.round(Math.max(minY, Math.min(vh - minVisibleHeight, pos.y)))
  };
}

export function startPanelDrag(e: PointerEvent, options: PanelDragOptions): void {
  if (!options.enabled || e.button !== 0) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, input, select, textarea, a, [data-no-drag]")) return;
  e.preventDefault();
  const startX = e.clientX;
  const startY = e.clientY;
  const base = options.getStartPos();
  let last = base;

  const onMove = (ev: PointerEvent) => {
    last = clampFloatingPos(
      { x: base.x + ev.clientX - startX, y: base.y + ev.clientY - startY },
      options.minY,
      options.minVisibleWidth,
      options.minVisibleHeight
    );
    options.onMove(last, false);
  };

  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    options.onMove(last, true);
  };

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}
