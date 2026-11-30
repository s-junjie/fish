import { useRef } from "preact/hooks";
import { useRefEffect } from "./lifecycle";

const DEPTH = new Map<HTMLElement, number>();

function swallowPressRest(): void {
  const stop = (e: Event) => e.stopPropagation();
  const release = () => {
    document.removeEventListener("mousedown", stop, true);
    document.removeEventListener("click", stop, true);
  };
  document.addEventListener("mousedown", stop, true);
  document.addEventListener("click", stop, true);
  document.addEventListener("click", () => setTimeout(release, 0), { once: true, capture: true });
  setTimeout(release, 500);
}

function nextDepth(): number {
  let top = 0;
  for (const value of DEPTH.values()) if (value > top) top = value;
  return top + 1;
}

function isBelowPane(mine: HTMLElement | null): boolean {
  if (!mine) return false;
  const mineDepth = DEPTH.get(mine);
  if (mineDepth === undefined) return false;
  for (const [panel, depth] of DEPTH) if (depth > mineDepth || (depth === mineDepth && panel !== mine)) return true;
  return false;
}

function hasPaneBeneath(mine: HTMLElement | null): boolean {
  if (!mine) return false;
  const mineDepth = DEPTH.get(mine);
  if (mineDepth === undefined) return false;
  for (const [panel, depth] of DEPTH) if (panel !== mine && depth <= mineDepth) return true;
  return false;
}

function isNestedResponder(mine: HTMLElement | null): boolean {
  if (!mine) return false;
  const mineDepth = DEPTH.get(mine);
  if (mineDepth === undefined) return false;
  for (const [panel, depth] of DEPTH) if (depth > mineDepth && panel !== mine) return true;
  return false;
}

export function useDismiss(
  close: () => void,
  panel: { current: HTMLElement | null },
  anchor?: { current: HTMLElement | null },
  keepInside?: readonly string[],
  pickerAbove?: () => boolean,
  ignorePress?: () => boolean,
  swallowWhen?: () => boolean
): (el: HTMLElement | null) => void {
  const live = useRef({ close, anchor, keepInside, pickerAbove, ignorePress, swallowWhen });
  live.current = { close, anchor, keepInside, pickerAbove, ignorePress, swallowWhen };

  return useRefEffect<HTMLElement>((el) => {
    panel.current = el;
    const standsDown = () => !!live.current.pickerAbove?.();

    const onPointerDown = (e: PointerEvent) => {
      if (live.current.ignorePress?.()) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (el.contains(target)) return;
      if (live.current.anchor?.current?.contains(target)) return;
      if (live.current.keepInside?.some((sel) => target.closest?.(sel))) return;
      if (standsDown()) return;
      if (isBelowPane(el)) return;
      if (live.current.swallowWhen?.() ?? (isNestedResponder(el) || hasPaneBeneath(el))) swallowPressRest();
      live.current.close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
      if (e.key !== "Escape") return;
      if (standsDown()) return;
      live.current.close();
    };
    if (!DEPTH.has(el)) DEPTH.set(el, nextDepth());
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      DEPTH.delete(el);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      if (panel.current === el) panel.current = null;
    };
  });
}
