import { ComponentSetElement, DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { findComponentSetNode, findParentById } from "../../core/geometry/tree-ops";

export function setNodeOf(doc: DesignDocument, el: { id: string }): ComponentSetElement | null {
  const parent = findParentById(getActivePage(doc).children, el.id);
  if (parent?.type !== "componentSet") return null;
  return findComponentSetNode(getActivePage(doc).children, parent.id);
}
