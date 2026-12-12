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

export type VectorEditTool = "move" | "pen" | "bend" | "bucket";

export const VECTOR_EDIT_TOOLS: readonly VectorEditTool[] = ["move", "pen", "bend", "bucket"];

export type NavToolType = "select" | "hand";
