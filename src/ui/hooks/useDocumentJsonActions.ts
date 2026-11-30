import { useCallback, useState } from "preact/hooks";
import { t } from "../../i18n";
import { compactDocumentJson } from "../../core/document-json";
import { mergeDocumentPages } from "../../core/document-import";
import { pickDocumentJson, readDocumentJsonFile, saveDocumentJson, type PickedJson } from "../../core/persistence/json-file";
import { relayoutDocumentTree } from "../../core/compile";
import { readDroppedDocument } from "../../core/import/dropped-intake";
import type { DesignDocument } from "../../core/dsl/types";
import type { EditorStore } from "../../core/store/editor-store";
import type { SaveStatusKind } from "./useFileWriteback";
import { materializeDocument } from "../../core/assets/asset-source";

interface DocumentJsonActions {
  exportJson: () => Promise<boolean>;
  copyCompact: () => Promise<boolean>;
  pendingImport: PickedJson | null;
  canUseFilePicker: boolean;
  openImport: () => Promise<void>;
  closeImport: () => void;
  pickImportFile: () => Promise<void>;

  importFromFile: (file: File) => void;

  importDroppedFiles: (files: readonly File[]) => Promise<void>;
  replaceWith: (doc: DesignDocument) => void;
  mergeWith: (doc: DesignDocument) => void;
}

export function useDocumentJsonActions(
  store: EditorStore,
  flashSaveStatus: (message: string, kind?: SaveStatusKind) => void
): DocumentJsonActions {
  const [pendingImport, setPendingImport] = useState<PickedJson | null>(null);

  const canUseFilePicker = typeof (globalThis as { showOpenFilePicker?: unknown }).showOpenFilePicker === "function";

  const exportJson = useCallback(async () => {
    const res = await saveDocumentJson(await materializeDocument(store.getDoc()));
    if (res.ok) flashSaveStatus(t("documentJson.exported"));
    else if (res.reason !== "aborted") flashSaveStatus(t("documentJson.exportFailed"), "error");
    return res.ok;
  }, [store, flashSaveStatus]);

  const copyCompact = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(compactDocumentJson(await materializeDocument(store.getDoc())));
      flashSaveStatus(t("documentJson.copiedCompact"));
      return true;
    } catch {
      flashSaveStatus(t("documentJson.copyFailed"), "error");
      return false;
    }
  }, [store, flashSaveStatus]);

  const closeImport = useCallback(() => setPendingImport(null), []);

  const adopt = useCallback((res: { ok: true; picked: PickedJson } | { ok: false; reason: string }) => {
    if (!res.ok) {
      if (res.reason !== "aborted") flashSaveStatus(t("documentJson.importUnreadable"), "error");
      return;
    }
    setPendingImport(res.picked);
  }, [flashSaveStatus]);

  const pickImportFile = useCallback(async () => {
    adopt(await pickDocumentJson());
  }, [adopt]);

  const importFromFile = useCallback(
    (file: File) => {
      void readDocumentJsonFile(file).then(adopt);
    },
    [adopt]
  );

  const openImport = useCallback(() => pickImportFile(), [pickImportFile]);


  const importDroppedFiles = useCallback(
    async (files: readonly File[]) => {
      const [file, ...rest] = files;
      if (!file) return;
      const res = await readDroppedDocument(file, {
        onProgress: (stage, done, total) => {
          if (stage === "images" && total > 0)
            flashSaveStatus(t("figmaImport.progressImages", { n: done, k: total }), "busy");
        }
      });
      if (!res.ok) {
        flashSaveStatus(res.message, "error");
        return;
      }
      adopt({ ok: true, picked: res.picked });
      if (rest.length > 0) flashSaveStatus(t("documentJson.dropSingleOnly"));
    },
    [adopt, flashSaveStatus]
  );


  const replaceWith = useCallback(
    (incoming: DesignDocument) => {
      const doc: DesignDocument = {
        ...incoming,
        pages: incoming.pages.map((page) => ({ ...page, children: relayoutDocumentTree(page.children) }))
      };
      store.commit(doc);
      closeImport();
      flashSaveStatus(t("documentJson.replaced"));
    },
    [store, closeImport, flashSaveStatus]
  );

  const mergeWith = useCallback(
    (incoming: DesignDocument) => {
      store.commit(mergeDocumentPages(store.getDoc(), incoming));
      closeImport();
      flashSaveStatus(t("documentJson.merged", { pages: incoming.pages?.length ?? 1 }));
    },
    [store, closeImport, flashSaveStatus]
  );

  return {
    exportJson,
    copyCompact,
    pendingImport,
    canUseFilePicker,
    openImport,
    closeImport,
    pickImportFile,
    importFromFile,
    importDroppedFiles,
    replaceWith,
    mergeWith
  };
}