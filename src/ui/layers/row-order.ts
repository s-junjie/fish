import type { DesignDocument, DesignElement, InstanceElement } from "../../core/dsl/types";
import { isContainer } from "../../core/geometry/tree-ops";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { layoutOf } from "../../core/dsl/layout-flat";

export type RowOrder = "z" | "flow";

export function rowOrderOf(doc: DesignDocument | null | undefined, parent: DesignElement | null): RowOrder {
  if (!parent) return "z";
  if (isContainer(parent)) return layoutOf(parent) ? "flow" : "z";
  if (parent.type === "instance" && doc) {
    const master = findMasterComponent(doc, (parent as InstanceElement).componentId);
    return master && layoutOf(master) ? "flow" : "z";
  }
  return "z";
}

export function orderRowsForPanel(rows: DesignElement[], order: RowOrder): DesignElement[] {
  return order === "flow" ? rows : [...rows].reverse();
}

export function isOutOfFlow(order: RowOrder, el: DesignElement): boolean {
  return order === "flow" && el.position === "absolute";
}
