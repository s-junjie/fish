export const PAINT_ROW_CLASS =
  "relative flex items-center gap-2 h-[30px] rounded-swatch border px-[9px] transition-colors bg-surface hover:bg-rule";

export const PAINT_ROW_RULE_IDLE = "border-paint-row-rule";

export const PAINT_ROW_RULE_OPEN = "border-paint-row-rule-open";

export const PAINT_SWATCH_CLASS =
  "relative h-3.5 w-3.5 flex-none shrink-0 overflow-hidden rounded-swatch ring-1 ring-inset ring-swatch-ring";

export const PAINT_SWATCH_CHECKER: Record<string, string> = {
  backgroundImage: "repeating-conic-gradient(#3a3a3a 0% 25%, #242424 0% 50%)",
  backgroundSize: "6px 6px"
};

export const PAINT_DROP_INDICATOR_CLASS =
  "absolute left-0 right-0 h-[2px] bg-brand z-30 pointer-events-none rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.45)]";

export const PAINT_HEX_FIELD_CLASS =
  "min-w-0 flex-1 bg-transparent text-left text-code tabular-nums uppercase text-ink-dim focus:outline-none";

export const PAINT_ALPHA_CONTAINER_CLASS = "w-[48px] shrink-0";

