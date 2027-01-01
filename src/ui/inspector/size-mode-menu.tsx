import { useCallback, useRef } from "preact/hooks";
import type { RefObject } from "preact";
import { createPortal } from "preact/compat";
import { Check } from "lucide-react";
import type { SizeMode } from "../../core/dsl/types";
import {
  MENU_OPTION_CLASS,
  MENU_OPTION_NAME_CLASS,
  MENU_OPTION_NAME_ON_CLASS,
  MENU_OPTION_NOTE_CLASS
} from "../menu-style";
import type { SizeModeOption } from "../size-modes";
import { mergeRefs } from "../hooks/lifecycle";
import { placementStyle, useAnchoredPosition } from "../hooks/useAnchoredPosition";
import { FieldDropdown } from "./FieldDropdown";

const NO_ANCHOR: RefObject<HTMLElement | null> = { current: null };

export function SizeModeMenu({
  anchorRef,
  options,
  value,
  mixed,
  hostRef,
  onSelect,
  portal = false
}: {
  anchorRef?: RefObject<HTMLElement | null>;
  options: SizeModeOption[];
  value: SizeMode | undefined;
  mixed: boolean;
  hostRef: (el: HTMLDivElement | null) => void;
  onSelect: (mode: SizeMode) => void;
  portal?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const setPanelRef = useCallback((el: HTMLDivElement | null) => {
    panelRef.current = el;
  }, []);
  const pos = useAnchoredPosition({
    anchorRef: anchorRef ?? NO_ANCHOR,
    panelRef,
    deps: [portal],
    compute: (anchor, panel) => {
      const a = anchor.getBoundingClientRect();
      const width = Math.max(216, anchor.closest(".relative")?.getBoundingClientRect().width ?? 0);
      const height = panel.offsetHeight || 220;
      const left = Math.max(8, Math.min(a.left, window.innerWidth - width - 8));
      const below = a.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, a.top - height - 4) : below;
      return { left, top };
    }
  });
  const rows = options.map((opt) => {
    const active = !mixed && value === opt.mode;
    const detail = !opt.effective ? (opt.reason ?? opt.note) : opt.note;
    return (
      <button
        key={opt.mode}
        type="button"
        data-size-mode={opt.mode}
        disabled={!opt.effective}
        title={opt.reason ?? opt.note}
        onClick={() => onSelect(opt.mode)}
        className={`${MENU_OPTION_CLASS} ${!opt.effective ? "cursor-not-allowed opacity-60" : ""}`}
      >
        <span className="flex items-center gap-2 w-full">
          <span className={active ? MENU_OPTION_NAME_ON_CLASS : MENU_OPTION_NAME_CLASS}>
            {opt.label}
          </span>
          {active && <Check size={11} className={`${MENU_OPTION_NAME_ON_CLASS} flex-none`} />}
        </span>
        <span
          className={
            opt.effective ? MENU_OPTION_NOTE_CLASS : `${MENU_OPTION_NOTE_CLASS} text-measure-coral/80`
          }
        >
          {detail}
        </span>
      </button>
    );
  });
  if (!portal) return <FieldDropdown hostRef={hostRef}>{rows}</FieldDropdown>;
  const width = Math.max(216, anchorRef?.current?.closest(".relative")?.getBoundingClientRect().width ?? 0);
  return createPortal(
    <div
      ref={mergeRefs(setPanelRef, hostRef)}
      style={placementStyle(pos, width)}
      className="fixed z-50 origin-top rounded-popover bg-panel shadow-popover animate-pop-in text-ui p-1"
    >
      {rows}
    </div>,
    document.body
  );
}
