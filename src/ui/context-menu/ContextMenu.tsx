import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { usePickerFocus } from "../hooks/picker-focus";
import {
  MENU_ITEM_CLASS,
  MENU_ROW_HEIGHT,
  MENU_SEPARATOR_CLASS,
  MENU_SHORTCUT_CLASS,
  MENU_SURFACE_CLASS,
  MENU_WIDTH
} from "../menu-style";

export interface ContextMenuItem {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
}

export type ContextMenuEntry = ContextMenuItem | { separator: true };

export function isContextMenuSeparator(entry: ContextMenuEntry): entry is { separator: true } {
  return "separator" in entry;
}

interface ContextMenuBaseProps {
  entries: ContextMenuEntry[];
  onClose: () => void;
}

type PointMenuProps = ContextMenuBaseProps & { x: number; y: number; anchor?: undefined };

type AnchorMenuProps = ContextMenuBaseProps & { anchor: HTMLElement; x?: never; y?: never };

type ContextMenuProps = PointMenuProps | AnchorMenuProps;

const ANCHOR_GAP = 4;
const EDGE = 4;

function place(
  el: HTMLElement,
  anchor: HTMLElement | null,
  x: number,
  y: number
): { left: number; top: number } {
  const rect = el.getBoundingClientRect();
  if (!anchor) {
    const maxLeft = Math.max(EDGE, window.innerWidth - rect.width - EDGE);
    const maxTop = Math.max(EDGE, window.innerHeight - rect.height - EDGE);
    return { left: Math.min(x, maxLeft), top: Math.min(y, maxTop) };
  }
  const a = anchor.getBoundingClientRect();
  const maxLeft = Math.max(EDGE, window.innerWidth - rect.width - EDGE);
  const left = Math.min(Math.max(EDGE, a.right - rect.width), maxLeft);
  const below = a.bottom + ANCHOR_GAP;
  const top =
    below + rect.height <= window.innerHeight - EDGE
      ? below
      : Math.max(EDGE, a.top - ANCHOR_GAP - rect.height);
  return { left, top };
}

export function ContextMenu(props: ContextMenuProps) {
  const pickerHost = usePickerFocus();
  const { entries, onClose } = props;
  const anchor = props.anchor ?? null;
  const x = props.x ?? 0;
  const y = props.y ?? 0;
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() => {
    if (!anchor) return { left: x, top: y };
    const a = anchor.getBoundingClientRect();
    return { left: Math.max(EDGE, a.right - MENU_WIDTH), top: a.bottom + ANCHOR_GAP };
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    setPos(place(el, anchor, x, y));
  }, [x, y, entries, anchor]);

  const menuHost = useRefEffect<HTMLDivElement>((el) => {
    menuRef.current = el;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (anchor?.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose, anchor]);

  const overflows = entries.length * MENU_ROW_HEIGHT > window.innerHeight - 16;

  return (
    <div
      ref={mergeRefs(menuHost, pickerHost)}
      data-context-menu="true"
      role="menu"
      style={{
        position: "fixed",
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        minWidth: `${MENU_WIDTH}px`,
        maxHeight: overflows ? "calc(100vh - 16px)" : undefined,
        overflowY: overflows ? "auto" : undefined
      }}
      className={MENU_SURFACE_CLASS}
    >
      {entries.map((entry, index) =>
        isContextMenuSeparator(entry) ? (
          <div key={`sep_${index}`} className={MENU_SEPARATOR_CLASS} />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            data-context-item={entry.id}
            disabled={entry.disabled}
            title={entry.title}
            onClick={() => {
              if (entry.disabled) return;
              entry.onSelect();
              onClose();
            }}
            className={`${MENU_ITEM_CLASS} justify-between gap-6 ${
              entry.disabled ? "text-ink-muted cursor-default pointer-events-none" : "text-ink"
            }`}
          >
            <span className="truncate">{entry.label}</span>
            {entry.hint && (
              <span className={MENU_SHORTCUT_CLASS}>{entry.hint}</span>
            )}
          </button>
        )
      )}
    </div>
  );
}
