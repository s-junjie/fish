
import type { AssetRef, DesignDocument, DesignElement, Page } from "../../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../_host";
import { createId } from "../../_host";
import { remintFragmentWithMap } from "../../_host";
import { FISH_CLIPBOARD_TAG } from "../../_host";
import { relayoutDocumentTree } from "../../_host";
import { instanceSizeResolver } from "../../_host";
import type { ImportFigmaFileOutcome } from "./figma-import";
import { createEmptyDocument } from "../../_host";

export interface FigmaImportLanding {
  doc: DesignDocument;
  landedIds: Set<string>;
  landed: DesignElement[];
  ontoCurrentPage: boolean;
}

function pageHasComponents(page: Page): boolean {
  return page.children.some((el) => el.type === "component" || el.type === "componentSet");
}

function reflowImportedPages(
  doc: DesignDocument,
  importedPages: Page[]
): { pages: Page[]; resolverDoc: DesignDocument } {
  let fullDoc: DesignDocument = {
    ...doc,
    pages: [...(doc.pages ?? []), ...importedPages]
  };

  const pages = [...importedPages];
  for (let i = 0; i < pages.length; i++) {
    if (pageHasComponents(pages[i])) {
      pages[i] = {
        ...pages[i],
        children: relayoutDocumentTree(pages[i].children, instanceSizeResolver(fullDoc))
      };
    }
  }

  fullDoc = {
    ...doc,
    pages: [...(doc.pages ?? []), ...pages]
  };

  for (let i = 0; i < pages.length; i++) {
    if (!pageHasComponents(pages[i])) {
      pages[i] = {
        ...pages[i],
        children: relayoutDocumentTree(pages[i].children, instanceSizeResolver(fullDoc))
      };
    }
  }

  fullDoc = {
    ...doc,
    pages: [...(doc.pages ?? []), ...pages]
  };

  return { pages, resolverDoc: fullDoc };
}

export function landFigmaImport(
  doc: DesignDocument,
  result: ImportFigmaFileOutcome,
  options: { paste: boolean }
): FigmaImportLanding {
  const { pages, assets } = remintPages(doc, result);
  if (pages.length === 0) return { doc, landedIds: new Set(), landed: [], ontoCurrentPage: false };

  const ontoCurrentPage = options.paste && result.canvasCount <= 1;

  if (ontoCurrentPage) {
    const [content, ...extras] = pages;
    const { pages: reflowedExtras, resolverDoc } = reflowImportedPages(doc, asNewPages(doc, extras));
    const resolver = instanceSizeResolver(resolverDoc);
    const pasted = relayoutDocumentTree(content.children, resolver);
    let next = updateActivePageElements(doc, [...getActivePage(doc).children, ...pasted]);
    next = {
      ...next,
      pages: [...next.pages, ...reflowedExtras],
      ...(assets.length > 0 ? { assets: [...(doc.assets ?? []), ...assets] } : {})
    };
    return { doc: next, landedIds: collectIds(pasted), landed: pasted, ontoCurrentPage: true };
  }

  const { pages: reflowedPages } = reflowImportedPages(doc, asNewPages(doc, pages));
  const active = reflowedPages[result.activePageIndex] ?? reflowedPages[0];
  return {
    doc: {
      ...doc,
      pages: [...(doc.pages ?? []), ...reflowedPages],
      activePageId: active.id,
      ...(assets.length > 0 ? { assets: [...(doc.assets ?? []), ...assets] } : {})
    },
    landedIds: collectIds(active.children),
    landed: active.children,
    ontoCurrentPage: false
  };
}

function remintPages(
  doc: DesignDocument,
  result: ImportFigmaFileOutcome
): { pages: Page[]; assets: AssetRef[] } {
  const lengths = result.pages.map((page) => page.children.length);
  const { fragment, idMap } = remintFragmentWithMap(doc, {
    tag: FISH_CLIPBOARD_TAG,
    clipId: createId("clip"),
    elements: result.pages.flatMap((page) => page.children),
    masters: [],
    assets: result.assets,
    styles: []
  });

  const pages: Page[] = [];
  let cursor = 0;
  result.pages.forEach((page, i) => {
    const startFrameId = page.startFrameId ? (idMap.get(page.startFrameId) ?? page.startFrameId) : undefined;
    pages.push({
      ...page,
      ...(startFrameId ? { startFrameId } : {}),
      children: fragment.sources.slice(cursor, cursor + lengths[i])
    });
    cursor += lengths[i];
  });
  return { pages, assets: fragment.assets };
}

export function standaloneFigmaDocument(result: ImportFigmaFileOutcome): DesignDocument {
  const landing = landFigmaImport({ ...createEmptyDocument(), pages: [] }, result, { paste: false });
  const name = result.pages[result.activePageIndex]?.name ?? result.pages[0]?.name;
  return name ? { ...landing.doc, name } : landing.doc;
}

function asNewPages(doc: DesignDocument, pages: Page[]): Page[] {
  const taken = new Set((doc.pages ?? []).map((p) => p.name));
  return pages.map((page) => {
    const name = uniquePageName(page.name, taken);
    taken.add(name);
    return { ...page, id: createId("page"), name };
  });
}

function uniquePageName(wanted: string, taken: Set<string>): string {
  if (!taken.has(wanted)) return wanted;
  let n = 2;
  while (taken.has(`${wanted} ${n}`)) n += 1;
  return `${wanted} ${n}`;
}

function collectIds(elements: DesignElement[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: DesignElement[]) => {
    for (const el of list) {
      ids.add(el.id);
      const children = (el as { children?: DesignElement[] }).children;
      if (children?.length) walk(children);
    }
  };
  walk(elements);
  return ids;
}
