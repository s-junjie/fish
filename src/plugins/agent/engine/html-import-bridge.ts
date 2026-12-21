import type { DesignDocument, DesignElement, DesignToken } from "../../../core/dsl/types";
import {
  collectDescendantIds,
  colorTokenColor,
  findElementById,
  getActivePage,
  insertElementIntoContainer,
  instanceSizeResolver,
  isContainer,
  layoutOf,
  normalizeRuntimeDocument,
  relayoutDocumentTree,
  resolveInstanceSelection,
  syncDocumentBindings,
  updateActivePageElements
} from "../../_host";
import { importHtmlDocument } from "../../_shared/html-import/html-import";
import { withImportedDesignSystem } from "../../_shared/import-common/imported-tokens";
import type { OpOutcome } from "../../_shared/agent-core/ops/apply-ops";

const ARTBOARD_GAP = 64;

let cachedRealDom: boolean | null = null;

export function hasRealDomLayout(): boolean {
  if (cachedRealDom !== null) return cachedRealDom;
  if (typeof document === "undefined" || typeof DOMParser === "undefined" || !document.body) {
    cachedRealDom = false;
    return false;
  }
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;left:-99999px;top:0;width:10px;height:10px;pointer-events:none";
  document.body.appendChild(probe);
  const rect = probe.getBoundingClientRect();
  probe.remove();
  cachedRealDom = rect.width > 0 && rect.height > 0;
  return cachedRealDom;
}

function documentIds(doc: DesignDocument): string[] {
  return doc.pages.flatMap((page) =>
    page.children.flatMap((el) => [el.id, ...collectDescendantIds(el)])
  );
}

function buildTokenRootCss(tokens: readonly DesignToken[] | undefined): string {
  if (!tokens || tokens.length === 0) return "";
  const lines: string[] = [];
  for (const tok of tokens) {
    const rawName = tok.name.replace(/[/. ]+/g, "-").replace(/[^a-zA-Z0-9_-]/g, "").toLowerCase();
    if (!rawName) continue;
    if (tok.type === "color") {
      const hex = colorTokenColor(tok);
      if (hex) lines.push(`--${rawName}:${hex};`);
    } else if (tok.type === "number" && typeof tok.value === "number" && Number.isFinite(tok.value)) {
      lines.push(`--${rawName}:${tok.value}px;`);
    }
  }
  return lines.length > 0 ? `:root{${lines.join("")}}` : "";
}

function wrapHtmlForImport(html: string, tokenCss: string): { wrapped: string; isFullDoc: boolean } {
  const isFullDoc = /<body[\s>]/i.test(html);
  const tokenStyle = tokenCss ? `<style data-fish-tokens>${tokenCss}</style>` : "";
  if (isFullDoc) {
    if (!tokenStyle) return { wrapped: html, isFullDoc: true };
    if (/<head[\s>]/i.test(html)) {
      return { wrapped: html.replace(/<head([^>]*)>/i, `<head$1>${tokenStyle}`), isFullDoc: true };
    }
    return { wrapped: `${tokenStyle}${html}`, isFullDoc: true };
  }
  const reset = "*,*::before,*::after{box-sizing:border-box;}html,body{margin:0;padding:0;background:transparent;}";
  return {
    wrapped: `<!doctype html><html><head><style>${tokenCss}${reset}</style></head><body>${html}</body></html>`,
    isFullDoc: false
  };
}

function unwrapImportedElements(elements: DesignElement[], isFullDoc: boolean): DesignElement[] {
  if (isFullDoc || elements.length !== 1) return elements;
  const root = elements[0];
  if (root.type !== "frame" || root.children.length === 0) return elements;
  const hasChrome =
    (root.fills?.length ?? 0) > 0 ||
    (root.strokes?.length ?? 0) > 0 ||
    (root.effects?.length ?? 0) > 0 ||
    Boolean(layoutOf(root));
  if (hasChrome) return elements;
  const minX = Math.min(...root.children.map((c) => c.x));
  const minY = Math.min(...root.children.map((c) => c.y));
  return root.children.map((c) => ({
    ...c,
    x: Math.round((c.x - minX) * 100) / 100,
    y: Math.round((c.y - minY) * 100) / 100
  }));
}

function offsetSideBySide(existing: readonly DesignElement[], incoming: DesignElement[]): DesignElement[] {
  if (existing.length === 0 || incoming.length === 0) return incoming;
  const rightMost = Math.max(...existing.map((el) => el.x + el.width));
  const topMost = Math.min(...existing.map((el) => el.y));
  const minX = Math.min(...incoming.map((el) => el.x));
  const minY = Math.min(...incoming.map((el) => el.y));
  const dx = Math.round(rightMost + ARTBOARD_GAP - minX);
  const dy = Math.round(topMost - minY);
  return incoming.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
}

export interface BrowserHtmlOpResult {
  ok: boolean;
  doc: DesignDocument;
  outcome: OpOutcome;
  unmappedCount?: number;
}

export async function applyBrowserInsertHtmlOp(
  doc: DesignDocument,
  raw: Record<string, unknown>,
  opIndex: number,
  signal?: AbortSignal
): Promise<BrowserHtmlOpResult> {
  const html = typeof raw.html === "string" ? raw.html.trim() : "";
  if (!html) {
    return { ok: false, doc, outcome: { index: opIndex, op: "insert-html", ok: false, detail: "insert-html needs `html: string`" } };
  }

  const page = getActivePage(doc);
  const els = page.children ?? [];
  const rawParentId = typeof raw.parentId === "string" ? raw.parentId.trim() : "";
  const foundParent = rawParentId ? findElementById(els, rawParentId) : null;
  const isRootAlias =
    !foundParent && (rawParentId === "root" || rawParentId === "canvas" || rawParentId === page.id);
  const parentId = isRootAlias ? undefined : rawParentId || undefined;
  const parent = parentId ? foundParent : null;

  if (parentId && !parent) {
    const derived = resolveInstanceSelection(doc, parentId);
    const detail = derived
      ? `"${parentId}" is inside an instance; target the master component or patch the instance directly`
      : `no element with id "${parentId}"`;
    return { ok: false, doc, outcome: { index: opIndex, op: "insert-html", ok: false, id: parentId, detail } };
  }
  if (parent && !isContainer(parent)) {
    return {
      ok: false,
      doc,
      outcome: {
        index: opIndex,
        op: "insert-html",
        ok: false,
        id: parentId,
        detail: `"${parentId}" is a ${parent.type}; only a frame / component can take children`
      }
    };
  }

  const viewportWidth = parent ? Math.max(1, Math.round(parent.width)) : Math.max(320, doc.canvas?.width || 1440);
  const viewportHeight = parent ? Math.max(1, Math.round(parent.height)) : Math.max(320, doc.canvas?.height || 900);
  const tokenCss = buildTokenRootCss(doc.tokens);
  const { wrapped, isFullDoc } = wrapHtmlForImport(html, tokenCss);

  try {
    const imported = await importHtmlDocument(wrapped, {
      rootName: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Section",
      viewportWidth,
      viewportHeight,
      styles: doc.styles ?? [],
      tokens: doc.tokens ?? [],
      takenIds: documentIds(doc),
      signal
    });

    let incoming = unwrapImportedElements(imported.elements, isFullDoc);
    if (incoming.length === 0) {
      return { ok: false, doc, outcome: { index: opIndex, op: "insert-html", ok: false, detail: "insert-html produced no elements" } };
    }

    const insertIndex = typeof raw.index === "number" && Number.isFinite(raw.index) ? raw.index : undefined;
    if (!parentId && insertIndex === undefined) {
      incoming = offsetSideBySide(els, incoming);
    }

    let nextEls = els;
    incoming.forEach((node, i) => {
      const at = insertIndex !== undefined ? insertIndex + i : undefined;
      nextEls = insertElementIntoContainer(nextEls, node, parentId, at);
    });

    let nextDoc: DesignDocument = {
      ...updateActivePageElements(doc, nextEls),
      ...withImportedDesignSystem(doc, imported.tokens),
      ...(imported.assets.length > 0 ? { assets: [...(doc.assets ?? []), ...imported.assets] } : {})
    };

    const normalized = normalizeRuntimeDocument(nextDoc);
    nextDoc = syncDocumentBindings(normalized.document);
    const active = getActivePage(nextDoc);
    nextDoc = updateActivePageElements(
      nextDoc,
      relayoutDocumentTree(active.children ?? [], instanceSizeResolver(nextDoc))
    );

    return {
      ok: true,
      doc: nextDoc,
      outcome: {
        index: opIndex,
        op: "insert-html",
        ok: true,
        id: incoming[0].id,
        detail: `imported ${incoming.length} element(s) from HTML`
      },
      unmappedCount: imported.report.unmapped.length
    };
  } catch (err) {
    return {
      ok: false,
      doc,
      outcome: {
        index: opIndex,
        op: "insert-html",
        ok: false,
        detail: err instanceof Error ? err.message : String(err)
      }
    };
  }
}
