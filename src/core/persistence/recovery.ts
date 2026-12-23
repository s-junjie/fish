import type { DesignDocument, Page } from "../dsl/types";
import { adoptTopLevelElements } from "../dsl/document-ops";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import type { KVBackend } from "./backend";
import { BY_FILE } from "./backend";
import type { SnapshotDoc } from "./assets";
import { stableHash, stableHashTrimmed, cachedHash, objectHash } from "./hash";
import { foldHtmlSources } from "../document-json";

export interface RecoveryRecord {
  key: string;
  docKey: string;
  fileId: string;
  forkId: string;
  updatedAt: string;
  doc: SnapshotDoc;
  assetHashes?: string[];
  docVersion?: string;
  appVersion?: string;
  comments?: unknown;
  contentHash?: string;
}

interface MetaRow {
  key: string;
  fileId: string;
  forkId: string;
  docKey: string;
  fileContentHash: string;
}

export interface RecoveryStore {
  save(record: RecoveryRecord): Promise<void>;
  load(docKey: string): Promise<RecoveryRecord | undefined>;
  meta(fileId: string): Promise<MetaRow | undefined>;
  saveMeta(fileId: string, forkId: string, docKey: string, fileContentHash: string): Promise<void>;
  setFileContentHash(fileId: string, hash: string): Promise<void>;
  clear(docKey: string): Promise<void>;
  all(): Promise<RecoveryRecord[]>;
  allForFile(fileId: string): Promise<RecoveryRecord[]>;
}

class KVRecoveryStore implements RecoveryStore {
  constructor(private backend: KVBackend) { }

  save(record: RecoveryRecord): Promise<void> {
    return this.backend.put("recovery", record);
  }

  load(docKey: string): Promise<RecoveryRecord | undefined> {
    return this.backend.get("recovery", docKey) as Promise<RecoveryRecord | undefined>;
  }

  meta(fileId: string): Promise<MetaRow | undefined> {
    return this.backend.get("meta", fileId) as Promise<MetaRow | undefined>;
  }

  async saveMeta(fileId: string, forkId: string, docKey: string, fileContentHash: string): Promise<void> {
    await this.backend.put("meta", {
      key: fileId,
      fileId,
      forkId,
      docKey,
      fileContentHash
    } as MetaRow);
  }

  async setFileContentHash(fileId: string, hash: string): Promise<void> {
    const existing = await this.meta(fileId);
    if (!existing) return;
    await this.backend.put("meta", { ...existing, fileContentHash: hash } as MetaRow);
  }

  all(): Promise<RecoveryRecord[]> {
    return this.backend.getAll("recovery") as Promise<RecoveryRecord[]>;
  }

  allForFile(fileId: string): Promise<RecoveryRecord[]> {
    if (!this.backend.getAllBy) {
      return this.all().then((rows) => rows.filter((row) => row.fileId === fileId));
    }
    return this.backend.getAllBy("recovery", BY_FILE, fileId) as Promise<RecoveryRecord[]>;
  }

  clear(docKey: string): Promise<void> {
    return this.backend.delete("recovery", docKey);
  }
}

export function createRecoveryStore(backend: KVBackend): RecoveryStore {
  return new KVRecoveryStore(backend);
}

function withoutViewport(page: Page): Page {
  const metadata = page.metadata;
  if (!metadata || metadata.viewport === undefined) return page;
  const { viewport: _camera, ...rest } = metadata;
  const stripped: Page = { ...page };
  if (Object.keys(rest).length > 0) stripped.metadata = rest;
  else delete stripped.metadata;
  return stripped;
}

const hashMemo = new WeakMap<DesignDocument, string>();
const pageHashMemo = new WeakMap<Page, string>();

function pageHasHtmlElement(list: unknown): boolean {
  if (!Array.isArray(list)) return false;
  for (let i = 0; i < list.length; i++) {
    const el = list[i] as { type?: string; children?: unknown } | null;
    if (!el) continue;
    if (el.type === "html") return true;
    if (el.children && pageHasHtmlElement(el.children)) return true;
  }
  return false;
}

function hashSinglePage(doc: DesignDocument, page: Page): string {
  const hit = pageHashMemo.get(page);
  if (hit !== undefined) return hit;
  const norm = normalizeRuntimeDocument({ ...doc, pages: [page] }, { preserveUnknown: true }).document;
  const normPage = norm.pages?.[0] ?? page;
  const h = cachedHash(JSON.stringify(withoutViewport(normPage)));
  if (!pageHasHtmlElement(page.children) && !pageHasHtmlElement(normPage.children)) {
    pageHashMemo.set(page, h);
  }
  return h;
}

export function computeContentHash(doc: DesignDocument): string {
  const memo = hashMemo.get(doc);
  if (memo !== undefined) return memo;

  const rawElements = (doc as { elements?: unknown }).elements;
  const hasTopLevel = Array.isArray(rawElements) && rawElements.length > 0;
  const rawHtmlSources = (doc as { htmlSources?: Record<string, unknown> }).htmlSources;
  const hasHtmlPool = Boolean(rawHtmlSources && Object.keys(rawHtmlSources).length > 0);
  const rawPages = Array.isArray(doc.pages) ? doc.pages : [];
  const canUsePageCache = !hasTopLevel && !hasHtmlPool && rawPages.every((p) => p && !pageHasHtmlElement(p.children));

  let canonicalDoc: DesignDocument;
  let pageHashes: string[];
  if (canUsePageCache) {
    canonicalDoc = normalizeRuntimeDocument({ ...doc, pages: [] }, { preserveUnknown: true }).document;
    pageHashes = rawPages.map((page) => hashSinglePage(doc, page));
  } else {
    canonicalDoc = normalizeRuntimeDocument(adoptTopLevelElements(doc), { preserveUnknown: true }).document;
    const folded = foldHtmlSources(canonicalDoc as unknown as Record<string, unknown>);
    const pages = (Array.isArray(folded.pages) ? folded.pages : canonicalDoc.pages) as Page[];
    pageHashes = pages.map((page) => cachedHash(JSON.stringify(withoutViewport(page))));
  }

  const parts: string[] = [
    canonicalDoc.version ?? "",
    canonicalDoc.id ?? "",
    canonicalDoc.name ?? "",
    canonicalDoc.activePageId ?? "",
    canonicalDoc.thumbnailNodeId ?? "",
    canonicalDoc.activeTheme ?? "",
    canonicalDoc.activeNumberMode ?? "",
    JSON.stringify(canonicalDoc.canvas ?? null),
    JSON.stringify(canonicalDoc.tokens ?? null),
    JSON.stringify(canonicalDoc.styles ?? null),
    JSON.stringify(canonicalDoc.modes ?? null),
    JSON.stringify(canonicalDoc.numberModes ?? null),
    JSON.stringify(canonicalDoc.fonts ?? null),
    JSON.stringify(canonicalDoc.variables ?? null),
    ...pageHashes
  ];
  const liveAssets = (doc.assets ?? []) as { uri?: string }[];
  for (const [i, a] of (canonicalDoc.assets ?? []).entries()) {
    const uri = (a as { uri?: string }).uri ?? "";
    const live = liveAssets[i];
    parts.push(live && (live.uri ?? "") === uri ? objectHash(live, uri) : cachedHash(uri));
  }
  const hash = stableHash(parts.join("\u0001"));
  hashMemo.set(doc, hash);
  return hash;
}

export function computePayloadHash(payloadText: string): string {
  return stableHashTrimmed(payloadText);
}

export interface ForkResolution {
  forkId: string;
  docKey: string;
  fileContentHash: string;
  forked: boolean;
}

export async function resolveFork(
  fileId: string,
  doc: DesignDocument,
  store: RecoveryStore,
  payloadHash?: string
): Promise<ForkResolution> {
  const hash = payloadHash ?? computeContentHash(doc);
  const existing = await store.meta(fileId);
  if (!existing) {
    await store.saveMeta(fileId, fileId, fileId, hash);
    return { forkId: fileId, docKey: fileId, fileContentHash: hash, forked: false };
  }
  if (existing.fileContentHash === hash) {
    return {
      forkId: existing.forkId,
      docKey: existing.docKey,
      fileContentHash: hash,
      forked: false
    };
  }
  const forkId = `${fileId}#${hash.slice(0, 8)}`;
  await store.saveMeta(fileId, forkId, forkId, hash);
  return { forkId, docKey: forkId, fileContentHash: hash, forked: true };
}
