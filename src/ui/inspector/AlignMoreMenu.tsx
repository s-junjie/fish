import { useCallback, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import {
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  LayoutGrid,
  TextAlignJustify
} from "lucide-react";
import { t } from "../../i18n";
import { editorCommandEnabled, runEditorCommand } from "../commands/editor-commands";
import { setPickerOpen } from "../hooks/picker-focus";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { useDismiss } from "../hooks/useDismiss";
import { placementStyle, useAnchoredPosition } from "../hooks/useAnchoredPosition";
import { MENU_ITEM_CLASS, MENU_ROW_HEIGHT, MENU_SHORTCUT_CLASS, MENU_SURFACE_CLASS } from "../menu-style";
import { iconCell } from "./icon-cell-style";

const ALIGN_MENU_WIDTH = 280;

interface AlignMenuItem {
  id: string;
  labelKey: string;
  shortcutKey: string;
  Icon: typeof LayoutGrid;
}

const ITEMS: readonly AlignMenuItem[] = [
  { id: "tidyUp", labelKey: "alignText.tidyUp", shortcutKey: "alignText.tidyUpShortcut", Icon: LayoutGrid },
  {
    id: "distributeVerticalSpacing",
    labelKey: "alignText.distributeVertical",
    shortcutKey: "alignText.distributeVerticalShortcut",
    Icon: AlignVerticalDistributeCenter
  },
  {
    id: "distributeHorizontalSpacing",
    labelKey: "alignText.distributeHorizontal",
    shortcutKey: "alignText.distributeHorizontalShortcut",
    Icon: AlignHorizontalDistributeCenter
  }
];

export function AlignMoreMenu({ disabled = false }: { disabled?: boolean }) {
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
      const height = panel.offsetHeight || ITEMS.length * MENU_ROW_HEIGHT + 8;
      const left = Math.max(8, Math.min(a.right - ALIGN_MENU_WIDTH, window.innerWidth - ALIGN_MENU_WIDTH - 8));
      const below = a.bottom + 4;
      const top = below + height > window.innerHeight - 8 ? Math.max(8, a.top - height - 4) : below;
      return { left, top };
    }
  });

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-align-more="true"
        aria-haspopup="menu"
        aria-expanded={visible}
        aria-label={t("alignText.more")}
        title={t("alignText.more")}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={`${iconCell()} mt-2 w-[25px] shrink-0 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-field disabled:hover:text-ink-muted`}
      >
        <TextAlignJustify size={13} />
      </button>

      {visible &&
        createPortal(
          <div
            ref={mergeRefs(menuHost, dismissHost)}
            role="menu"
            aria-label={t("alignText.more")}
            style={placementStyle(pos, ALIGN_MENU_WIDTH)}
            className={`fixed select-none ${MENU_SURFACE_CLASS}`}
          >
            {ITEMS.map(({ id, labelKey, shortcutKey, Icon }) => {
              const enabled = editorCommandEnabled(id);
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  data-align-command={id}
                  disabled={!enabled}
                  onClick={() => {
                    runEditorCommand(id);
                    close();
                    triggerRef.current?.focus();
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  <Icon size={13} className="shrink-0" />
                  <span className="flex-1 min-w-0 truncate">{t(labelKey)}</span>
                  <span className={MENU_SHORTCUT_CLASS}>{t(shortcutKey)}</span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
