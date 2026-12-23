export const ELEMENT_TYPES = [
  "frame",
  "component",
  "componentSet",
  "boolean",
  "instance",
  "text",
  "rect",
  "ellipse",
  "polygon",
  "star",
  "path",
  "line",
  "arrow",
  "video",
  "html"
] as const;

export const BOOLEAN_OPS = ["union", "subtract", "intersect", "exclude"] as const;

export const AUTO_LAYOUT_MODES = ["flex", "grid", "none"] as const;

export const AUTO_LAYOUT_DIRECTIONS = ["row", "column"] as const;

export const PAINT_TYPES = [
  "solid",
  "linear-gradient",
  "radial-gradient",
  "angular-gradient",
  "diamond-gradient",
  "image",
  "pattern",
  "shader"
] as const;

export const PATTERN_MOTIFS = [
  "dots",
  "grid",
  "diagonal-stripes",
  "crosshatch",
  "checker"
] as const;

export const PATTERN_TILE_TYPES = [
  "rectangular",
  "horizontal-hexagonal",
  "vertical-hexagonal"
] as const;

export const PATTERN_ALIGNMENTS = ["start", "center", "end"] as const;

export const EFFECT_TYPES = [
  "drop-shadow",
  "inner-shadow",
  "layer-blur",
  "backdrop-blur",
  "liquid-glass",
  "tear"
] as const;

export const WIDTH_SIZING_MODES = ["fixed", "fit-content", "max-content", "fill"] as const;

export const MASK_MODES = ["alpha", "luminance"] as const;

export const EDGE_SIDES = ["top", "right", "bottom", "left"] as const;

export const EDGE_PROFILES = ["torn", "scallop", "zigzag"] as const;

export const TEAR_FORMS = ["edge", "hole", "scrap"] as const;


export const BLEND_MODES = [
  "normal",
  "darken",
  "multiply",
  "color-burn",
  "lighten",
  "screen",
  "plus-lighter",
  "color-dodge",
  "overlay",
  "soft-light",
  "hard-light",
  "difference",
  "exclusion",
  "hue",
  "saturation",
  "color",
  "luminosity"
] as const;

export const SLIDE_TRANSITIONS = ["none", "dissolve", "push", "slide", "morph"] as const;

export const SLIDE_EASINGS = ["linear", "ease-in", "ease-out", "ease-in-out"] as const;

export const SLIDE_DIRECTIONS = ["left", "right", "up", "down"] as const;

export const INTERACTION_TRIGGERS = [
  "click",
  "drag",
  "hover",
  "press",
  "mouse-enter",
  "mouse-leave",
  "mouse-down",
  "mouse-up",
  "delay"
] as const;

export const INTERACTION_ACTIONS = [
  "navigate",
  "url",
  "back",
  "open-overlay",
  "swap-overlay",
  "close-overlay",
  "change-to",
  "scroll-to"
] as const;

export const OVERLAY_POSITIONS = [
  "center",
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
  "left",
  "right",
  "custom"
] as const;

export const OVERLAY_BACKDROPS = ["none", "dim"] as const;

export const OVERLAY_CLOSE_TRIGGERS = ["outside", "escape"] as const;
