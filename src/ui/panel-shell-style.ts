export const PANEL_FLOAT_INSET = 12;
export const PANEL_FLOAT_TOP = 64;
export const PANEL_DOCK_TOP = PANEL_FLOAT_TOP;
export const PANEL_FLOAT_MAX_HEIGHT = `calc(100vh - ${PANEL_FLOAT_TOP + 68}px)`;

export const PANEL_HEADER_CLASS =
  "h-10 border-b border-rule flex items-center justify-between gap-2 px-3 shrink-0";

export function panelShellClass(
  floating: boolean,
  side: "left" | "right",
  hidden: boolean
): string {
  if (floating) {
    return [
      "fixed z-30 rounded-panel shadow-popover bg-panel overflow-hidden transition-[opacity,transform,box-shadow] duration-base ease-snap flex flex-col shrink-0 select-none",
      hidden ? "opacity-0 scale-95 -translate-y-1 pointer-events-none" : "translate-x-0 translate-y-0 scale-100 opacity-100"
    ].join(" ");
  }
  const edge = side === "left" ? "left-0 border-r" : "right-0 border-l";
  const off = side === "left" ? "-translate-x-full" : "translate-x-full";
  return [
    "fixed z-20 border-rule bg-surface transition-[transform,opacity] duration-slide ease-slide flex flex-col shrink-0 select-none",
    edge,
    "bottom-0",
    hidden ? `${off} opacity-0 pointer-events-none` : "translate-x-0 opacity-100"
  ].join(" ");
}
