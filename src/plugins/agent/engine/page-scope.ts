import type { DesignDocument, Page } from "../../../core/dsl/types";
import { findPage, getActivePage, withActivePage } from "../../_host";

export interface PageScope {
  page: Page;
  scoped: DesignDocument;
  restore: (next: DesignDocument) => DesignDocument;
}

export type PageScopeResolution =
  | ({ ok: true } & PageScope)
  | { ok: false; error: string; hint: string; pages: Array<{ id: string; name: string }> };

export function listPageRefs(doc: DesignDocument): Array<{ id: string; name: string }> {
  return (doc.pages ?? []).map((p) => ({ id: p.id, name: p.name ?? p.id }));
}

export function resolvePageScope(doc: DesignDocument, pageId?: string): PageScopeResolution {
  const raw = typeof pageId === "string" ? pageId.trim() : "";
  const originalActiveId = doc.activePageId;
  const restore = (next: DesignDocument): DesignDocument =>
    next.activePageId === originalActiveId ? next : { ...next, activePageId: originalActiveId };

  if (!raw) {
    const page = getActivePage(doc);
    return { ok: true, page, scoped: doc, restore };
  }

  const page = findPage(doc, raw);
  if (!page) {
    const pages = listPageRefs(doc);
    const available = pages.map((p) => `${p.name} (${p.id})`).join(", ") || "(none)";
    return {
      ok: false,
      error: `No page matches "${raw}"`,
      hint: `Pass a page id or exact name. Available pages: ${available}`,
      pages
    };
  }
  const scoped = withActivePage(doc, page.id);
  return { ok: true, page, scoped, restore };
}
