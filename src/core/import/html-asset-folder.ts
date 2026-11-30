
import type { AssetRef, DesignDocument, DesignElement, ImagePaint } from "../dsl/types";
import { getActivePage, updateActivePageElements } from "../dsl/document-ops";
import { findElementById, mapElements } from "../geometry/tree-ops";
import { cropFromPosition } from "../geometry/image-crop";
import { createId } from "../id";
import type { MissingAsset, MissingPaint } from "./html-types";

export interface FolderFile {
  path: string;
  file: File;
}

export interface ResolvedAsset {
  url: string;
  name: string;
  uri: string;
  width: number;
  height: number;
}

export function normalizeRelative(url: string): string | undefined {
  let value = url.trim();
  if (!value || value.startsWith("//") || value.startsWith("#")) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return undefined;
  value = value.split("#")[0].split("?")[0];
  try {
    value = decodeURIComponent(value);
  } catch {
  }
  const parts: string[] = [];
  for (const segment of value.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.length > 0 ? parts.join("/") : undefined;
}

export function indexFolder(files: readonly FolderFile[]): Map<string, File> {
  const index = new Map<string, File>();
  for (const entry of files) {
    const key = normalizeRelative(entry.path);
    if (key && !index.has(key)) index.set(key, entry.file);
  }
  return index;
}

export function matchAsset(url: string, index: Map<string, File>): File | undefined {
  const key = normalizeRelative(url);
  if (!key) return undefined;

  const exact = index.get(key);
  if (exact) return exact;

  let shallow: { depth: number; file: File } | null = null;
  let tied = false;
  for (const [path, file] of index) {
    if (!path.endsWith(`/${key}`)) continue;
    const depth = path.split("/").length;
    if (!shallow || depth < shallow.depth) {
      shallow = { depth, file };
      tied = false;
    } else if (depth === shallow.depth) {
      tied = true;
    }
  }
  if (shallow && !tied) return shallow.file;

  const base = key.slice(key.lastIndexOf("/") + 1);
  let byName: File | undefined;
  for (const [path, file] of index) {
    if (path.slice(path.lastIndexOf("/") + 1) !== base) continue;
    if (byName) return undefined;
    byName = file;
  }
  return byName;
}

export async function readFolderImage(
  file: File
): Promise<{ uri: string; width: number; height: number } | null> {
  const uri = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (!uri) return null;
  const size = await measure(uri);
  return { uri, width: size.width, height: size.height };
}

async function measure(uri: string): Promise<{ width: number; height: number }> {
  try {
    const bitmap = await createImageBitmap(await (await fetch(uri)).blob());
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => resolve({ width: 0, height: 0 });
      image.src = uri;
    });
  }
}

export function attachMissingAssets(
  doc: DesignDocument,
  missing: readonly MissingAsset[],
  resolved: readonly ResolvedAsset[]
): { doc: DesignDocument; attached: number; remaining: MissingAsset[] } {
  const byUrl = new Map(resolved.map((asset) => [asset.url, asset]));
  const assets: AssetRef[] = [...(doc.assets ?? [])];
  const idByUrl = new Map<string, string>();
  const paintsByElement = new Map<string, ImagePaint[]>();
  const remaining: MissingAsset[] = [];
  const children = getActivePage(doc).children;
  let attached = 0;

  for (const entry of missing) {
    const bytes = byUrl.get(entry.url);
    const target = bytes ? findElementById(children, entry.elementId) : null;
    if (!bytes || !target) {
      remaining.push(entry);
      continue;
    }
    let assetId = idByUrl.get(entry.url);
    if (!assetId) {
      assetId = createId("asset");
      idByUrl.set(entry.url, assetId);
      assets.push({
        id: assetId,
        name: bytes.name,
        uri: bytes.uri,
        width: Math.round(bytes.width) || undefined,
        height: Math.round(bytes.height) || undefined
      } as AssetRef);
    }
    const paint: ImagePaint = { type: "image", assetId, ...solveCrop(entry, bytes, target) };
    const list = paintsByElement.get(entry.elementId);
    if (list) list.push(paint);
    else paintsByElement.set(entry.elementId, [paint]);
    attached += 1;
  }

  if (paintsByElement.size === 0) return { doc, attached: 0, remaining };

  const next = mapElements(children, (el: DesignElement) => {
    const add = paintsByElement.get(el.id);
    if (!add) return el;
    return { ...el, fills: [...(el.fills ?? []), ...add] } as DesignElement;
  });

  return {
    doc: { ...updateActivePageElements(doc, next), assets },
    attached,
    remaining
  };
}

function solveCrop(entry: MissingAsset, bytes: ResolvedAsset, target: DesignElement): MissingPaint {
  const { paint, position } = entry;
  if (!position || paint.fit === "fill" || bytes.width <= 0 || bytes.height <= 0) return paint;
  return {
    fit: "crop",
    crop: cropFromPosition({
      box: { width: target.width, height: target.height },
      natural: { width: bytes.width, height: bytes.height },
      position,
      fit: paint.fit === "contain" ? "contain" : "cover"
    })
  };
}
