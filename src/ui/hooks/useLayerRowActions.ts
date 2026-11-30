import { useCallback } from "preact/hooks";
import { DesignDocument } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { mapElements } from "../../core/geometry/tree-ops";
import { setElementLocked } from "../../core/geometry/lock";
import { overrideDerivedNodes } from "../../core/interactions/instance-overrides";
import { relayoutDocumentTree } from "../../core/compile";
import { applyLayerDrop, LayerDropPosition } from "../layers/layer-reorder";
import { t } from "../../i18n";

interface LayerRowActionsOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  showHint: (message: string) => void;
  endRename: () => void;
}

export function useLayerRowActions({
  docRef,
  commitSnapshot,
  showHint,
  endRename
}: LayerRowActionsOptions) {
  const reorder = useCallback(
    (sourceIds: string[], targetId: string, position: LayerDropPosition) => {
      const result = applyLayerDrop(getActivePage(docRef.current).children, sourceIds, targetId, position);
      if ("refused" in result) {
        if (result.refused === "instance-in-own-master") showHint(t("component.selfNestingInstance"));
        else if (result.refused === "component-in-component") showHint(t("component.nestedMaster"));
        else if (result.refused === "variant-out-of-set") showHint(t("component.variantOutOfSet"));
        else if (result.refused === "section-in-frame") showHint(t("section.intoFrame"));
        return;
      }
      commitSnapshot(updateActivePageElements(docRef.current, result.elements));
    },
    [docRef, commitSnapshot, showHint]
  );

  const toggleVisibility = useCallback(
    (id: string, nextVis: boolean) => {
      const derived = overrideDerivedNodes(
        docRef.current,
        [id],
        (el) => ({ ...el, visible: nextVis })
      );
      if (derived) {
        commitSnapshot(derived.doc);
        return;
      }
      const cur = getActivePage(docRef.current);
      const nextElements = mapElements(cur.children, (item) =>
        item.id === id ? { ...item, visible: nextVis } : item
      );
      commitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(nextElements)));
    },
    [docRef, commitSnapshot]
  );

  const toggleLock = useCallback(
    (id: string, nextLocked: boolean) => {
      const derived = overrideDerivedNodes(
        docRef.current,
        [id],
        (el) => ({ ...el, locked: nextLocked })
      );
      if (derived) {
        commitSnapshot(derived.doc);
        return;
      }
      const cur = getActivePage(docRef.current);
      const nextElements = setElementLocked(cur.children, id, nextLocked);
      commitSnapshot(updateActivePageElements(docRef.current, nextElements));
    },
    [docRef, commitSnapshot]
  );

  const commitRename = useCallback(
    (id: string, newName: string) => {
      const cur = getActivePage(docRef.current);
      const nextElements = mapElements(cur.children, (item) =>
        item.id === id ? { ...item, name: newName } : item
      );
      commitSnapshot(updateActivePageElements(docRef.current, nextElements));
      endRename();
    },
    [docRef, commitSnapshot, endRename]
  );

  return { reorder, toggleVisibility, toggleLock, commitRename };
}
