import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-ops";
import { ancestorChain } from "../../core/interactions/component-swap";

export function exportUnits(doc: DesignDocument, selected: readonly DesignElement[]): DesignElement[] {
  const ids = new Set(selected.map((el) => el.id));
  return selected.filter((el) => !ancestorChain(doc, el.id).slice(0, -1).some((parent) => ids.has(parent.id)));
}

export function paintedElements(
  elements: readonly DesignElement[],
  out: DesignElement[] = []
): DesignElement[] {
  for (const el of elements) {
    if (el.visible === false) continue;
    out.push(el);
    paintedElements(childrenOf(el), out);
  }
  return out;
}

export function exportNames(units: readonly DesignElement[]): string[] {
  const taken = new Map<string, number>();
  return units.map((el) => {
    const base = (el.name || el.type || "layer").replace(/[\\/:*?"<>|]/g, "_").trim() || "layer";
    const key = base.toLowerCase();
    const seen = (taken.get(key) ?? 0) + 1;
    taken.set(key, seen);
    return seen === 1 ? base : `${base}-${seen}`;
  });
}
