const ICON_CELL_BOX =
  "h-[25px] flex items-center justify-center rounded-swatch ring-1 ring-inset ring-rule " +
  "transition-colors duration-micro ease-snap";

const ICON_CELL_ARMED = "bg-field-active text-ink hover:bg-field-active";

const ICON_CELL_IDLE = "bg-field text-ink-muted hover:text-ink hover:bg-raised";

export const iconCell = (armed = false) => `${ICON_CELL_BOX} ${armed ? ICON_CELL_ARMED : ICON_CELL_IDLE}`;