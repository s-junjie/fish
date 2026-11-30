import { DesignDocument, DesignElement } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { mapElements } from "../geometry/tree-ops";
import { commitInstanceOverrides, isStoredNode, resolveInstanceSelection } from "./instance-resolve";

export interface DerivedOverrideResult {
  doc: DesignDocument;
  applied: string[];
}

export function overrideDerivedNodes(
  doc: DesignDocument,
  ids: Iterable<string>,
  updater: (el: DesignElement) => DesignElement
): DerivedOverrideResult | null {
  let next = doc;
  const applied: string[] = [];
  for (const id of ids) {
    const sel = resolveInstanceSelection(next, id);
    if (!sel || !sel.overridable) continue;
    const written = commitInstanceOverrides(next, [sel], updater);
    if (!written) continue;
    next = written;
    applied.push(id);
  }
  return applied.length > 0 ? { doc: next, applied } : null;
}

export function writeNodeEdit(
  doc: DesignDocument,
  id: string,
  updater: (el: DesignElement) => DesignElement
): DesignDocument | null {
  if (isStoredNode(doc, id)) {
    const children = getActivePage(doc).children;
    const next = mapElements(children, (el) => (el.id === id ? updater(el) : el));
    if (next === children) return null;
    return updateActivePageElements(doc, next);
  }
  return overrideDerivedNodes(doc, [id], updater)?.doc ?? null;
}
