import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";

export interface Placement {
  left: number;
  top: number;
}

interface AnchoredPositionParams {
  anchorRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLElement | null>;
  compute: (anchor: HTMLElement, panel: HTMLElement) => Placement | null;
  deps?: unknown[];
}

export function useAnchoredPosition({
  anchorRef,
  panelRef,
  compute,
  deps = []
}: AnchoredPositionParams): Placement | null {
  const [pos, setPos] = useState<Placement | null>(null);

  const placeRef = useRef<() => void>(() => {});
  placeRef.current = () => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;
    const next = compute(anchor, panel);
    if (!next) return;
    setPos((cur) =>
      cur && Math.abs(cur.left - next.left) < 0.5 && Math.abs(cur.top - next.top) < 0.5 ? cur : next
    );
  };

  useLayoutEffect(() => {
    placeRef.current();
    const el = panelRef.current;
    const observer =
      el && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => placeRef.current())
        : null;
    if (el && observer) observer.observe(el);
    const onViewportChange = () => placeRef.current();
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorRef, panelRef, ...deps]);

  return pos;
}

export const SIDE_PANEL_MARGIN = 8;
export const SIDE_PANEL_GAP = 10;
export const SIDE_PANEL_BOTTOM = 20;

export const HOST_POPOVER_SELECTOR = "[data-host-popover], [data-style-picker-popover]";

export function sidePanelLeft(
  bounds: { left: number; right: number },
  width: number,
  gap = SIDE_PANEL_GAP,
  margin = SIDE_PANEL_MARGIN
): number {
  const preferred = bounds.left - width - gap;
  if (preferred >= margin) return preferred;
  return Math.max(margin, Math.min(bounds.right + gap, window.innerWidth - width - margin));
}

export function sidePanelCompute(
  width: number,
  fallbackHeight: number,
  hostSelector?: string | null
) {
  return (anchor: HTMLElement, panel: HTMLElement): Placement | null => {
    const a = anchor.getBoundingClientRect();
    if (a.width === 0 && a.height === 0 && a.top === 0 && a.left === 0) return null;
    const host = hostSelector === null ? null : anchor.closest(hostSelector ?? HOST_POPOVER_SELECTOR);
    const bounds = host ? host.getBoundingClientRect() : a;
    const left = sidePanelLeft(bounds, width);

    const height = panel.offsetHeight || fallbackHeight;
    const fitsBelow = a.top + height <= window.innerHeight - SIDE_PANEL_BOTTOM;
    const fitsAbove = a.top - height >= SIDE_PANEL_MARGIN;
    const top = fitsBelow
      ? a.top
      : fitsAbove
        ? a.top - height
        : Math.max(SIDE_PANEL_MARGIN, window.innerHeight - height - SIDE_PANEL_BOTTOM);
    return { left, top };
  };
}

export function placementStyle(
  pos: Placement | null,
  width: number,
  extra?: Record<string, string | number | undefined>
): Record<string, string | number | undefined> {
  return {
    left: pos?.left ?? -9999,
    top: pos?.top ?? -9999,
    width,
    visibility: pos ? "visible" : "hidden",
    ...extra
  };
}
