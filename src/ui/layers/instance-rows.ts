import type { DesignDocument, DesignElement, InstanceElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-ops";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { resolvedChildren, resolvedRoute } from "../../core/interactions/component-swap";

export function hasRows(doc: DesignDocument | null | undefined, el: DesignElement): boolean {
  if (childrenOf(el).length > 0) return true;
  if (el.type !== "instance" || !doc) return false;
  const master = findMasterComponent(doc, (el as InstanceElement).componentId);
  return Boolean(master && (master.children || []).length > 0);
}

export function layerRowsOf(doc: DesignDocument | null | undefined, el: DesignElement): DesignElement[] {
  return resolvedChildren(doc, el);
}

export function derivedRowPath(doc: DesignDocument | null | undefined, id: string): string[] {
  if (!doc) return [];
  const route = resolvedRoute(doc, id);
  return route ? route.map((row) => row.id) : [];
}
