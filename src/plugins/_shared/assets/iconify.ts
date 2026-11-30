
const HOSTS = ["https://api.iconify.design", "https://api.simplesvg.com", "https://api.unisvg.com"];

const CACHE_PREFIX = "fish.iconify.";
const COLLECTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface IconifyIcon {
  body: string;
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  rotate?: number;
}

export interface IconifyAlias {
  parent: string;
}

interface IconifyBatch {
  prefix?: string;
  width?: number;
  height?: number;
  icons?: Record<string, IconifyIcon>;
  aliases?: Record<string, IconifyAlias>;
  not_found?: string[];
}

export interface IconifyCollection {
  prefix: string;
  name: string;
  total: number;
  license?: { title: string; spdx: string; url: string };
  author?: { name: string; url: string };
  homepage?: string;
  height?: number;
  samples?: string[];
}

interface CollectionsResponse {
  collections?: Record<string, IconifyCollection>;
  alias?: Record<string, unknown>;
}

interface CollectionNamesResponse {
  prefix?: string;
  icons?: Record<string, unknown>;
  uncategorized?: string[];
  hidden?: string[];
  categories?: Record<string, string[]>;
  aliases?: Record<string, IconifyAlias>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) {
    const err = new Error(`${res.status} ${res.statusText} for ${url}`) as Error & { status: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

async function request<T>(path: string): Promise<T> {
  let lastError: unknown;
  for (const host of HOSTS) {
    try {
      return await getJson<T>(host + path);
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number }).status;
      if (status === 404) break;
      await sleep(120);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

const BATCH = 150;

export interface IconifyStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let customStorage: IconifyStorage | null = null;

export function setIconifyStorage(storage: IconifyStorage | null): void {
  customStorage = storage;
}

function activeStorage(): IconifyStorage | undefined {
  return customStorage ?? globalThis.localStorage;
}

function readCache<T>(key: string): T | undefined {
  try {
    const raw = activeStorage()?.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(key: string, value: unknown): void {
  try {
    activeStorage()?.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
  }
}

const collectionsCache = new Map<string, IconifyCollection[]>();
const namesCache = new Map<string, string[]>();
const inFlight = new Map<string, Promise<unknown>>();

function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key);
  if (existing) return existing as Promise<T>;
  const p = run().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

export function fetchCollections(prefixes: string[]): Promise<IconifyCollection[]> {
  const key = prefixes.join(",");
  const cached = collectionsCache.get(key);
  if (cached) return Promise.resolve(cached);
  return once(`collections:${key}`, async () => {
    const cacheKey = `collections:${key}`;
    const stored = readCache<{ at: number; list: IconifyCollection[] }>(cacheKey);
    if (stored && Date.now() - stored.at < COLLECTION_TTL_MS && stored.list.length > 0) {
      collectionsCache.set(key, stored.list);
      return stored.list;
    }
    try {
      const res = await request<CollectionsResponse>(
        `/collections?prefixes=${prefixes.map(encodeURIComponent).join(",")}`
      );
      const list = prefixes.map((p) => res.collections?.[p]).filter((c): c is IconifyCollection => !!c);
      if (list.length > 0) {
        collectionsCache.set(key, list);
        writeCache(cacheKey, { at: Date.now(), list });
      }
      return list;
    } catch (err) {
      if (stored?.list?.length) {
        collectionsCache.set(key, stored.list);
        return stored.list;
      }
      throw err;
    }
  });
}

export function fetchIconNames(prefix: string): Promise<string[]> {
  const cached = namesCache.get(prefix);
  if (cached) return Promise.resolve(cached);
  return once(`names:${prefix}`, async () => {
    const cacheKey = `names:${prefix}`;
    const stored = readCache<{ at: number; names: string[] }>(cacheKey);
    if (stored && Date.now() - stored.at < COLLECTION_TTL_MS) {
      namesCache.set(prefix, stored.names);
      return stored.names;
    }
    try {
      const res = await request<CollectionNamesResponse>(`/collection?prefix=${encodeURIComponent(prefix)}`);
      const names = [
        ...(res.uncategorized || []),
        ...(res.hidden || []),
        ...Object.values(res.categories || {}).flat(),
        ...Object.keys(res.aliases || {})
      ];
      const unique = [...new Set(names)].sort();
      namesCache.set(prefix, unique);
      writeCache(cacheKey, { at: Date.now(), names: unique });
      return unique;
    } catch (err) {
      if (stored?.names?.length) {
        namesCache.set(prefix, stored.names);
        return stored.names;
      }
      throw err;
    }
  });
}

export interface IconifyBodies {
  icons: Record<string, IconifyIcon>;
  aliases: Record<string, IconifyAlias>;
  width?: number;
  height?: number;
  notFound: string[];
}

export function fetchIconBodies(prefix: string, names: string[]): Promise<IconifyBodies> {
  if (names.length === 0) return Promise.resolve({ icons: {}, aliases: {}, notFound: [] });
  const sorted = [...names].sort();
  return once(`bodies:${prefix}:${sorted.join(",")}`, async () => {
    const bodyCacheKey = `bodies:${prefix}`;
    const cachedBodies = customStorage ? readCache<{ icons: Record<string, IconifyIcon>; aliases: Record<string, IconifyAlias>; width?: number; height?: number }>(bodyCacheKey) : undefined;
    const icons: Record<string, IconifyIcon> = {};
    const aliases: Record<string, IconifyAlias> = {};
    const notFound: string[] = [];
    let width: number | undefined = cachedBodies?.width;
    let height: number | undefined = cachedBodies?.height;
    const missing: string[] = [];

    for (const name of sorted) {
      if (cachedBodies?.icons?.[name]) {
        icons[name] = cachedBodies.icons[name];
      } else if (cachedBodies?.aliases?.[name]?.parent && cachedBodies.icons?.[cachedBodies.aliases[name].parent]) {
        const parent = cachedBodies.aliases[name].parent;
        aliases[name] = cachedBodies.aliases[name];
        icons[parent] = cachedBodies.icons[parent];
      } else {
        missing.push(name);
      }
    }

    for (let i = 0; i < missing.length; i += BATCH) {
      const batch = missing.slice(i, i + BATCH);
      const res = await request<IconifyBatch>(
        `/${encodeURIComponent(prefix)}.json?icons=${batch.map(encodeURIComponent).join(",")}`
      );
      width = width ?? res.width;
      height = height ?? res.height;
      Object.assign(icons, res.icons || {});
      Object.assign(aliases, res.aliases || {});
      notFound.push(...(res.not_found || []));
    }

    if (customStorage && missing.length > 0) {
      writeCache(bodyCacheKey, {
        width,
        height,
        icons: { ...(cachedBodies?.icons ?? {}), ...icons },
        aliases: { ...(cachedBodies?.aliases ?? {}), ...aliases }
      });
    }

    return { icons, aliases, width, height, notFound };
  });
}

export function resolveAlias(
  name: string,
  batch: Pick<IconifyBodies, "icons" | "aliases">
): IconifyIcon | undefined {
  const direct = batch.icons[name];
  if (direct) return direct;
  const parent = batch.aliases[name]?.parent;
  return parent ? batch.icons[parent] : undefined;
}

export function __resetIconifyCaches(): void {
  collectionsCache.clear();
  namesCache.clear();
  inFlight.clear();
}
