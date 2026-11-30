import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { childrenOf } from "../../core/geometry/tree-query";

const LOD_EFFECTS = new Set(["backdrop-blur", "liquid-glass", "drop-shadow"]);

function subtreeHasLodEffect(el: DesignElement): boolean {
  for (const ef of el.effects ?? []) {
    if (ef && ef.enabled !== false && LOD_EFFECTS.has(ef.type)) return true;
  }
  for (const child of childrenOf(el)) {
    if (subtreeHasLodEffect(child)) return true;
  }
  return false;
}

export function documentNeedsFilterLod(doc: DesignDocument): boolean {
  for (const page of doc.pages ?? []) {
    for (const child of page.children ?? []) {
      if (subtreeHasLodEffect(child)) return true;
    }
  }
  return false;
}
