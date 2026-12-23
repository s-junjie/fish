export const DRAG_AUTOSCROLL_EDGE_PX = 40;
export const DRAG_AUTOSCROLL_MAX_PX = 14;
export const DRAG_AUTOSCROLL_MIN_RATIO = 0.15;
export const DRAG_AUTOSCROLL_HORIZONTAL_SLACK_PX = 32;

export interface VerticalBounds {
  top: number;
  bottom: number;
}

export interface AutoScrollRect extends VerticalBounds {
  left: number;
  right: number;
}

export function dragAutoScrollDelta(
  clientY: number,
  rect: VerticalBounds,
  edgePx = DRAG_AUTOSCROLL_EDGE_PX,
  maxSpeedPx = DRAG_AUTOSCROLL_MAX_PX
): number {
  if (edgePx <= 0 || maxSpeedPx <= 0 || rect.bottom <= rect.top) return 0;

  const distTop = clientY - rect.top;
  if (distTop < edgePx) {
    const ratio = Math.min(1, Math.max(DRAG_AUTOSCROLL_MIN_RATIO, (edgePx - distTop) / edgePx));
    return -Math.max(1, Math.round(ratio * maxSpeedPx));
  }

  const distBottom = rect.bottom - clientY;
  if (distBottom < edgePx) {
    const ratio = Math.min(1, Math.max(DRAG_AUTOSCROLL_MIN_RATIO, (edgePx - distBottom) / edgePx));
    return Math.max(1, Math.round(ratio * maxSpeedPx));
  }

  return 0;
}

export function dragAutoScrollDeltaInRect(
  clientX: number,
  clientY: number,
  rect: AutoScrollRect,
  horizontalSlack = DRAG_AUTOSCROLL_HORIZONTAL_SLACK_PX
): number {
  if (clientX < rect.left - horizontalSlack || clientX > rect.right + horizontalSlack) return 0;
  return dragAutoScrollDelta(clientY, rect);
}

export interface DragAutoScroller {
  update: (clientX: number, clientY: number) => void;
  stop: () => void;
}

export function createDragAutoScroller(
  getContainer: () => HTMLElement | null,
  onScrollStep?: () => void
): DragAutoScroller {
  let rafId = 0;
  let lastPointer: { x: number; y: number } | null = null;

  const computeStep = (): { el: HTMLElement; delta: number } | null => {
    const el = getContainer();
    if (!el || !lastPointer) return null;
    if (el.scrollHeight <= el.clientHeight) return null;
    const delta = dragAutoScrollDeltaInRect(lastPointer.x, lastPointer.y, el.getBoundingClientRect());
    if (delta === 0) return null;
    return { el, delta };
  };

  const stop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastPointer = null;
  };

  const tick = () => {
    rafId = 0;
    const step = computeStep();
    if (!step) return;
    const maxScroll = Math.max(0, step.el.scrollHeight - step.el.clientHeight);
    const next = Math.max(0, Math.min(maxScroll, step.el.scrollTop + step.delta));
    if (next === step.el.scrollTop) return;
    step.el.scrollTop = next;
    onScrollStep?.();
    rafId = requestAnimationFrame(tick);
  };

  const update = (clientX: number, clientY: number) => {
    lastPointer = { x: clientX, y: clientY };
    const step = computeStep();
    if (!step) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    if (!rafId) {
      rafId = requestAnimationFrame(tick);
    }
  };

  return { update, stop };
}

export interface WheelScrollInput {
  clientX: number;
  clientY: number;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  cancelable?: boolean;
  preventDefault?: () => void;
}

export function applyDragWheelScroll(el: HTMLElement | null, ev: WheelScrollInput): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  if (
    ev.clientX < rect.left ||
    ev.clientX > rect.right ||
    ev.clientY < rect.top ||
    ev.clientY > rect.bottom
  ) {
    return false;
  }

  const maxScrollY = Math.max(0, el.scrollHeight - el.clientHeight);
  const maxScrollX = Math.max(0, el.scrollWidth - el.clientWidth);
  if (maxScrollY <= 0 && maxScrollX <= 0) return false;

  const scale = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? el.clientHeight : 1;
  const dy = ev.deltaY * scale;
  const dx = ev.deltaX * scale;
  if (dy === 0 && dx === 0) return false;

  if (maxScrollY > 0 && dy !== 0) {
    el.scrollTop = Math.max(0, Math.min(maxScrollY, el.scrollTop + dy));
  }
  if (maxScrollX > 0 && dx !== 0) {
    el.scrollLeft = Math.max(0, Math.min(maxScrollX, el.scrollLeft + dx));
  }
  if (ev.cancelable) ev.preventDefault?.();
  return true;
}
