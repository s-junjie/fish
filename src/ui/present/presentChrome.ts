export const PRESENT_VOID_BG = "rgb(var(--fish-present-void, 14 15 18))";

export function chromeRoundClass(touch: boolean): string {
  return `flex items-center justify-center rounded-full bg-panel text-ink-dim hover:text-ink shadow-popover hover:bg-raised active:scale-95 transition-[background-color,color,transform] duration-micro ease-snap ${
    touch ? "h-11 w-11" : "h-9 w-9"
  }`;
}

export function chromePillClass(touch: boolean): string {
  return `flex items-center gap-1.5 rounded-full bg-panel px-3 font-sans text-row font-medium text-ink shadow-popover hover:bg-raised active:scale-95 transition-[background-color,color,transform] duration-micro ease-snap ${
    touch ? "h-11" : "h-9"
  }`;
}

export function chromeStepClass(touch: boolean): string {
  return `flex items-center justify-center rounded-full text-ink-dim hover:text-ink hover:bg-raised disabled:opacity-30 disabled:pointer-events-none active:scale-95 transition-[background-color,color,transform] duration-micro ease-snap ${
    touch ? "h-11 w-11" : "h-7 w-7"
  }`;
}

export function chromeClusterClass(
  position: "top-left" | "top-right" | "bottom-right",
  visible: boolean
): string {
  const anchor =
    position === "top-left" ? "left-3 top-3" : position === "top-right" ? "right-3 top-3" : "bottom-3 right-3";
  const layout = position === "bottom-right" ? "" : "flex items-center gap-1.5 ";
  return `absolute ${anchor} z-20 ${layout}transition-opacity duration-base ease-snap ${
    visible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
  }`;
}
