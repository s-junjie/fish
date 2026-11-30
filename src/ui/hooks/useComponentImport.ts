import { useCallback } from "preact/hooks";
import { DesignDocument } from "../../core/dsl/types";
import { parseFishDocument, importComponentsFromDocument } from "../../core/interactions/import-components";
import { t } from "../../i18n";

interface ComponentImportOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  setHintMessage: (message: string) => void;
}

export function useComponentImport({ docRef, commitSnapshot, setHintMessage }: ComponentImportOptions) {
  return useCallback(
    async (file: File) => {
      try {
        const source = parseFishDocument(await file.text());
        const result = source ? importComponentsFromDocument(docRef.current, source) : null;
        if (!result || result.names.length === 0) {
          setHintMessage(t("assets.importFailed"));
          return;
        }
        commitSnapshot(result.doc);
        setHintMessage(t("assets.imported"));
      } catch {
        setHintMessage(t("assets.importFailed"));
      }
    },
    [docRef, commitSnapshot, setHintMessage]
  );
}
