import type { Ref } from "preact";
import { Check, ChevronDown, File } from "lucide-react";
import { t } from "../../i18n";
import type { Page } from "../../core/dsl/types";
import { MENU_ITEM_CLASS, MENU_ITEM_ON_CLASS, MENU_SURFACE_CLASS } from "../menu-style";
import { chromePillClass } from "./presentChrome";
import type { PresentPageEntry } from "./usePresentation";

export interface PageMenuProps {
  page: Page;
  pages: PresentPageEntry[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectPage: (pageId: string) => void;
  buttonRef: { current: HTMLButtonElement | null };
  menuRef: Ref<HTMLDivElement>;
  touch: boolean;
}

export function PageMenu({
  page,
  pages,
  open,
  onOpenChange,
  onSelectPage,
  buttonRef,
  menuRef,
  touch
}: PageMenuProps) {
  if (pages.length <= 1) return null;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        data-testid="present-page-trigger"
        aria-label={t("present.pages")}
        aria-expanded={open}
        className={chromePillClass(touch)}
        onClick={() => onOpenChange(!open)}
      >
        <File size={12} className="shrink-0 text-ink-dim" />
        <span className="max-w-[160px] truncate">{page.name}</span>
        <ChevronDown size={12} className="shrink-0 text-ink-dim" />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("present.pages")}
          className={`${MENU_SURFACE_CLASS} absolute left-0 top-full mt-2 max-h-[50vh] w-56 overflow-y-auto py-1.5`}
        >
          {pages.map((entry) => {
            const on = entry.id === page.id;
            return (
              <button
                key={entry.id}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                className={`${MENU_ITEM_CLASS} ${on ? MENU_ITEM_ON_CLASS : ""}`.trim()}
                onClick={() => {
                  onSelectPage(entry.id);
                  onOpenChange(false);
                }}
              >
                <span className="flex w-3.5 shrink-0 justify-center">
                  {on && <Check size={13} className="text-brand group-hover:text-brand-ink" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
