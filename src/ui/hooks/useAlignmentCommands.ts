import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { elementAABB } from "../../core/geometry/element-bounds";
import type { Rect } from "../../core/geometry/bounds";
import { transformBoundsToAABB } from "../../core/geometry/bounds";
import type { SmartSelectionInfo } from "../../core/geometry/smart-selection";
import { tidySpacing } from "../../core/geometry/smart-spacing";
import { mapElements } from "../../core/geometry/tree-ops";
import type { AlignmentType } from "../../core/interactions/alignment";
import { worldMatrixOf } from "../../core/interactions/component-swap";
import { useEditorCommandSpecs } from "../commands/editor-commands";
import { placeAt } from "./smart-drag-plan";

interface UseAlignmentCommandsOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  selectedIds: Set<string>;
  smartSelection?: SmartSelectionInfo | null;
  align: (type: AlignmentType) => void;
}

export function useAlignmentCommands({
  docRef,
  commitSnapshot,
  selectedIds,
  smartSelection,
  align
}: UseAlignmentCommandsOptions) {
  useEditorCommandSpecs(() => {
    const canTidy = Boolean(
      smartSelection && !smartSelection.parentFrame && !smartSelection.gapsEven && smartSelection.unevenAxes.length > 0
    );
    const canDistribute = selectedIds.size > 2;

    const tidy = () => {
      if (!canTidy || !smartSelection) return;
      const boxOf = (el: DesignElement): Rect =>
        transformBoundsToAABB(elementAABB(el), worldMatrixOf(docRef.current, el))!;
      const deltas = new Map<string, { dx: number; dy: number }>();
      for (const axis of smartSelection.unevenAxes) {
        const step = tidySpacing(smartSelection, boxOf, axis);
        if (!step) continue;
        for (const [id, delta] of step) {
          const prev = deltas.get(id) ?? { dx: 0, dy: 0 };
          deltas.set(id, { dx: prev.dx + delta.dx, dy: prev.dy + delta.dy });
        }
      }
      if (deltas.size === 0) return;
      commitSnapshot(
        updateActivePageElements(
          docRef.current,
          mapElements(getActivePage(docRef.current).children, (el) => {
            const delta = deltas.get(el.id);
            if (!delta || (delta.dx === 0 && delta.dy === 0)) return el;
            return placeAt(el, el.x + delta.dx, el.y + delta.dy);
          })
        )
      );
    };

    return [
      ["tidyUp", { run: tidy, enabled: () => canTidy }],
      ["distributeHorizontalSpacing", { run: () => align("distribute-h"), enabled: () => canDistribute }],
      ["distributeVerticalSpacing", { run: () => align("distribute-v"), enabled: () => canDistribute }]
    ];
  });
}
