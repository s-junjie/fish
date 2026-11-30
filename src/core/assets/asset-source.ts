export interface SlicedAsset {
  file: { slice: (start?: number, end?: number) => Blob };
  prefix: string;
  start: number;
  end: number;
  inMemory?: boolean;
}

const MAX_SLICES = 512;
const sliced = new Map<string, SlicedAsset>();
const latestByAsset = new Map<string, string>();
let epoch = 0;

export const ASSET_MARKER = "fish-asset:";

export function assetMarker(id: string, digest: string): string {
  return `${ASSET_MARKER}${id}#${digest}`;
}

export function isAssetMarker(uri: string): boolean {
  return uri.startsWith(ASSET_MARKER);
}

export function markerKey(uri: string): string {
  return isAssetMarker(uri) ? uri.slice(ASSET_MARKER.length) : uri;
}

export function markerId(uri: string): string {
  const key = markerKey(uri);
  const at = key.lastIndexOf("#");
  return at < 0 ? key : key.slice(0, at);
}

export function registerSlicedAssets(entries: Map<string, SlicedAsset>): void {
  for (const [key, asset] of entries) {
    sliced.delete(key);
    sliced.set(key, asset);
    latestByAsset.set(markerId(key), key);
  }
  epoch += 1;
  while (sliced.size > MAX_SLICES) {
    const oldest = sliced.keys().next().value;
    if (oldest === undefined) break;
    sliced.delete(oldest);
    const id = markerId(oldest);
    if (latestByAsset.get(id) === oldest) latestByAsset.delete(id);
  }
}

export function slicedAssetFor(uriOrId: string | undefined): SlicedAsset | undefined {
  if (!uriOrId) return undefined;
  const key = isAssetMarker(uriOrId) ? markerKey(uriOrId) : uriOrId;
  const direct = sliced.get(key);
  if (direct) return direct;
  if (key.includes("#")) return sliced.get(markerId(key));
  const latest = latestByAsset.get(key);
  return latest === undefined ? undefined : sliced.get(latest);
}

export async function detachReplacedSlices(keptKeys: ReadonlySet<string>, maxBytes = 16 * 1024 * 1024): Promise<void> {
  let detachedBytes = 0;
  for (const asset of sliced.values()) {
    if (asset.inMemory) detachedBytes += Math.max(0, asset.end - asset.start);
  }
  const drop = (key: string) => {
    sliced.delete(key);
    const id = markerId(key);
    if (latestByAsset.get(id) === key) latestByAsset.delete(id);
  };
  const candidates = [...sliced.entries()].filter(([key, asset]) => !keptKeys.has(key) && !asset.inMemory);
  for (const [key, asset] of candidates) {
    const size = Math.max(0, asset.end - asset.start);
    if (detachedBytes + size > maxBytes) {
      drop(key);
      continue;
    }
    try {
      const buf = await asset.file.slice(asset.start, asset.end).arrayBuffer();
      const blob = new Blob([buf]);
      sliced.set(key, { file: blob, prefix: asset.prefix, start: 0, end: blob.size, inMemory: true });
      detachedBytes += blob.size;
    } catch {
      drop(key);
    }
  }
}

export function clearSlicedAssets(): void {
  sliced.clear();
  latestByAsset.clear();
  epoch += 1;
}

export function sliceEpoch(): number {
  return epoch;
}

export function sliceKey(asset: SlicedAsset): string {
  return `${asset.prefix}${asset.start}:${asset.end}`;
}

export async function sliceDataUri(uriOrId: string): Promise<string | null> {
  const asset = slicedAssetFor(uriOrId);
  if (!asset) return null;
  try {
    return asset.prefix + (await asset.file.slice(asset.start, asset.end).text());
  } catch {
    return null;
  }
}

export async function sliceImageBlob(uriOrId: string): Promise<Blob | null> {
  const uri = await sliceDataUri(uriOrId);
  if (!uri) return null;
  try {
    const response = await fetch(uri);
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}

async function blobUrlToDataUri(url: string): Promise<string | null> {
  if (typeof fetch !== "function" || typeof btoa !== "function") return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

async function resolveMaterializedUri(uri: string, id?: string): Promise<string | null> {
  if (isAssetMarker(uri)) return sliceDataUri(uri);
  if (uri.startsWith("blob:")) {
    if (id) {
      const slicedUri = await sliceDataUri(id);
      if (slicedUri) return slicedUri;
    }
    return blobUrlToDataUri(uri);
  }
  return null;
}

export async function materializeUri(uri: string): Promise<string> {
  return (await resolveMaterializedUri(uri)) ?? uri;
}

export async function materializeRef<T extends { id?: string; uri?: string }>(ref: T): Promise<T> {
  const uri = ref.uri ?? "";
  const real = await resolveMaterializedUri(uri, ref.id);
  return real ? { ...ref, uri: real } : ref;
}

export async function materializeAssetRefs<T extends { id?: string; uri?: string }>(
  assets: readonly T[] | undefined
): Promise<readonly T[] | undefined> {
  if (!assets?.length) return assets;
  const out: T[] = [];
  let changed = false;
  for (const ref of assets) {
    const next = await materializeRef(ref);
    out.push(next);
    changed = changed || next !== ref;
  }
  return changed ? out : assets;
}

export async function materializeDocument<T extends { assets?: readonly { id?: string; uri?: string }[] }>(
  doc: T
): Promise<T> {
  const assets = await materializeAssetRefs(doc.assets);
  return assets === doc.assets ? doc : ({ ...doc, assets } as T);
}
