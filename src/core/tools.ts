
export type ToolType =
  | "select"
  | "hand"
  | "scale"
  | "frame"
  | "section"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "polygon"
  | "star"
  | "path"
  | "text"
  | "text-on-path"
  | "comment";

export type ShapeToolType = "rect" | "ellipse" | "line" | "arrow" | "polygon" | "star" | "path";

export type PenMode = "draw" | "add" | "remove";

export const PEN_MODES: readonly PenMode[] = ["draw", "add", "remove"];

export const nextPenMode = (mode: PenMode): PenMode => {
  const i = PEN_MODES.indexOf(mode);
  return PEN_MODES[(i + 1) % PEN_MODES.length];
};

export type NavToolType = "select" | "hand";
