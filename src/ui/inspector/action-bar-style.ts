const ACTION_BOX_BASE =
  "flex items-center justify-center gap-1.5 h-[25px] rounded-swatch ring-1 ring-inset text-ui font-sans font-medium transition-colors cursor-default";

const ACTION_BAR_BASE = `w-full ${ACTION_BOX_BASE}`;

export const ACTION_BAR_CLASS = `${ACTION_BAR_BASE} bg-field ring-rule`;

export const ACTION_BAR_ON = "text-ink-dim hover:text-ink hover:bg-field-active";

export const ACTION_BAR_OFF = "text-ink-muted";

export const ACTION_BAR_TOGGLE_CLASS = ACTION_BAR_BASE;

export const ACTION_BAR_TOGGLE_OFF = `${ACTION_BAR_ON} bg-field ring-rule`;

export const ACTION_BAR_TOGGLE_ON = "bg-brand-wash ring-brand text-brand";

export const ACTION_BUTTON_CLASS =
  "flex-1 min-w-0 flex items-center justify-center gap-1 h-[25px] rounded-swatch bg-field ring-1 ring-inset ring-rule text-row font-sans font-medium whitespace-nowrap transition-colors cursor-default";
