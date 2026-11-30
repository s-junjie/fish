import type { ContainerElement, DesignElement } from "../../core/dsl/types";
import type { RowOrder } from "./row-order";
import {
  computeParentOrigin,
  findElementById,
  findParentById,
  moveElementsInTree,
  preserveCanvasPositionsAfterReparent,
  reconcileSizingAfterReparent,
  ReparentRefusal,
  reparentRefusal
} from "../../core/geometry/tree-ops";
import { relayoutDocumentTree } from "../../core/compile";

export type LayerDropPosition = "before" | "after" | "inside";
export type LayerDropSlot = "above" | "below" | "inside";

export const LAYER_DRAG_MIME = "application/x-fish-layers";

export function arrayDropPosition(slot: LayerDropSlot, order: RowOrder): LayerDropPosition {
  if (slot === "inside") return "inside";
  const above = slot === "above";
  return (above && order === "z") || (!above && order === "flow") ? "after" : "before";
}

export function layerDragBlock(selectedIds: Set<string>, pressedId: string): string[] {
  return selectedIds.has(pressedId) && selectedIds.size > 1 ? [...selectedIds] : [pressedId];
}

export function readLayerDragIds(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return [];
  const packed = dataTransfer.getData(LAYER_DRAG_MIME);
  if (packed) {
    try {
      const ids: unknown = JSON.parse(packed);
      if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
    } catch {
    }
  }
  const single = dataTransfer.getData("text/plain");
  return single ? [single] : [];
}

function outermostSources(elements: DesignElement[], sourceIds: string[]): string[] {
  const wanted = new Set(sourceIds);
  return sourceIds.filter((id) => {
    if (!wanted.has(id) || !findElementById(elements, id)) return false;
    let parent = findParentById(elements, id);
    while (parent) {
      if (wanted.has(parent.id)) return false;
      parent = findParentById(elements, parent.id);
    }
    return true;
  });
}

export type LayerDropRefusal = "locked-target" | ReparentRefusal;

export function applyLayerDrop(
  elements: DesignElement[],
  sourceIds: string[],
  targetId: string,
  position: LayerDropPosition
): { elements: DesignElement[] } | { refused: LayerDropRefusal } {
  if (position === "inside" && findElementById(elements, targetId)?.locked) {
    return { refused: "locked-target" };
  }

  const block = outermostSources(elements, sourceIds);
  if (block.length === 0) return { elements };

  const landingParentId = position === "inside" ? targetId : findParentById(elements, targetId)?.id ?? null;
  for (const id of block) {
    const refusal = reparentRefusal(elements, id, landingParentId);
    if (refusal) return { refused: refusal };
  }

  const previousParents = new Map<string, ContainerElement | null>(
    block.map((id) => [id, findParentById(elements, id)])
  );
  const originsBefore = new Map<string, { x: number; y: number }>(
    block.map((id) => [id, computeParentOrigin(elements, id)])
  );

  let moved = moveElementsInTree(elements, block, targetId, position);
  moved = preserveCanvasPositionsAfterReparent(moved, originsBefore);
  for (const [id, previousParent] of previousParents) {
    moved = reconcileSizingAfterReparent(moved, id, previousParent);
  }
  return { elements: relayoutDocumentTree(moved) };
}
