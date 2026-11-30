import { ContainerElement } from "../dsl/types";
import { GridCellRect, gridCellRects, MAX_GRID_CELL_RECTS } from "./grid-layout";

export { EMPTY_GRID_CELL_SIZE } from "./grid-layout";

export function gridCellTargets(
  frame: ContainerElement,
  limit = MAX_GRID_CELL_RECTS
): GridCellRect[] {
  return gridCellRects(frame, limit);
}
