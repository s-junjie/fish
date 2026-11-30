import { useMemo } from "preact/hooks";
import type { EditorStore } from "../../core/store/editor-store";

export function useReadOnlyLock(store: EditorStore, readOnly: boolean) {
  useMemo(() => {
    if (readOnly) store.setReadOnly("shared-file");
  }, [readOnly, store]);
}
