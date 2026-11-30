import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { relayoutDocumentTree } from "../../core/compile";
import { instanceSizeResolver } from "../../core/interactions/instance-size";
import { clearHeldMasters } from "../../core/interactions/detached-masters";
import { perfClear, perfTotals } from "../../core/perf";

export interface UseTestBridgeOptions {
  docRef: { current: DesignDocument };
  selectedIds: Set<string>;
  setSelectedIds: (ids: Set<string>) => void;
  commitSnapshot: (doc: DesignDocument) => void;
  undo: () => void;
  redo: () => void;
}

let live: UseTestBridgeOptions | null = null;
let installed = false;

function installBridge(): void {
  (window as any).__FISH_BRIDGE__ = {
    getDoc: () => live!.docRef.current,
    getElements: () => getActivePage(live!.docRef.current).children,
    applyDoc: (newDoc: DesignDocument) => {
      clearHeldMasters();
      const cur = getActivePage(newDoc);
      live!.commitSnapshot(
        updateActivePageElements(
          newDoc,
          relayoutDocumentTree(cur.children, instanceSizeResolver(newDoc))
        )
      );
    },
    setElements: (elements: DesignElement[], patch: Partial<DesignDocument> = {}) => {
      clearHeldMasters();
      const base: DesignDocument = { ...live!.docRef.current, ...patch };
      live!.commitSnapshot(
        updateActivePageElements(
          base,
          relayoutDocumentTree(elements, instanceSizeResolver(base))
        )
      );
    },
    insertElement: (el: DesignElement) => {
      const cur = getActivePage(live!.docRef.current);
      live!.commitSnapshot(updateActivePageElements(live!.docRef.current, [...cur.children, el]));
    },
    selectElement: (id: string) => live!.setSelectedIds(new Set([id])),
    selectElements: (ids: string[]) => live!.setSelectedIds(new Set(ids)),
    getSelectedIds: () => Array.from(live!.selectedIds),
    perf: () => perfTotals(),
    perfClear: () => perfClear(),
    undo: () => live!.undo(),
    redo: () => live!.redo()
  };
}

export function useTestBridge(options: UseTestBridgeOptions) {
  live = options;
  if (installed || typeof window === "undefined") return;
  installed = true;
  installBridge();
}
