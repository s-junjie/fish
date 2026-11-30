import { ContainerElement, DesignElement } from "../dsl/types";
import { resolveContentInsets } from "../layout/box";
import { layoutOf } from "../dsl/layout-flat";
import { gridCellTargets } from "../layout/grid-cell-targets";
import { mapElements } from "../geometry/tree-ops";

export interface DropSlot {
  parentId: string;
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cell?: { row: number; column: number };
  columns?: number;
}

export interface GridCellHit {
  row: number;
  column: number;
  columns: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function gridCellAtPoint(
  parent: ContainerElement,
  pointer: { x: number; y: number },
  parentOrigin?: { x: number; y: number }
): GridCellHit | null {
  const layout = layoutOf(parent);
  if (!layout || layout.mode !== "grid" || layout.masonry === true) return null;
  const cells = gridCellTargets(parent);
  if (cells.length === 0) return null;
  const originX = parentOrigin?.x ?? parent.x;
  const originY = parentOrigin?.y ?? parent.y;
  let best = cells[0];
  let bestDist = Infinity;
  for (const cell of cells) {
    const dx = originX + cell.x + cell.width / 2 - pointer.x;
    const dy = originY + cell.y + cell.height / 2 - pointer.y;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = cell;
    }
  }
  return {
    row: best.row,
    column: best.column,
    columns: new Set(cells.map((c) => c.column)).size,
    x: originX + best.x,
    y: originY + best.y,
    width: best.width,
    height: best.height
  };
}

export function computeDropSlot(
  parent: ContainerElement,
  draggedIds: Set<string>,
  pointer: { x: number; y: number },
  parentOrigin?: { x: number; y: number }
): DropSlot | null {
  const layout = layoutOf(parent);
  if (!layout) return null;
  const children = parent.children ?? [];
  const siblings = children.filter((c) => !draggedIds.has(c.id));
  const placeable = siblings.filter((c) => c.visible !== false);
  const [pt, pr, pb, pl] = resolveContentInsets(parent, layout.padding);
  const originX = parentOrigin?.x ?? parent.x;
  const originY = parentOrigin?.y ?? parent.y;
  const contentX = originX + pl;
  const contentY = originY + pt;
  const contentW = Math.max(0, parent.width - pl - pr);
  const contentH = Math.max(0, parent.height - pt - pb);
  const gap = layout.gap ?? 0;

  const grid = gridCellAtPoint(parent, pointer, parentOrigin);
  if (grid) {
    return {
      parentId: parent.id,
      index: 0,
      cell: { row: grid.row, column: grid.column },
      columns: grid.columns,
      x: grid.x,
      y: grid.y,
      width: grid.width,
      height: grid.height
    };
  }

  if (placeable.length === 0) {
    return { parentId: parent.id, index: siblings.length, x: contentX, y: contentY, width: contentW, height: contentH };
  }

  let nearest = placeable[0];
  let nearestDist = Infinity;
  for (const sibling of placeable) {
    const sibWorldX = originX + sibling.x;
    const sibWorldY = originY + sibling.y;
    const dx = sibWorldX + sibling.width / 2 - pointer.x;
    const dy = sibWorldY + sibling.height / 2 - pointer.y;
    const d = dx * dx + dy * dy;
    if (d < nearestDist) {
      nearestDist = d;
      nearest = sibling;
    }
  }

  const index = siblings.indexOf(nearest);
  const nearestWorldX = originX + nearest.x;
  const nearestWorldY = originY + nearest.y;
  const isRow = layout.direction === "row";
  const before = isRow
    ? pointer.x < nearestWorldX + nearest.width / 2
    : pointer.y < nearestWorldY + nearest.height / 2;
  const at = before ? index : index + 1;
  if (isRow) {
    const x = before ? nearestWorldX - gap / 2 : nearestWorldX + nearest.width + gap / 2;
    return { parentId: parent.id, index: at, x, y: contentY, width: 2, height: contentH };
  }
  const y = before ? nearestWorldY - gap / 2 : nearestWorldY + nearest.height + gap / 2;
  return { parentId: parent.id, index: at, x: contentX, y, width: contentW, height: 2 };
}

export function applyDropSlot(
  parent: ContainerElement,
  draggedIds: Set<string>,
  index: number
): DesignElement[] {
  const children = parent.children ?? [];
  const moving = children.filter((c) => draggedIds.has(c.id));
  if (moving.length === 0) return children;
  const rest = children.filter((c) => !draggedIds.has(c.id));
  const at = Math.max(0, Math.min(rest.length, index));
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}

export function applyGridDropCell(
  elements: DesignElement[],
  draggedIds: Set<string>,
  cell: { row: number; column: number },
  columns: number
): DesignElement[] {
  const cols = Math.max(1, columns);
  let i = 0;
  return mapElements(elements, (el) => {
    if (!draggedIds.has(el.id)) return el;
    const row = cell.row + Math.floor((cell.column + i) / cols);
    const column = (cell.column + i) % cols;
    i += 1;
    return {
      ...el,
      "grid-area": { ...(el["grid-area"] ?? {}), row: row + 1, column: column + 1 }
    };
  });
}

export function computeAppendSlot(
  parent: ContainerElement,
  draggedIds: Set<string>,
  parentOrigin?: { x: number; y: number }
): DropSlot | null {
  const layout = layoutOf(parent);
  if (!layout) return null;
  const siblings = (parent.children ?? []).filter((c) => !draggedIds.has(c.id));
  const [pt, pr, pb, pl] = resolveContentInsets(parent, layout.padding);
  const originX = parentOrigin?.x ?? parent.x;
  const originY = parentOrigin?.y ?? parent.y;
  return {
    parentId: parent.id,
    index: siblings.length,
    x: originX + pl,
    y: originY + pt,
    width: Math.max(0, parent.width - pl - pr),
    height: Math.max(0, parent.height - pt - pb)
  };
}
