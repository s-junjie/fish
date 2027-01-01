import type { ComponentChildren, CSSProperties } from "preact";
import { useCallback, useRef, useState } from "preact/hooks";

const DURATION = 140;
const TRANSITION = "transition-[height,opacity] duration-micro ease-snap";

interface CollapsibleProps {
  open: boolean;
  className?: string;
  variant?: "height" | "fill";
  children: ComponentChildren;
}

export function Collapsible({
  open,
  className = "",
  variant = "height",
  children
}: CollapsibleProps) {
  const [mounted, setMounted] = useState(open);
  const [natural, setNatural] = useState(open);
  const [px, setPx] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const framesRef = useRef<number[]>([]);
  const openRef = useRef(open);
  const mountedRef = useRef(mounted);
  const naturalRef = useRef(natural);
  const variantRef = useRef(variant);
  openRef.current = open;
  mountedRef.current = mounted;
  naturalRef.current = natural;
  variantRef.current = variant;

  const clearPending = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    for (const frame of framesRef.current) window.cancelAnimationFrame(frame);
    framesRef.current = [];
  }, []);

  const afterFrame = useCallback((run: () => void) => {
    const first = window.requestAnimationFrame(() => {
      const second = window.requestAnimationFrame(() => {
        framesRef.current = [];
        run();
      });
      framesRef.current = [second];
    });
    framesRef.current = [first];
  }, []);

  const measure = useCallback((el?: HTMLDivElement | null) => {
    const root = el ?? rootRef.current;
    if (!root) return 0;
    const child = variantRef.current === "fill" ? (root.firstElementChild as HTMLElement | null) : null;
    return child ? child.scrollHeight : root.scrollHeight;
  }, []);

  const handleRootRef = useCallback(
    (el: HTMLDivElement | null) => {
      clearPending();
      rootRef.current = el;
      if (!el) return;

      if (open) {
        if (!mountedRef.current) {
          mountedRef.current = true;
          naturalRef.current = false;
          setMounted(true);
          setNatural(false);
          setPx(0);
        }
        if (naturalRef.current) return;
        afterFrame(() => {
          setPx(measure());
          timerRef.current = window.setTimeout(() => {
            if (openRef.current) setNatural(true);
          }, DURATION + 40);
        });
        return;
      }

      if (!mountedRef.current) return;
      if (naturalRef.current) {
        naturalRef.current = false;
        setNatural(false);
        setPx(el.offsetHeight || measure(el));
      }
      afterFrame(() => setPx(0));
      timerRef.current = window.setTimeout(() => {
        if (!openRef.current) {
          setMounted(false);
          setPx(0);
        }
      }, DURATION + 60);
    },
    [open, clearPending, afterFrame, measure]
  );

  if (!open && !mounted) return null;

  const settled = natural && mounted;
  const style: CSSProperties = {
    opacity: open ? 1 : 0,
    ...(settled ? {} : { height: `${px}px`, ...(variant === "fill" ? { flex: "0 0 auto" } : {}) })
  };

  const base = variant === "fill"
    ? `flex flex-col overflow-hidden ${settled ? "flex-1 min-h-0" : ""}`
    : settled
      ? "overflow-visible"
      : "overflow-hidden";

  return (
    <div
      ref={handleRootRef}
      data-collapsible={open ? "open" : "closed"}
      aria-hidden={open ? undefined : "true"}
      style={style}
      className={`${TRANSITION} ${base} ${open ? "" : "pointer-events-none"} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
