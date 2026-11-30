
import type { DesignDocument, DesignElement, TextElement, TextStyleDefinition } from "../dsl/types";
import { declaresFallback, firstNamedFamily } from "../font-stack";
import { mapElements } from "../geometry/tree-edit";
import { relayoutDocumentTree } from "../layout/auto-layout";
import { instanceSizeResolver } from "./instance-size";

export type FontReplaceScope = "document" | { readonly elementIds: ReadonlySet<string> };

const keyOf = (family: string | undefined | null): string => firstNamedFamily(family ?? "").toLowerCase();

function claims(family: string | undefined, fromKey: string): boolean {
  return Boolean(family) && keyOf(family) === fromKey && !declaresFallback(family!);
}

export function replaceFontFamily(
  doc: DesignDocument,
  from: string,
  to: string,
  scope: FontReplaceScope
): DesignDocument {
  const fromKey = keyOf(from);
  if (!fromKey || !to.trim()) return doc;
  const selection = scope === "document" ? null : scope.elementIds;
  let touched = false;

  const replacedPages = (doc.pages ?? []).map((page) => {
    const children = mapElements(page.children ?? [], (el) => {
      if (el.type !== "text") return el;
      if (selection && !selection.has(el.id)) return el;
      const text = el as TextElement;

      const style = claims(text.style?.fontFamily, fromKey)
        ? { ...text.style, fontFamily: to }
        : text.style;
      const spans = text.spans?.length
        ? text.spans.map((span) =>
            claims(span.style?.fontFamily, fromKey)
              ? { ...span, style: { ...span.style, fontFamily: to } }
              : span
          )
        : text.spans;
      const spansChanged = spans !== text.spans;
      if (style === text.style && !spansChanged) return el;

      const nextEl: TextElement = { ...text, ...(style ? { style } : {}), ...(spans ? { spans } : {}) };
      if (selection) delete (nextEl as { textStyleId?: string }).textStyleId;
      return nextEl;
    });
    const changed = children !== page.children;
    if (changed) touched = true;
    return { page, children, changed };
  });

  const styles = selection
    ? doc.styles
    : doc.styles?.map((style) => {
        if (style.styleType !== "text") return style;
        const text = style as TextStyleDefinition;
        if (!claims(text.style?.fontFamily, fromKey)) return style;
        touched = true;
        return { ...text, style: { ...text.style, fontFamily: to } };
      });

  const fonts = selection ? doc.fonts : doc.fonts?.filter((font) => keyOf(font.family) !== fromKey);

  if (!touched) return doc;
  const next: DesignDocument = {
    ...doc,
    pages: replacedPages.map(({ page, children }) => (page.children === children ? page : { ...page, children }))
  };
  if (styles) next.styles = styles;
  if (fonts !== doc.fonts) {
    if (fonts && fonts.length > 0) next.fonts = fonts;
    else delete (next as { fonts?: unknown }).fonts;
  }

  const resolver = instanceSizeResolver(next);
  next.pages = next.pages.map((page, i) => {
    if (!replacedPages[i]?.changed) return page;
    return { ...page, children: relayoutDocumentTree(page.children, resolver) };
  });

  return next;
}

