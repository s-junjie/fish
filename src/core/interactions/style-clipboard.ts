import { BlendMode, ColorFilter, CornerRadius, DesignDocument, DesignElement, Effect, PaintStack, Stroke, TextElement, TextStyle } from "../dsl/types";
import { updateActivePageElements } from "../dsl/document-ops";
import { deepEqual } from "../deep-equal";
import { editableIds } from "../geometry/lock";
import { mapElements } from "../geometry/tree-ops";
import { relayoutDocumentTree } from "../compile";
import { isStoredNode, resolveInstanceSelection } from "./instance-resolve";
import { overrideDerivedNodes } from "./instance-overrides";

export interface CopiedStyle {
  fills?: PaintStack;
  fillEnabled?: boolean;
  fillStyleId?: string;
  stroke?: Stroke;
  strokes?: Stroke[];
  strokeStyleId?: string;
  effects?: Effect[];
  effectStyleId?: string;
  adjust?: ColorFilter;
  blendMode?: BlendMode;
  opacity?: number;
  borderRadius?: CornerRadius;
  rotateX?: number;
  rotateY?: number;
  perspective?: number;
  skewX?: number;
  skewY?: number;
  textStyle?: TextStyle;
  textStyleId?: string;
}

const STYLE_FIELDS = [
  "fills",
  "fillEnabled",
  "fillStyleId",
  "stroke",
  "strokes",
  "strokeStyleId",
  "effects",
  "effectStyleId",
  "adjust",
  "blendMode",
  "opacity",
  "borderRadius",
  "rotateX",
  "rotateY",
  "perspective",
  "skewX",
  "skewY"
] as const satisfies ReadonlyArray<keyof CopiedStyle>;

export function copyStyleFrom(el: DesignElement | null | undefined): CopiedStyle | null {
  if (!el) return null;
  const out: CopiedStyle = {};
  let found = false;
  for (const field of STYLE_FIELDS) {
    const value = (el as unknown as Record<string, unknown>)[field];
    if (value === undefined) continue;
    (out as Record<string, unknown>)[field] = JSON.parse(JSON.stringify(value));
    found = true;
  }
  if (el.type === "text") {
    const text = el as TextElement;
    if (text.style) {
      out.textStyle = JSON.parse(JSON.stringify(text.style));
      found = true;
    }
    if (text.textStyleId) {
      out.textStyleId = text.textStyleId;
      found = true;
    }
  }
  return found ? out : null;
}

export function applyCopiedStyle(el: DesignElement, copied: CopiedStyle): DesignElement {
  const next = { ...el } as unknown as Record<string, unknown>;
  for (const field of STYLE_FIELDS) {
    if (copied[field] === undefined) continue;
    next[field] = JSON.parse(JSON.stringify(copied[field]));
  }
  if (copied.textStyle && el.type === "text") {
    next.style = { ...(el as TextElement).style, ...copied.textStyle };
  }
  if (copied.textStyleId !== undefined && el.type === "text") {
    next.textStyleId = copied.textStyleId;
  }
  return next as unknown as DesignElement;
}

let slot: CopiedStyle | null = null;

export const styleClipboard = {
  read: (): CopiedStyle | null => slot,
  write: (copied: CopiedStyle | null): void => {
    slot = copied;
  },
  has: (): boolean => slot !== null
};

export interface PasteStyleTargets {
  stored: Set<string>;
  derived: string[];
}

export function pasteStyleTargets(
  doc: DesignDocument,
  elements: DesignElement[],
  selectedIds: Set<string>
): PasteStyleTargets {
  const stored = new Set<string>();
  const derived: string[] = [];
  for (const id of editableIds(elements, selectedIds)) {
    if (isStoredNode(doc, id)) {
      stored.add(id);
      continue;
    }
    const sel = resolveInstanceSelection(doc, id);
    if (!sel || !sel.overridable || sel.node.locked === true) continue;
    derived.push(id);
  }
  return { stored, derived };
}

export function applyCopiedStyleTo(
  doc: DesignDocument,
  elements: DesignElement[],
  selectedIds: Set<string>,
  copied: CopiedStyle
): DesignDocument | null {
  const { stored, derived } = pasteStyleTargets(doc, elements, selectedIds);
  if (stored.size === 0 && derived.length === 0) return null;

  let wroteTree = false;
  const nextElements = mapElements(elements, (el) => {
    if (!stored.has(el.id)) return el;
    const next = applyCopiedStyle(el, copied);
    if (deepEqual(next, el)) return el;
    wroteTree = true;
    return next;
  });
  const base = wroteTree
    ? updateActivePageElements(doc, relayoutDocumentTree(nextElements))
    : doc;
  const overridden =
    derived.length > 0
      ? overrideDerivedNodes(base, derived, (el) => applyCopiedStyle(el, copied))
      : null;
  if (!wroteTree && !overridden) return null;
  return overridden ? overridden.doc : base;
}
