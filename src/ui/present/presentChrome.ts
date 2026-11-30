export function chromeRoundClass(touch: boolean): string {
  return `flex items-center justify-center rounded-full bg-panel/90 text-ink shadow-modal backdrop-blur hover:bg-raised transition-colors ${
    touch ? "h-11 w-11" : "h-8 w-8"
  }`;
}

export function chromePillClass(touch: boolean): string {
  return `flex items-center gap-1.5 rounded-full bg-panel/90 px-3 text-row font-medium text-ink shadow-modal backdrop-blur hover:bg-raised transition-colors ${
    touch ? "h-11" : "h-8"
  }`;
}

export function chromeStepClass(touch: boolean): string {
  return `flex items-center justify-center rounded-full text-ink hover:bg-raised disabled:opacity-30 disabled:pointer-events-none transition-colors ${
    touch ? "h-11 w-11" : "h-6 w-6"
  }`;
}

export function chromeClusterClass(
  position: "top-left" | "top-right" | "bottom-right",
  visible: boolean
): string {
  const anchor =
    position === "top-left" ? "left-4 top-4" : position === "top-right" ? "right-4 top-4" : "bottom-5 right-5";
  const layout = position === "bottom-right" ? "" : "flex items-center gap-2 ";
  return `absolute ${anchor} z-20 ${layout}transition-opacity duration-base ${
    visible ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
  }`;
}
