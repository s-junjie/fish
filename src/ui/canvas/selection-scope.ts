import { DesignElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-query";

const descendants = new WeakMap<DesignElement, ReadonlySet<string>>();

function descendantIds(el: DesignElement): ReadonlySet<string> {
  const hit = descendants.get(el);
  if (hit) return hit;
  const ids = new Set<string>();
  const walk = (parent: DesignElement) => {
    for (const child of childrenOf(parent)) {
      ids.add(child.id);
      walk(child);
    }
  };
  walk(el);
  descendants.set(el, ids);
  return ids;
}

export function selectionTouchesSubtree(el: DesignElement, changed: ReadonlySet<string>): boolean {
  if (changed.size === 0) return false;
  if (childrenOf(el).length > 0) {
    const ids = descendantIds(el);
    for (const id of changed) if (ids.has(id)) return true;
  }
  if (el.type === "instance") {
    const prefix = `${el.id}_`;
    for (const id of changed) if (id.startsWith(prefix)) return true;
  }
  return false;
}
