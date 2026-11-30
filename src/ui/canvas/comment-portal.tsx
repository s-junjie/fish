import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { ComponentChildren } from "preact";
import { placeCommentPopover, type PinPoint } from "../../core/comments/placement";

export interface CommentPortalProps {
  anchor: PinPoint;
  width: number;
  children: ComponentChildren;
}

function samePx(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.5;
}

interface DragState {
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function CommentPortal({ anchor, width, children }: CommentPortalProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width, height: 0 });
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === "undefined" ? 0 : window.innerWidth,
    height: typeof window === "undefined" ? 0 : window.innerHeight
  }));
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<DragState | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        samePx(prev.height, rect.height) && samePx(prev.width, rect.width)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };
    measure();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (observer) observer.observe(el);
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const base = placeCommentPopover(anchor, { width, height: size.height }, viewport);

  const onPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest("[data-comment-drag-handle]")) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      offsetX: offset.x,
      offsetY: offset.y
    };

    const onMove = (move: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const minX = 8 - base.left;
      const maxX = Math.max(minX, viewport.width - width - 8 - base.left);
      const minY = 8 - base.top;
      const maxY = Math.max(minY, viewport.height - size.height - 8 - base.top);
      setOffset({
        x: clamp(drag.offsetX + (move.clientX - drag.startX), minX, maxX),
        y: clamp(drag.offsetY + (move.clientY - drag.startY), minY, maxY)
      });
    };
    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const left = base.left + offset.x;
  const top = base.top + offset.y;

  return createPortal(
    <div
      ref={ref}
      data-ui-layer="comment-portal"
      onPointerDown={onPointerDown}
      style={{
        position: "fixed",
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        zIndex: 45,
        visibility: size.height > 0 ? "visible" : "hidden"
      }}
      className="pointer-events-auto animate-pop-in origin-top-left"
    >
      {children}
    </div>,
    document.body
  );
}
