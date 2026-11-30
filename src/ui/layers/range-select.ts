import type { DesignElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-ops";
import { orderRowsForPanel, RowOrder } from "./row-order";

export type RowChildren = (el: DesignElement) => DesignElement[];

export type RowOrderOf = (parent: DesignElement) => RowOrder;

export function visibleLayerRowIds(
  elements: DesignElement[],
  collapsedIds: ReadonlySet<string>,
  rowsOf: RowChildren = childrenOf,
  rowOrderOf: RowOrderOf = () => "z"
): string[] {
  const out: string[] = [];
  const walk = (list: DesignElement[], order: RowOrder) => {
    for (const el of orderRowsForPanel(list, order)) {
      out.push(el.id);
      if (collapsedIds.has(el.id)) continue;
      const children = rowsOf(el);
      if (children.length > 0) walk(children, rowOrderOf(el));
    }
  };
  walk(elements, "z");
  return out;
}

export function layerRangeSelection(
  rowIds: string[],
  anchorId: string | null,
  targetId: string,
  selectedIds: ReadonlySet<string>
): Set<string> | null {
  if (!anchorId || !selectedIds.has(anchorId)) return null;
  const from = rowIds.indexOf(anchorId);
  const to = rowIds.indexOf(targetId);
  if (from === -1 || to === -1) return null;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  return new Set(rowIds.slice(lo, hi + 1));
}
