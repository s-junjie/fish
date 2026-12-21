
import { OVERRIDABLE_PROPERTIES } from "../dsl/constants";
import type { ComponentElement, DesignDocument, DesignElement, OverridableProperty } from "../dsl/types";
import { findElementById } from "../geometry/tree-query";
import { findMasterComponent } from "./component-inventory";

const TEXT_ONLY: ReadonlySet<string> = new Set(["content", "style", "spans"]);

export function overridableFor(el: DesignElement): OverridableProperty[] {
  return el.type === "text"
    ? [...OVERRIDABLE_PROPERTIES]
    : OVERRIDABLE_PROPERTIES.filter((property) => !TEXT_ONLY.has(property));
}

export function overrideProblem(
  master: ComponentElement,
  override: { targetId?: unknown; property?: unknown },
  doc: DesignDocument
): string | null {
  const property = String(override.property ?? "");
  if (!(OVERRIDABLE_PROPERTIES as readonly string[]).includes(property)) {
    return `"${property}" is not an overridable property`;
  }

  const path = String(override.targetId ?? "").split("/");
  const head = path[0];
  if ((master.children ?? []).length === 0) {
    return `master "${master.name || master.id}" has no child nodes — overrides cannot resolve`;
  }
  let node = head === master.id ? master : findElementById(master.children ?? [], head);
  if (!node) {
    return `"${property}" targets "${head}", which is not a node inside master "${master.name || master.id}"`;
  }

  for (const segment of path.slice(1)) {
    if (node.type !== "instance") {
      return `"${property}" targets "${segment}", but "${node.id}" is a ${node.type} — a path descends only into a nested instance`;
    }
    const nested = findMasterComponent(doc, node.componentId);
    if (!nested) return null;
    const next = findElementById(nested.children ?? [], segment);
    if (!next) {
      return `"${property}" targets "${segment}", which is not a node inside the nested master "${nested.name || nested.id}"`;
    }
    node = next;
  }

  if (!overridableFor(node).includes(property as OverridableProperty)) {
    return `"${property}" cannot be carried by "${node.id}" (${node.type}) — the resolution skips it and the master's value paints`;
  }
  return null;
}
