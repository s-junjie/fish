import type { DesignDocument, DesignStyle, DesignToken, DocumentMode } from "../../../core/dsl/types";
import { getDocumentModes, getDocumentNumberModes } from "../../_host";

export interface ImportedTokens {
  tokens: DesignToken[];
  styles: DesignStyle[];
  modes: DocumentMode[];
  numberModes?: DocumentMode[];
}

export function importedDesignSystem(
  tokens: readonly DesignToken[],
  modes: readonly DocumentMode[],
  styles: readonly DesignStyle[] = [],
  numberModes: readonly DocumentMode[] = []
): ImportedTokens {
  return {
    tokens: tokens.slice(),
    styles: styles.slice(),
    modes: modes.slice(),
    ...(numberModes.length > 0 ? { numberModes: numberModes.slice() } : {})
  };
}

export function withImportedDesignSystem(
  doc: DesignDocument,
  imported?: ImportedTokens
): Partial<DesignDocument> {
  if (!imported) return {};
  const next: Partial<DesignDocument> = {};
  if (imported.tokens.length > 0) {
    next.tokens = [...(doc.tokens ?? []), ...imported.tokens];
  }
  if (imported.styles.length > 0) next.styles = [...(doc.styles ?? []), ...imported.styles];
  const modes = getDocumentModes(doc);
  const added = imported.modes.filter((mode) => !modes.some((existing) => existing.id === mode.id));
  if (added.length > 0) next.modes = [...modes, ...added];

  const numberModes = getDocumentNumberModes(doc);
  const addedNumberModes = (imported.numberModes ?? []).filter(
    (mode) => !numberModes.some((existing) => existing.id === mode.id)
  );
  if (addedNumberModes.length > 0) next.numberModes = [...numberModes, ...addedNumberModes];
  return next;
}
