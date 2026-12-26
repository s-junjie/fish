import { deepEqual } from "../../core/deep-equal";
import type { DesignDocument, DesignElement, Page } from "../../core/dsl/types";

export interface RunPreviewEntry {
  baseDoc: DesignDocument;
  doc: DesignDocument;
}

function collectIds(els: readonly DesignElement[], out: Set<string>): void {
  for (const el of els) {
    out.add(el.id);
    if ("children" in el && Array.isArray(el.children)) collectIds(el.children, out);
  }
}

function mergePagePreviewDelta(
  composedPage: Page,
  runBasePage: Page | undefined,
  patchPage: Page
): Page {
  if (runBasePage && runBasePage === patchPage) return composedPage;
  const runBaseById = new Map<string, DesignElement>();
  for (const el of runBasePage?.children ?? []) runBaseById.set(el.id, el);
  const patchById = new Map<string, DesignElement>();
  for (const el of patchPage.children) patchById.set(el.id, el);

  const nextChildren: DesignElement[] = [];
  const seen = new Set<string>();
  for (const compEl of composedPage.children) {
    const baseEl = runBaseById.get(compEl.id);
    const patchEl = patchById.get(compEl.id);
    if (baseEl && !patchEl) {
      continue;
    }
    if (patchEl && (!baseEl || (patchEl !== baseEl && !deepEqual(patchEl, baseEl)))) {
      nextChildren.push(patchEl);
      seen.add(compEl.id);
    } else {
      nextChildren.push(compEl);
      seen.add(compEl.id);
    }
  }
  const existingIds = new Set<string>();
  collectIds(nextChildren, existingIds);
  for (const patchEl of patchPage.children) {
    if (!seen.has(patchEl.id) && !runBaseById.has(patchEl.id) && !existingIds.has(patchEl.id)) {
      nextChildren.push(patchEl);
      seen.add(patchEl.id);
    }
  }
  return { ...composedPage, children: nextChildren };
}

export function composeRunPreviews(
  latestDoc: DesignDocument,
  previews: ReadonlyMap<string, RunPreviewEntry>
): DesignDocument | null {
  if (previews.size === 0) return null;
  let composed: DesignDocument = latestDoc;
  for (const { baseDoc: runBase, doc: patchDoc } of previews.values()) {
    if (patchDoc === runBase) continue;
    const runBasePagesById = new Map(runBase.pages.map((p) => [p.id, p]));
    const patchPagesById = new Map(patchDoc.pages.map((p) => [p.id, p]));
    const pages: Page[] = [];
    for (const p of composed.pages) {
      const rp = runBasePagesById.get(p.id);
      const pp = patchPagesById.get(p.id);
      if (rp && !pp) continue;
      pages.push(pp ? mergePagePreviewDelta(p, rp, pp) : p);
    }
    const composedIds = new Set(pages.map((p) => p.id));
    for (const pp of patchDoc.pages) {
      if (!composedIds.has(pp.id) && !runBasePagesById.has(pp.id)) pages.push(pp);
    }
    const activePageId = pages.some((p) => p.id === composed.activePageId)
      ? composed.activePageId
      : pages[0]?.id ?? composed.activePageId;
    composed = {
      ...composed,
      activePageId,
      pages,
      ...(patchDoc.tokens && patchDoc.tokens !== runBase.tokens ? { tokens: patchDoc.tokens } : {}),
      ...(patchDoc.styles && patchDoc.styles !== runBase.styles ? { styles: patchDoc.styles } : {})
    };
  }
  return composed;
}
