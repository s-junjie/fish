import type { DesignDocument, DesignElement, InstanceElement } from "../../core/dsl/types";
import { clipsAxes, overflowAxes, type OverflowFields } from "../../core/dsl/overflow";
import { getActivePage } from "../../core/dsl/document-ops";
import { layoutOf } from "../../core/dsl/layout-flat";
import { findParentById } from "../../core/geometry/tree-ops";
import { ancestorChain } from "../../core/interactions/component-swap";
import { findMasterComponent } from "../../core/interactions/component-inventory";
import { resolveInstanceBox } from "../../core/interactions/instance-inherit";

export function selectionParent(doc: DesignDocument, el: DesignElement): DesignElement | null {
  const elements = getActivePage(doc).children;
  const stored = findParentById(elements, el.id);
  if (stored) return stored;
  const chain = ancestorChain(doc, el.id);
  return chain.length > 1 ? chain[chain.length - 2] : null;
}

export function isInstanceChild(el: DesignElement): boolean {
  return Boolean((el as { __instanceId?: string }).__instanceId);
}

export function parentPlacesChildren(doc: DesignDocument, parent: DesignElement): boolean {
  if (layoutOf(parent)) return true;
  if (parent.type !== "instance") return false;
  const master = findMasterComponent(doc, (parent as InstanceElement).componentId);
  return Boolean(master && layoutOf(master));
}

export function canConstrainChild(el: DesignElement, placesChildren: boolean): boolean {
  if (isInstanceChild(el)) return false;
  return !placesChildren || el.position === "absolute";
}

export function parentScrollOf(
  doc: DesignDocument,
  parent: DesignElement
): { clips: boolean; scrolls: boolean } {
  const box =
    parent.type === "instance"
      ? (() => {
          const master = findMasterComponent(doc, (parent as InstanceElement).componentId);
          return master ? resolveInstanceBox(parent as InstanceElement, master) : null;
        })()
      : parent;
  const axes = overflowAxes(box as OverflowFields | null);
  return { clips: clipsAxes(axes), scrolls: axes.x === "auto" || axes.y === "auto" };
}
