import { INTERACTION_ATTRIBUTE, parseInteractionsAttr, staticExportUrlOf } from "./dsl/interactions";
import { normalizeLink } from "./dsl/link";

const SVG_NS = "http://www.w3.org/2000/svg";

export function wrapLinkedElements(root: Element): void {
  for (const node of Array.from(root.querySelectorAll(`[${INTERACTION_ATTRIBUTE}]`))) {
    const raw = node.getAttribute(INTERACTION_ATTRIBUTE);
    node.removeAttribute(INTERACTION_ATTRIBUTE);
    const url = staticExportUrlOf(parseInteractionsAttr(raw));
    const href = url ? normalizeLink(url) : undefined;
    const parent = node.parentNode;
    const doc = node.ownerDocument;
    if (!href || !parent || !doc) continue;
    const anchor = doc.createElementNS(SVG_NS, "a");
    anchor.setAttribute("href", href);
    anchor.setAttribute("target", "_blank");
    anchor.setAttribute("rel", "noopener noreferrer");
    parent.insertBefore(anchor, node);
    anchor.appendChild(node);
  }
}
