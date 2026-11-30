
import type { AssetRef } from "../dsl/types";
import { createId } from "../id";
import { loadImageAsset } from "../interactions/image-loader";

const MAX_INLINE_IMAGES = 200;

export interface FigmaAssetStore {
  idFor(ref: string | undefined): string | undefined;
  reason(ref: string): string;
  assets: AssetRef[];
  skipped: Array<{ ref: string; reason: string }>;
  failed: Array<{ ref: string; reason: string }>;
  uris: Record<string, string>;
}

export function collectFigmaImageRefs(node: unknown, into: string[] = []): string[] {
  if (!node || typeof node !== "object") return into;
  const record = node as {
    document?: unknown;
    fills?: Array<{ type?: string; imageRef?: string; videoRef?: string }>;
    children?: unknown[];
  };
  for (const fill of record.fills ?? []) {
    if (fill?.type === "IMAGE" && typeof fill.imageRef === "string" && fill.imageRef) into.push(fill.imageRef);
    if (fill?.type === "VIDEO" && typeof fill.videoRef === "string" && fill.videoRef) into.push(fill.videoRef);
  }
  if (record.document) collectFigmaImageRefs(record.document, into);
  for (const child of record.children ?? []) collectFigmaImageRefs(child, into);
  return into;
}

export function figmaAssetStoreFromUris(
  refs: readonly string[],
  uris: Readonly<Record<string, string>>
): FigmaAssetStore {
  const builder = assetBuilder();
  for (const ref of builder.capToInlineLimit([...new Set(refs)])) {
    const uri = uris[ref];
    if (uri) builder.add(ref, uri);
    else builder.fail(ref, "the offline bundle carries no bytes for this image");
  }
  return builder.store();
}

export function blobsFromImageFills(imageFills: Readonly<Record<string, string>>): Map<string, Blob> {
  const out = new Map<string, Blob>();
  for (const [ref, uri] of Object.entries(imageFills)) {
    const blob = blobFromDataUri(uri);
    if (blob) out.set(ref, blob);
  }
  return out;
}

function blobFromDataUri(uri: string): Blob | null {
  const match = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(uri);
  if (!match) return null;
  const [, mime, isBase64, body] = match;
  if (!isBase64) return new Blob([decodeURIComponent(body)], { type: mime });
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function figmaAssetStoreFromBlobs(
  refs: readonly string[],
  images: ReadonlyMap<string, Blob>,
  onProgress?: (done: number, total: number) => void
): Promise<FigmaAssetStore> {
  const builder = assetBuilder();
  const inlinable = builder.capToInlineLimit([...new Set(refs)]);

  interface Settled {
    ref: string;
    asset: AssetRef | null;
    reason: string | null;
  }
  const settled: Settled[] = [];
  const queue = [...inlinable];
  const workers = Array.from({ length: Math.min(IMAGE_POOL, queue.length) }, async () => {
    for (;;) {
      const ref = queue.shift();
      if (!ref) return;
      const blob = images.get(ref);
      if (!blob) {
        settled.push({ ref, asset: null, reason: "the export carries no bytes for this image" });
      } else {
        try {
          settled.push({ ref, asset: await loadImageAsset(blob, assetNameFor(ref)), reason: null });
        } catch {
          settled.push({ ref, asset: null, reason: "these bytes are not an image this could read" });
        }
      }
      onProgress?.(inlinable.length - queue.length, inlinable.length);
    }
  });
  await Promise.all(workers);

  const byRef = new Map(settled.map((entry) => [entry.ref, entry]));
  for (const ref of inlinable) {
    const entry = byRef.get(ref);
    if (!entry) continue;
    if (entry.asset) builder.put(ref, entry.asset);
    else builder.fail(ref, entry.reason ?? "this image could not be read");
  }
  return builder.store();
}

const IMAGE_POOL = 4;

function assetNameFor(ref: string): string {
  return `figma-image-${ref.slice(0, 8)}`;
}

function assetBuilder() {
  const assets: AssetRef[] = [];
  const idByRef = new Map<string, string>();
  const reasons = new Map<string, string>();
  const skipped: Array<{ ref: string; reason: string }> = [];
  const failed: Array<{ ref: string; reason: string }> = [];
  const uris: Record<string, string> = {};

  return {
    capToInlineLimit(unique: string[]): string[] {
      for (const ref of unique.slice(MAX_INLINE_IMAGES)) {
        skipped.push({ ref, reason: `past the ${MAX_INLINE_IMAGES}-image inline limit` });
        reasons.set(ref, "past the inline limit");
      }
      return unique.slice(0, MAX_INLINE_IMAGES);
    },
    add(ref: string, uri: string): void {
      const id = createId("asset");
      idByRef.set(ref, id);
      assets.push({ id, name: `figma-image-${assets.length + 1}.png`, uri });
      uris[ref] = uri;
    },
    put(ref: string, asset: AssetRef): void {
      idByRef.set(ref, asset.id);
      assets.push(asset);
      uris[ref] = asset.uri;
    },

    fail(ref: string, reason: string): void {
      reasons.set(ref, reason);
      failed.push({ ref, reason });
    },
    store(): FigmaAssetStore {
      return {
        idFor: (ref) => (ref ? idByRef.get(ref) : undefined),
        reason: (ref) => reasons.get(ref) ?? "",
        assets,
        skipped,
        failed,
        uris
      };
    }
  };
}

export function emptyFigmaAssetStore(): FigmaAssetStore {
  return { idFor: () => undefined, reason: () => "", assets: [], skipped: [], failed: [], uris: {} };
}
