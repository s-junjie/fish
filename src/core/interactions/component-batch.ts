import { DesignDocument, DesignElement } from "../dsl/types";
import { findParentById } from "../geometry/tree-ops";
import { canCreateComponentHere } from "./component-inventory";
import { createComponentFromElement } from "./component-ops";

export function promotionTargets(elements: DesignElement[], selected: DesignElement[]): DesignElement[] {
  if (selected.length < 2) return [];
  const ids = new Set(selected.map((el) => el.id));
  const hasSelectedAncestor = (el: DesignElement) => {
    let cur = findParentById(elements, el.id);
    while (cur) {
      if (ids.has(cur.id)) return true;
      cur = findParentById(elements, cur.id);
    }
    return false;
  };
  return selected.filter((el) => canCreateComponentHere(elements, el) && !hasSelectedAncestor(el));
}

export interface PromotionResult {
  doc: DesignDocument;
  created: string[];
  hoisted: boolean;
}

export function promoteSelectionToComponents(
  doc: DesignDocument,
  targets: DesignElement[]
): PromotionResult | null {
  let next = doc;
  const created: string[] = [];
  let hoisted = false;
  for (const el of targets) {
    const step = createComponentFromElement(next, el.id);
    if (!step.component) continue;
    next = step.doc;
    created.push(step.component.id);
    if (step.hoisted.length > 0) hoisted = true;
  }
  return created.length === 0 ? null : { doc: next, created, hoisted };
}
