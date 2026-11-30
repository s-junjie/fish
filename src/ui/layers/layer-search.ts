import { batch, signal } from "@preact/signals";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { layerRowsOf } from "./instance-rows";

export const layerSearchOpen = signal(false);
export const layerSearchFocusTick = signal(0);

export function openLayerSearch(): void {
  batch(() => {
    layerSearchOpen.value = true;
    layerSearchFocusTick.value = layerSearchFocusTick.peek() + 1;
  });
}

export function closeLayerSearch(): void {
  layerSearchOpen.value = false;
}

export interface LayerSearchFilter {
  includeIds: Set<string>;
  expandIds: Set<string>;
  matchCount: number;
}

export function filterLayerTree(
  elements: DesignElement[],
  query: string,
  doc?: DesignDocument
): LayerSearchFilter | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;

  const includeIds = new Set<string>();
  const expandIds = new Set<string>();
  let matchCount = 0;

  const visit = (el: DesignElement): boolean => {
    const label = (el.name || el.type || "").toLowerCase();
    const selfMatches = label.includes(q);
    if (selfMatches) matchCount++;

    let childMatches = false;
    for (const kid of layerRowsOf(doc, el)) {
      if (visit(kid)) childMatches = true;
    }

    if (childMatches) expandIds.add(el.id);
    if (selfMatches || childMatches) {
      includeIds.add(el.id);
      return true;
    }
    return false;
  };

  for (const el of elements) {
    visit(el);
  }

  return { includeIds, expandIds, matchCount };
}
