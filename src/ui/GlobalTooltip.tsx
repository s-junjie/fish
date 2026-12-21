import { useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import { useRefEffect } from "./hooks/lifecycle";

interface TipState {
  text: string;
  x: number;
  y: number;
  place: "top" | "bottom";
}

const SHOW_DELAY_MS = 280;
const EDGE_MARGIN = 8;
const OFFSET_PX = 8;

function findTitleHost(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  const host = node.closest("[title]");
  return host instanceof HTMLElement ? host : null;
}

export function GlobalTooltip() {
  const [tip, setTip] = useState<TipState | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeHostRef = useRef<{ el: HTMLElement; title: string } | null>(null);

  const restoreTitle = () => {
    const cur = activeHostRef.current;
    if (!cur) return;
    if (cur.el.isConnected && !cur.el.hasAttribute("title")) {
      cur.el.setAttribute("title", cur.title);
    }
    activeHostRef.current = null;
  };

  const hide = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    restoreTitle();
    setTip(null);
  };

  const scheduleShow = (host: HTMLElement) => {
    const text = host.getAttribute("title")?.trim();
    if (!text) return;
    if (activeHostRef.current?.el === host) return;
    hide();
    host.removeAttribute("title");
    activeHostRef.current = { el: host, title: text };

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (!host.isConnected || activeHostRef.current?.el !== host) return;
      const rect = host.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const place: "top" | "bottom" = rect.top < 44 ? "bottom" : "top";
      const x = Math.min(
        window.innerWidth - EDGE_MARGIN,
        Math.max(EDGE_MARGIN, rect.left + rect.width / 2)
      );
      const y = place === "top" ? rect.top - OFFSET_PX : rect.bottom + OFFSET_PX;
      setTip({ text, x, y, place });
    }, SHOW_DELAY_MS);
  };

  const mountHost = useRefEffect<HTMLDivElement>(() => {
    const onOver = (e: PointerEvent) => {
      const host = findTitleHost(e.target);
      if (!host) {
        if (activeHostRef.current && e.target instanceof Node && !activeHostRef.current.el.contains(e.target)) {
          hide();
        }
        return;
      }
      scheduleShow(host);
    };

    const onOut = (e: PointerEvent) => {
      const cur = activeHostRef.current;
      if (!cur) return;
      const next = e.relatedTarget;
      if (next instanceof Node && cur.el.contains(next)) return;
      hide();
    };

    const onFocusIn = (e: FocusEvent) => {
      const host = findTitleHost(e.target);
      if (host && host.matches(":focus-visible")) scheduleShow(host);
    };

    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("pointerout", onOut, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("wheel", hide, true);
    document.addEventListener("keydown", hide, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", hide, true);
    window.addEventListener("blur", hide);

    return () => {
      hide();
      document.removeEventListener("pointerover", onOver, true);
      document.removeEventListener("pointerout", onOut, true);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("wheel", hide, true);
      document.removeEventListener("keydown", hide, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  const tipRef = useRefEffect<HTMLDivElement>(
    (el) => {
      if (!tip) return;
      const rect = el.getBoundingClientRect();
      const maxX = Math.max(EDGE_MARGIN, window.innerWidth - rect.width - EDGE_MARGIN);
      const maxY = Math.max(EDGE_MARGIN, window.innerHeight - rect.height - EDGE_MARGIN);
      const left = Math.min(maxX, Math.max(EDGE_MARGIN, tip.x - rect.width / 2));
      const top = Math.min(
        maxY,
        Math.max(EDGE_MARGIN, tip.place === "top" ? tip.y - rect.height : tip.y)
      );
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
      el.style.visibility = "visible";
    },
    [tip]
  );

  return (
    <div ref={mountHost} className="hidden" aria-hidden="true">
      {tip &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            data-global-tooltip="true"
            style={{
              left: `${tip.x}px`,
              top: `${tip.y}px`,
              visibility: "hidden"
            }}
            className="pointer-events-none fixed z-[90] max-w-[260px] px-2 py-1 rounded-ctl bg-tooltip text-tooltip-ink font-sans text-row leading-snug shadow-popover whitespace-nowrap truncate animate-fade-in"
          >
            {tip.text}
          </div>,
          document.body
        )}
    </div>
  );
}
