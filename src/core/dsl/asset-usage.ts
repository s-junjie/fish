import { getActivePage } from "./document-ops";
import type { DesignDocument, DesignElement, Page } from "./types";

export function pageRoots(doc: DesignDocument): DesignElement[] {
  return doc.pages?.length
    ? doc.pages.flatMap((page) => page.children ?? [])
    : getActivePage(doc).children ?? [];
}

function countInto(root: unknown, counts: Map<string, number>, seen: WeakSet<object>): void {
  const note = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (seen.has(value as object)) return;
    seen.add(value as object);
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "assetId" || key === "posterAssetId") && typeof child === "string") note(child);
      else visit(child);
    }
    const property = (value as { property?: unknown }).property;
    const overridden = (value as { value?: unknown }).value;
    if ((property === "assetId" || property === "posterAssetId") && typeof overridden === "string") {
      note(overridden);
    }
  };
  visit(root);
}

const pageCountCache = new WeakMap<Page, Map<string, number>>();

function pageCounts(page: Page): Map<string, number> {
  const hit = pageCountCache.get(page);
  if (hit) return hit;
  const counts = new Map<string, number>();
  const seen = new WeakSet<object>();
  countInto(page.children, counts, seen);
  countInto(page.background, counts, seen);
  countInto(page.presentBackdrop, counts, seen);
  countInto(page.canvas, counts, seen);
  pageCountCache.set(page, counts);
  return counts;
}

export function assetUsageCounts(doc: DesignDocument): Map<string, number> {
  const counts = new Map<string, number>();
  const pages = doc.pages ?? [];
  if (pages.length > 0) {
    for (const page of pages) {
      for (const [id, n] of pageCounts(page)) counts.set(id, (counts.get(id) ?? 0) + n);
    }
  } else {
    countInto(getActivePage(doc).children, counts, new WeakSet<object>());
  }
  const seen = new WeakSet<object>();
  countInto(doc.canvas, counts, seen);
  countInto(doc.styles, counts, seen);
  return reuseCountsIfEqual(counts);
}

let lastCounts: Map<string, number> | null = null;

function reuseCountsIfEqual(next: Map<string, number>): Map<string, number> {
  const prev = lastCounts;
  if (prev && prev.size === next.size) {
    let same = true;
    for (const [id, n] of next) {
      if (prev.get(id) !== n) {
        same = false;
        break;
      }
    }
    if (same) return prev;
  }
  lastCounts = next;
  return next;
}

export function referencedAssetIds(doc: DesignDocument): Set<string> {
  return new Set(assetUsageCounts(doc).keys());
}

export function unusedAssetIds(doc: DesignDocument): string[] {
  const counts = assetUsageCounts(doc);
  return (doc.assets ?? []).map((asset) => asset.id).filter((id) => !counts.has(id));
}

export interface DanglingAssetRef {
  assetId: string;
  elementId?: string;
  property: string;
}

export function danglingAssetRefs(doc: DesignDocument): DanglingAssetRef[] {
  const declared = new Set((doc.assets ?? []).map((asset) => asset.id));
  const out: DanglingAssetRef[] = [];
  const seen = new Set<string>();
  const note = (id: string, elementId: string | undefined, property: string): void => {
    if (!id || declared.has(id)) return;
    const key = `${elementId ?? ""}\u0000${id}\u0000${property}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ assetId: id, property, ...(elementId ? { elementId } : {}) });
  };
  const visited = new WeakSet<object>();
  const visit = (value: unknown, owner: string | undefined): void => {
    if (!value || typeof value !== "object") return;
    if (visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, owner);
      return;
    }
    const record = value as Record<string, unknown>;
    const ownerId = typeof record.id === "string" && typeof record.type === "string" ? record.id : owner;
    const property = record.property;
    const overridden = record.value;
    if ((property === "assetId" || property === "posterAssetId") && typeof overridden === "string") {
      note(overridden, ownerId, property);
    }
    for (const [key, child] of Object.entries(record)) {
      if ((key === "assetId" || key === "posterAssetId") && typeof child === "string") {
        note(child, ownerId, key);
        continue;
      }
      visit(child, ownerId);
    }
  };
  for (const page of doc.pages ?? []) {
    visit(page.background, page.id);
    visit(page.presentBackdrop, page.id);
    visit(page.canvas, page.id);
    visit(page.children, undefined);
  }
  if (!doc.pages?.length) visit(getActivePage(doc).children, undefined);
  visit(doc.canvas, undefined);
  visit(doc.styles, undefined);
  return out;
}
