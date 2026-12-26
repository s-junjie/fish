import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext } from "../../../core/plugins/plugin-contract";

const pageMemoryByDocRef = new WeakMap<object, { pageId?: string; activePageId?: string }>();

export function rememberToolPage(
  host: PluginHostContext | undefined,
  pageId: string | undefined,
  doc: DesignDocument
): void {
  const ref = host?.docRef;
  if (!ref || !pageId) return;
  const entry = pageMemoryByDocRef.get(ref);
  if (entry) {
    entry.pageId = pageId;
    entry.activePageId = doc.activePageId;
    return;
  }
  pageMemoryByDocRef.set(ref, { pageId, activePageId: doc.activePageId });
}

export function clearRememberedToolPage(host: PluginHostContext | undefined): void {
  const ref = host?.docRef;
  if (!ref) return;
  pageMemoryByDocRef.delete(ref);
}

export function rememberedToolPageId(host: PluginHostContext | undefined, doc: DesignDocument): string | undefined {
  const ref = host?.docRef;
  if (!ref) return undefined;
  const memory = pageMemoryByDocRef.get(ref);
  if (!memory?.pageId) return undefined;
  if (memory.activePageId !== doc.activePageId) {
    delete memory.pageId;
    return undefined;
  }
  const exists = (doc.pages ?? []).some((page) => page.id === memory.pageId);
  if (!exists) {
    delete memory.pageId;
    return undefined;
  }
  return memory.pageId;
}

export function buildScopedPageNotice(
  doc: DesignDocument,
  explicitPageParam: string | undefined,
  resolvedPageId: string | undefined
): string | undefined {
  if (explicitPageParam || !resolvedPageId || resolvedPageId === doc.activePageId) return undefined;
  const target = (doc.pages ?? []).find((p) => p.id === resolvedPageId);
  const active = (doc.pages ?? []).find((p) => p.id === doc.activePageId);
  if (!target || !active) return undefined;
  return `Scoped to remembered page "${target.name ?? target.id}" (${target.id}); active canvas page is "${active.name ?? active.id}" (${active.id}). Pass pageId explicitly to switch.`;
}
