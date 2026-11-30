
import type { CompileDiagnostic } from "./compile";
import type { DesignDocument, DesignElement } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { findElementById, flattenElements } from "./geometry/tree-ops";

export interface ScopedValidate {
  elementId: string;
  elements: number;
  inScope: CompileDiagnostic[];
  elsewhere: CompileDiagnostic[];
}

export function scopeValidate(
  doc: DesignDocument,
  elementId: string,
  diagnostics: CompileDiagnostic[]
): ScopedValidate | null {
  const found = findElementById(getActivePage(doc).children ?? [], elementId);
  if (!found) return null;

  const ids = new Set<string>([found.id]);
  for (const el of flattenElements((found as { children?: DesignElement[] }).children ?? [])) ids.add(el.id);

  const inScope: CompileDiagnostic[] = [];
  const elsewhere: CompileDiagnostic[] = [];
  for (const d of diagnostics) (d.elementId && ids.has(d.elementId) ? inScope : elsewhere).push(d);

  return { elementId, elements: ids.size, inScope, elsewhere };
}
