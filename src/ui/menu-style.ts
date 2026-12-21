export const FLOATING_SURFACE_CLASS = "rounded-popover bg-panel shadow-popover";

export const MENU_SURFACE_CLASS =
  `min-w-[216px] ${FLOATING_SURFACE_CLASS} p-1.5 z-50 animate-pop-in`;

export const MENU_ITEM_CLASS =
  "group w-full font-sans flex items-center gap-2 h-[30px] px-2.5 rounded-ctl text-left text-ui text-ink hover:bg-raised disabled:pointer-events-none disabled:text-ink-muted disabled:hover:bg-transparent";

export const MENU_ITEM_ON_CLASS = "bg-brand-wash text-brand-strong font-medium hover:bg-brand-wash";

export const MENU_OPTION_CLASS =
  "group w-full font-sans flex flex-col items-start gap-0.5 px-2.5 py-1.5 rounded-ctl text-left hover:bg-raised disabled:pointer-events-none disabled:hover:bg-transparent";

export const MENU_OPTION_NAME_CLASS =
  "flex-1 text-ui text-ink";

export const MENU_OPTION_NAME_ON_CLASS = "text-brand-strong font-medium";

export const MENU_OPTION_NOTE_CLASS =
  "text-row text-ink-muted";

export const MENU_SHORTCUT_CLASS =
  "shrink-0 text-meta font-mono text-ink-muted tabular-nums";

export const MENU_SEPARATOR_CLASS = "my-1.5 mx-1.5 h-px bg-rule";

export const MENU_WIDTH = 216;

export const MENU_ROW_HEIGHT = 30;

export const POPOVER_SURFACE_CLASS = `${FLOATING_SURFACE_CLASS} z-50 animate-pop-in`;
