
export const CANVAS_SELECT = "#1B72FF";

export const CANVAS_COMPONENT = "#B794FF";

export const CANVAS_ON_SELECT = "#FFFFFF";

export const CANVAS_MASK_KEEP = "#FFFFFF";

export const CANVAS_CORAL = "#FF5353";

export const CANVAS_SMART_SELECT = CANVAS_CORAL;

export const CANVAS_MARGIN = "#1B72FF";

export function withAlpha(hex: string, alpha: number): string {
  const v = hex.replace("#", "");
  const r = parseInt(v.slice(0, 2), 16);
  const g = parseInt(v.slice(2, 4), 16);
  const b = parseInt(v.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const CANVAS_MASK_CUT = "#000000";

export const CANVAS_MEASURE = CANVAS_CORAL;

export const CANVAS_PREVIEW = "#5EA2FF";

export const CANVAS_GUIDE = "#888888";

export const CANVAS_SECTION_LABEL = "#FFFFFF";
export const CANVAS_SECTION_INK = "#111111";

export const CANVAS_SECTION_LABEL_RING = withAlpha("#000000", 0.1);

export const CANVAS_BADGE_SURFACE = "#1E1E1E";
export const CANVAS_BADGE_RIDGE = "#333333";
export const CANVAS_BADGE_INK = "#E0E0E0";

export const CANVAS_CROP_DIM = "#000000";
export const CANVAS_EDGE_SHADOW = "#000000";

export const CANVAS_EDGE_PAPER = "#EDE7DA";
