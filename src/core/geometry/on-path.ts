import type { DesignElement, TextElement, TextSpan } from "../dsl/types";
import { getShapeLocalPath } from "./gradient-utils";
import { reversePathData } from "./path-data";
import { findElementById, flattenElements } from "./tree-ops";


export interface OnPathGuide {
  d: string;
  reversed: boolean;
}

const CLOSED_TYPES = new Set(["rect", "ellipse", "polygon", "star"]);

export function onPathGuide(elements: DesignElement[], el: TextElement): OnPathGuide | null {
  const onPath = el.onPath;
  if (!onPath?.pathId) return null;
  const target = findElementById(elements, onPath.pathId);
  if (!target) return null;

  const local = getShapeLocalPath(target);
  if (!local) return null;
  if (onPath.side !== "in") {
    const loop = CLOSED_TYPES.has(target.type) ? `${local} ${local}` : local;
    return { d: loop, reversed: false };
  }

  if (CLOSED_TYPES.has(target.type)) {
    const flipped = reversePathData(local);
    if (!flipped) return { d: `${local} ${local}`, reversed: false };
    return { d: `${flipped} ${flipped}`, reversed: true };
  }

  const flipped = reversePathData(local);
  return flipped ? { d: flipped, reversed: true } : { d: local, reversed: false };
}

export function onPathRunText(el: TextElement, guide: OnPathGuide | null): string {
  const content = el.content ?? "";
  if (!guide?.reversed) return content;
  return Array.from(content).reverse().join("");
}

export function onPathRunSpans(el: TextElement, guide: OnPathGuide | null): TextSpan[] | null {
  const spans = el.spans;
  if (!spans || spans.length === 0) return null;
  if (!guide?.reversed) return spans;
  return spans
    .slice()
    .reverse()
    .map((span) => ({ ...span, text: Array.from(span.text).reverse().join("") }));
}

export function buildOnPathGuides(elements: DesignElement[]): Map<string, OnPathGuide> {
  const guides = new Map<string, OnPathGuide>();
  for (const el of flattenElements(elements)) {
    if (el.type !== "text") continue;
    const guide = onPathGuide(elements, el);
    if (guide) guides.set(el.id, guide);
  }
  return guides;
}
