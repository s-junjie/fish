import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { editableIds } from "../../core/geometry/lock";
import { hasStoredSelection } from "../../core/interactions/instance-resolve";
import { t } from "../../i18n";


export function refuseDerivedEdit(
  doc: DesignDocument,
  selectedIds: Set<string>,
  setHintMessage?: (msg: string) => void
): boolean {
  if (selectedIds.size === 0) return false;
  if (hasStoredSelection(doc, selectedIds)) return false;
  setHintMessage?.(t("component.derivedChildLocked"));
  return true;
}

export function editableSelection(
  elements: DesignElement[],
  selectedIds: Set<string>
): Set<string> {
  return editableIds(elements, selectedIds);
}
