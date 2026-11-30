import { useCallback, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import { Check, ChevronDown } from "lucide-react";
import { useDismiss } from "../hooks/useDismiss";
import { setPickerOpen } from "../hooks/picker-focus";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { placementStyle, useAnchoredPosition } from "../hooks/useAnchoredPosition";
import { MENU_ITEM_CLASS, MENU_ITEM_ON_CLASS, MENU_SURFACE_CLASS, MENU_WIDTH } from "../menu-style";
import { AlignmentGlyph } from "./AlignmentGlyph";
import type { AlignmentDirection, AlignmentKind, AlignmentValue } from "./AlignmentGlyph";

export function AlignmentPicker(props: {
  kind: AlignmentKind;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  label: string;
  className?: string;
  disabled?: boolean;
  direction?: AlignmentDirection;
  attrs?: Record<string, string>;
}) {
  const { kind, value, options, onChange, label, className = "", disabled, direction, attrs } = props;
  const [open, setOpen] = useState(false);
  if (disabled && open) setOpen(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const visible = open && !disabled;
  const menuHost = useRefEffect<HTMLDivElement>((el) => {
    menuRef.current = el;
    setPickerOpen(true);
    return () => setPickerOpen(false);
  });
  const dismissHost = useDismiss(close, menuRef, triggerRef);

  const pos = useAnchoredPosition({
    anchorRef: triggerRef,
    panelRef: menuRef,
    deps: [open],
    compute: (anchor, panel) => {
      const a = anchor.getBoundingClientRect();
      const height = panel.offsetHeight || 200;
      const left = Math.max(8, Math.min(a.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8));
      const below = a.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, a.top - height - 4) : below;
      return { left, top };
    }
  });

  const current = options.find((o) => o.value === value) ?? options[0];
  const currentLabel = current?.label ?? "";

  return (
    <>
      <div className={`relative inline-flex items-center ${className}`}>
        <button
          ref={triggerRef}
          type="button"
          {...attrs}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={visible}
          aria-label={`${label} — ${currentLabel}`}
          data-align-value={value}
          onClick={() => setOpen((o) => !o)}
          className="block w-full h-[25px] bg-inset rounded-swatch pl-[7px] pr-6 text-row text-ink text-left cursor-default transition-colors duration-micro ease-snap disabled:opacity-50"
        >
          <span className="block truncate">{currentLabel}</span>
        </button>
        <ChevronDown
          size={12}
          className="absolute right-1.5 pointer-events-none text-ink-dim"
        />
      </div>

      {visible &&
        createPortal(
          <div
            ref={mergeRefs(menuHost, dismissHost)}
            role="listbox"
            aria-label={label}
            style={placementStyle(pos, MENU_WIDTH)}
            className={`fixed select-none ${MENU_SURFACE_CLASS}`}
          >
            {options.map((opt) => {
              const on = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  data-align-option={opt.value}
                  aria-selected={on}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className={`${MENU_ITEM_CLASS} ${on ? MENU_ITEM_ON_CLASS : ""}`.trim()}
                >
                  <AlignmentGlyph
                    kind={kind}
                    value={opt.value as AlignmentValue}
                    direction={direction}
                    width={36}
                    height={22}
                  />
                  <span className="flex-1 min-w-0 truncate">{opt.label}</span>
                  {on && <Check size={11} className="flex-none" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
