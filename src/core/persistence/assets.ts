import type { AssetRef, DesignDocument, DesignElement, HtmlEmbedElement, HtmlSource, Page } from "../dsl/types";
import { flattenElements, mapElements } from "../geometry/tree-edit";
import { HTML_REF_PREFIX } from "../interactions/html-embed-loader";
import type { KVBackend } from "./backend";
import { objectHash } from "./hash";
import { materializeRef } from "../assets/asset-source";

export type SnapshotDoc = Omit<DesignDocument, "assets"> & { assets?: string[]; pages: Page[] };

export const SRCDOC_REF_PREFIX = "fish-srcdoc:";

type WithPages = { pages: Page[] };

const pageHtmlEmbedsCache = new WeakMap<Page, readonly HtmlEmbedElement[]>();

function pageHtmlEmbeds(page: Page | undefined): readonly HtmlEmbedElement[] {
  if (!page || !Array.isArray(page.children)) return [];
  const hit = pageHtmlEmbedsCache.get(page);
  if (hit) return hit;
  const embeds = flattenElements(page.children).filter(
    (el): el is HtmlEmbedElement => el.type === "html"
  );
  pageHtmlEmbedsCache.set(page, embeds);
  return embeds;
}

function htmlEmbeds(doc: WithPages): HtmlEmbedElement[] {
  if (!Array.isArray(doc.pages)) return [];
  const out: HtmlEmbedElement[] = [];
  for (const page of doc.pages) {
    const list = pageHtmlEmbeds(page);
    for (let i = 0; i < list.length; i++) out.push(list[i]);
  }
  return out;
}

function mapSrcdocs<T extends WithPages>(doc: T, fn: (html: string) => string): T {
  if (!Array.isArray(doc.pages)) return doc;
  let changed = false;
  const pages = doc.pages.map((page) => {
    if (!Array.isArray(page?.children) || pageHtmlEmbeds(page).length === 0) return page;
    const children = mapElements(page.children, (el: DesignElement) => {
      if (el.type !== "html") return el;
      const html = (el as HtmlEmbedElement).srcdoc;
      if (typeof html !== "string" || !html) return el;
      const next = fn(html);
      if (next === html) return el;
      changed = true;
      return { ...el, srcdoc: next } as DesignElement;
    });
    return children === page.children ? page : { ...page, children };
  });
  return changed ? { ...doc, pages } : doc;
}

function srcdocRef(html: string): AssetRef {
  return { id: "srcdoc", name: "HTML embed", uri: html };
}

const sourceRefPool = new WeakMap<HtmlSource, { text: string; ref: AssetRef }>();
const elSrcdocRefPool = new WeakMap<HtmlEmbedElement, { html: string; ref: AssetRef }>();

function cachedSourceRef(source: HtmlSource, text: string): AssetRef {
  const cached = sourceRefPool.get(source);
  if (cached && cached.text === text) return cached.ref;
  const ref = srcdocRef(text);
  sourceRefPool.set(source, { text, ref });
  return ref;
}

function cachedElSrcdocRef(el: HtmlEmbedElement, html: string): AssetRef {
  const cached = elSrcdocRefPool.get(el);
  if (cached && cached.html === html) return cached.ref;
  const ref = srcdocRef(html);
  elSrcdocRefPool.set(el, { html, ref });
  return ref;
}

export interface AssetStore {
  put(ref: AssetRef): Promise<string>;
  getMany(hashes: string[]): Promise<(AssetRef | undefined)[]>;

  acquire(hashes: string[]): Promise<void>;

  release(hashes: string[]): Promise<void>;
}

export function hashAsset(ref: AssetRef): string {
  return "a" + objectHash(ref, ref.uri || ref.id || "");
}

interface AssetRow {
  key: string;
  ref: AssetRef;
  refCount: number;
}

interface ResidentRow {
  refCount: number;
  ref: WeakRef<AssetRef>;
}

class KVAssetStore implements AssetStore {

  private resident = new Map<string, ResidentRow | null>();

  constructor(private backend: KVBackend) {}

  private async known(hash: string): Promise<AssetRow | undefined> {
    const cached = this.resident.get(hash);
    if (cached === null) return undefined;
    if (cached) {
      const ref = cached.ref.deref();
      if (ref) return { key: hash, ref, refCount: cached.refCount };
    }
    const row = (await this.backend.get("assets", hash)) as AssetRow | undefined;
    this.remember(hash, row);
    return row;
  }

  private remember(hash: string, row: AssetRow | undefined): void {
    this.resident.set(hash, row ? { refCount: row.refCount, ref: new WeakRef(row.ref) } : null);
  }

  private async write(hash: string, row: AssetRow): Promise<void> {
    this.remember(hash, row);
    await this.backend.put("assets", row);
  }

  async put(ref: AssetRef): Promise<string> {
    const hash = hashAsset(ref);
    const existing = await this.known(hash);
    if (existing && sameStoredRef(existing.ref, ref)) return hash;
    await this.write(hash, { key: hash, ref, refCount: existing ? existing.refCount : 0 });
    return hash;
  }


  async getMany(hashes: string[]): Promise<(AssetRef | undefined)[]> {
    const rows = await Promise.all(
      hashes.map((h) => this.backend.get("assets", h) as Promise<AssetRow | undefined>)
    );
    return rows.map((r) => r?.ref);
  }


  private async flush(puts: AssetRow[], deletes: string[]): Promise<void> {
    if (puts.length === 0 && deletes.length === 0) return;
    if (this.backend.putMany && this.backend.deleteMany) {
      await this.backend.putMany("assets", puts);
      await this.backend.deleteMany("assets", deletes);
      return;
    }
    for (const row of puts) await this.backend.put("assets", row);
    for (const key of deletes) await this.backend.delete("assets", key);
  }

  async acquire(hashes: string[]): Promise<void> {
    const rows = new Map<string, AssetRow>();
    for (const hash of hashes) {
      const existing = rows.get(hash) ?? (await this.known(hash));
      if (!existing) continue;
      const row = { ...existing, refCount: existing.refCount + 1 };
      rows.set(hash, row);
      this.remember(hash, row);
    }
    await this.flush([...rows.values()], []);
  }

  async release(hashes: string[]): Promise<void> {
    const rows = new Map<string, AssetRow>();
    const deleted = new Set<string>();
    for (const hash of hashes) {
      if (deleted.has(hash)) continue;
      const existing = rows.get(hash) ?? (await this.known(hash));
      if (!existing) continue;
      const next = existing.refCount - 1;
      if (next <= 0) {
        rows.delete(hash);
        deleted.add(hash);
        this.resident.delete(hash);
      } else {
        const row = { ...existing, refCount: next };
        rows.set(hash, row);
        this.remember(hash, row);
      }
    }
    await this.flush([...rows.values()], [...deleted]);
  }
}

function sameStoredRef(a: AssetRef, b: AssetRef): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.uri === b.uri &&
      a.name === b.name &&
      a.width === b.width &&
      a.height === b.height &&
      a.duration === b.duration &&
      a.credit?.name === b.credit?.name &&
      a.credit?.url === b.credit?.url)
  );
}

export function createAssetStore(backend: KVBackend): AssetStore {
  return new KVAssetStore(backend);
}

export async function toSnapshotAssets(
  doc: DesignDocument,
  assets: AssetStore
): Promise<{ doc: SnapshotDoc; hashes: string[] }> {
  const bitmapHashes: string[] = [];
  for (const ref of doc.assets ?? []) bitmapHashes.push(await assets.put(await materializeRef(ref)));

  const docs = new Map<string, string>();
  const srcdocHashes: string[] = [];
  for (const el of htmlEmbeds(doc)) {
    const html = el.srcdoc;
    if (!html || html.startsWith(HTML_REF_PREFIX)) continue;
    if (html.startsWith(SRCDOC_REF_PREFIX)) {
      srcdocHashes.push(html.slice(SRCDOC_REF_PREFIX.length));
      continue;
    }
    let hash = docs.get(html);
    if (!hash) {
      hash = await assets.put(cachedElSrcdocRef(el, html));
      docs.set(html, hash);
    }
    srcdocHashes.push(hash);
  }

  const sourceTable: Record<string, HtmlSource> = {};
  const sourceHashes: string[] = [];
  for (const [key, source] of Object.entries(doc.htmlSources ?? {})) {
    const text = source?.text;
    if (typeof text !== "string" || !text) {
      sourceTable[key] = source;
      continue;
    }
    if (text.startsWith(SRCDOC_REF_PREFIX)) {
      sourceHashes.push(text.slice(SRCDOC_REF_PREFIX.length));
      sourceTable[key] = source;
      continue;
    }
    let hash = docs.get(text);
    if (!hash) {
      hash = await assets.put(cachedSourceRef(source, text));
      docs.set(text, hash);
    }
    sourceHashes.push(hash);
    sourceTable[key] = { ...source, text: SRCDOC_REF_PREFIX + hash };
  }

  const stripped = mapSrcdocs(doc, (html) => {
    const hash = docs.get(html);
    return hash ? SRCDOC_REF_PREFIX + hash : html;
  });
  const hashes = [...bitmapHashes, ...srcdocHashes, ...sourceHashes];
  return {
    doc: {
      ...stripped,
      assets: bitmapHashes,
      ...(Object.keys(sourceTable).length > 0 ? { htmlSources: sourceTable } : {})
    },
    hashes
  };
}

export async function fromSnapshotAssets(
  doc: SnapshotDoc,
  assets: AssetStore
): Promise<DesignDocument> {
  const bitmapHashes = doc.assets ?? [];
  const sourceEntries = Object.entries(doc.htmlSources ?? {});
  const locatorHashes = [
    ...new Set(
      [
        ...htmlEmbeds(doc).map((el) => el.srcdoc),
        ...sourceEntries.map(([, source]) => source?.text)
      ]
        .filter((s): s is string => typeof s === "string" && s.startsWith(SRCDOC_REF_PREFIX))
        .map((s) => s.slice(SRCDOC_REF_PREFIX.length))
    )
  ];
  const resolved = await assets.getMany([...bitmapHashes, ...locatorHashes]);
  const restored: AssetRef[] = resolved
    .slice(0, bitmapHashes.length)
    .map((r, i) => r ?? { id: `missing_${i}`, name: "Missing asset", uri: "" });

  const docs = new Map<string, string>();
  locatorHashes.forEach((hash, i) => {
    const uri = resolved[bitmapHashes.length + i]?.uri;
    if (uri !== undefined) docs.set(hash, uri);
  });
  const withDocs = mapSrcdocs(doc, (html) =>
    html.startsWith(SRCDOC_REF_PREFIX)
      ? (docs.get(html.slice(SRCDOC_REF_PREFIX.length)) ?? html)
      : html
  );
  const htmlSources = sourceEntries.length
    ? Object.fromEntries(
        sourceEntries.map(([key, source]) => {
          const text = source?.text;
          const value =
            typeof text === "string" && text.startsWith(SRCDOC_REF_PREFIX)
              ? (docs.get(text.slice(SRCDOC_REF_PREFIX.length)) ?? text)
              : text;
          return [key, { ...source, text: value ?? "" }];
        })
      )
    : undefined;
  return {
    ...withDocs,
    assets: restored,
    ...(htmlSources ? { htmlSources } : {})
  } as unknown as DesignDocument;
}

export function hasMissingAssets(doc: DesignDocument): boolean {
  if ((doc.assets ?? []).some((a) => !a.uri)) return true;
  if (Object.values(doc.htmlSources ?? {}).some((s) => s?.text?.startsWith(SRCDOC_REF_PREFIX))) return true;
  return htmlEmbeds(doc).some((el) => el.srcdoc?.startsWith(SRCDOC_REF_PREFIX));
}
