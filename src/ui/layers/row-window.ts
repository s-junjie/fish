import type { DesignElement } from "../../core/dsl/types";
import { collectDescendantIds, findElementById } from "../../core/geometry/tree-ops";
import { orderRowsForPanel, RowOrder } from "./row-order";

export const LAYER_ROW_HEIGHT = 26;
export const LAYER_ROW_GAP_ROOT = 4;
export const LAYER_ROW_GAP_NESTED = 2;
export const LAYER_SUBTREE_MARGIN = 2;
export const LAYER_LIST_PADDING = 8;

export interface PlannedRow {
  el: DesignElement;
  depth: number;
  order: RowOrder;
  top: number;
  blockHeight: number;
  children: PlannedRow[];
}

export interface RowPlan {
  roots: PlannedRow[];
  byId: Map<string, PlannedRow>;
  contentHeight: number;
}

export interface PlanOptions {
  collapsedIds: ReadonlySet<string>;
  rowsOf: (el: DesignElement) => DesignElement[];
  rowOrderOf: (parent: DesignElement) => RowOrder;
}

export function planRows(elements: DesignElement[], options: PlanOptions): RowPlan {
  const { collapsedIds, rowsOf, rowOrderOf } = options;
  const byId = new Map<string, PlannedRow>();

  const build = (list: DesignElement[], depth: number, order: RowOrder, top: number): PlannedRow[] => {
    const out: PlannedRow[] = [];
    let y = top;
    const gap = depth === 0 ? LAYER_ROW_GAP_ROOT : LAYER_ROW_GAP_NESTED;

    for (const el of orderRowsForPanel(list, order)) {
      const row: PlannedRow = {
        el,
        depth,
        order,
        top: y,
        blockHeight: LAYER_ROW_HEIGHT,
        children: []
      };

      if (!collapsedIds.has(el.id)) {
        const kids = rowsOf(el);
        if (kids.length > 0) {
          const childTop = y + LAYER_ROW_HEIGHT + LAYER_SUBTREE_MARGIN;
          row.children = build(kids, depth + 1, rowOrderOf(el), childTop);
          row.blockHeight =
            LAYER_ROW_HEIGHT +
            LAYER_SUBTREE_MARGIN +
            row.children.reduce((sum, c) => sum + c.blockHeight, 0) +
            LAYER_ROW_GAP_NESTED * (row.children.length - 1);
        }
      }

      byId.set(el.id, row);
      out.push(row);
      y += row.blockHeight + gap;
    }
    return out;
  };

  const roots = build(elements, 0, "z", LAYER_LIST_PADDING);
  const contentHeight =
    LAYER_LIST_PADDING * 2 +
    roots.reduce((sum, r) => sum + r.blockHeight, 0) +
    LAYER_ROW_GAP_ROOT * Math.max(0, roots.length - 1);

  return { roots, byId, contentHeight };
}

export interface RowWindow {
  start: number;
  end: number;
}

export const LAYER_OVERSCAN_ROWS = 8;

export function visibleRowWindow(scrollTop: number, viewportHeight: number, overscanRows = LAYER_OVERSCAN_ROWS): RowWindow {
  const pad = overscanRows * LAYER_ROW_HEIGHT;
  return { start: scrollTop - pad, end: scrollTop + viewportHeight + pad };
}

export function rowIsVisible(row: PlannedRow, window: RowWindow): boolean {
  return row.top < window.end && row.top + row.blockHeight > window.start;
}

export function collapsedRunHeight(rows: PlannedRow[], from: number, to: number, gap: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += rows[i].blockHeight;
  return sum + gap * (to - from - 1);
}

export function selectedSubtreeIds(
  elements: DesignElement[],
  selectedIds: ReadonlySet<string>
): Set<string> {
  const out = new Set<string>();
  for (const id of selectedIds) {
    const el = findElementById(elements, id);
    if (!el) continue;
    for (const childId of collectDescendantIds(el)) out.add(childId);
  }
  return out;
}
