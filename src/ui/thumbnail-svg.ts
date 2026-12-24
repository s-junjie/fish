import type { DesignDocument } from "../core/dsl/types";
import { getActivePage, pageBackgroundOf } from "../core/dsl/document-ops";
import { flattenElements } from "../core/geometry/tree-ops";
import { findThumbnailTargetFrame } from "../core/thumbnail-target";
import { proxyInlineUri, sourceUriFor, withStoredUris } from "../core/assets/render-uri";
import { materializeAssetRefs } from "../core/assets/asset-source";
import { DEFAULT_CANVAS_BACKGROUND } from "../core/dsl/defaults";
import { serializeElementToSvgString } from "../core/export-svg-serialize";

export interface ThumbnailArt {
  svg: string;
  width: number;
  height: number;
  background: string;
}

const THUMBNAIL_PROXY_EDGE = 2048;

export function thumbnailBackground(doc: DesignDocument): string {
  const bg = pageBackgroundOf(getActivePage(doc), doc);
  return bg && typeof bg === "object" && bg.type === "solid" ? bg.color : DEFAULT_CANVAS_BACKGROUND;
}

export function buildThumbnailSvg(doc: DesignDocument): ThumbnailArt | null {
  const targetFrame = findThumbnailTargetFrame(doc);
  if (!targetFrame) return null;
  const out = withStoredUris(() => serializeElementToSvgString(doc, targetFrame));
  if (!out.svg || !out.svg.includes("<svg")) return null;
  return { svg: out.svg, width: out.width, height: out.height, background: thumbnailBackground(doc) };
}

export async function buildThumbnailArt(doc: DesignDocument): Promise<ThumbnailArt | null> {
  const hydrated = await withCoverAssetBytes(doc);
  const targetFrame = findThumbnailTargetFrame(hydrated);
  if (!targetFrame) return null;
  const out = withStoredUris(() => serializeElementToSvgString(hydrated, targetFrame));
  if (!out.svg || !out.svg.includes("<svg")) return null;
  const inlined = await inlineDataUrisInSvg(out.svg);
  return { svg: inlined, width: out.width, height: out.height, background: thumbnailBackground(hydrated) };
}

async function withCoverAssetBytes(doc: DesignDocument): Promise<DesignDocument> {
  const frame = findThumbnailTargetFrame(doc);
  if (!frame) return doc;
  const ids = new Set<string>();
  for (const el of flattenElements([frame])) {
    const assetId = (el as { fill?: { assetId?: string } }).fill?.assetId;
    if (assetId) ids.add(assetId);
    for (const fill of (el as { fills?: { assetId?: string }[] }).fills ?? []) {
      if (fill?.assetId) ids.add(fill.assetId);
    }
    const poster = (el as { posterAssetId?: string }).posterAssetId;
    if (poster) ids.add(poster);
  }
  if (ids.size === 0 || !doc.assets?.length) return doc;
  const wanted = doc.assets.filter((ref) => ids.has(ref.id));
  const real = await materializeAssetRefs(wanted);
  if (!real || real === wanted) return doc;
  const byId = new Map(real.map((ref) => [ref.id, ref]));
  return { ...doc, assets: doc.assets.map((ref) => byId.get(ref.id) ?? ref) };
}

async function inlineDataUrisInSvg(svg: string): Promise<string> {
  const matches = [...svg.matchAll(/href="((?:blob:|data:)[^"]+)"/g)];
  if (matches.length === 0) return svg;
  const resolved = new Map<string, Promise<string | null>>();
  const replacements = new Map<string, string>();
  const jobs: Promise<void>[] = [];
  for (const m of matches) {
    const raw = m[1];
    if (replacements.has(raw)) continue;
    const isHandle = raw.startsWith("blob:");
    const source = isHandle ? sourceUriFor(raw) : raw;
    let pending = resolved.get(source);
    if (!pending) {
      pending = source.startsWith("data:")
        ? proxyInlineUri(source, THUMBNAIL_PROXY_EDGE)
        : Promise.resolve(null);
      resolved.set(source, pending);
    }
    jobs.push(
      pending.then((uri) => {
        replacements.set(raw, uri ?? source);
      })
    );
  }
  await Promise.all(jobs);
  return svg.replace(/href="((?:blob:|data:)[^"]+)"/g, (full, raw: string) => {
    const next = replacements.get(raw);
    return next ? `href="${next}"` : full;
  });
}
