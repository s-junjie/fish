const ACTION_BOX_BASE =
  "flex items-center justify-center gap-1.5 h-[26px] rounded-ctl ring-1 ring-inset text-ui font-sans font-medium transition-[background-color,color,transform] duration-micro ease-snap active:scale-95 cursor-default";

const ACTION_BAR_BASE = `w-full ${ACTION_BOX_BASE}`;

export const ACTION_BAR_CLASS = `${ACTION_BAR_BASE} bg-field ring-transparent`;

export const ACTION_BAR_ON = "text-ink-dim hover:text-ink hover:bg-field-active";

export const ACTION_BAR_OFF = "text-ink-muted";

export const ACTION_BAR_TOGGLE_CLASS = ACTION_BAR_BASE;

export const ACTION_BAR_TOGGLE_OFF = `${ACTION_BAR_ON} bg-field ring-transparent`;

export const ACTION_BAR_TOGGLE_ON = "bg-brand-wash ring-brand text-brand-strong";

export const ACTION_BUTTON_CLASS =
  "flex-1 min-w-0 flex items-center justify-center gap-1 h-[26px] rounded-ctl bg-field ring-1 ring-inset ring-transparent text-row font-sans font-medium whitespace-nowrap transition-[background-color,color,transform] duration-micro ease-snap active:scale-95 cursor-default";
