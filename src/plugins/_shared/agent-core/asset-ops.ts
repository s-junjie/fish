import type { AssetRef, DesignDocument } from "../../../core/dsl/types";
import { computeVideoTargetSize, extractVideoNameFromUrl, parseVideoUrl } from "../../../core/interactions/video-url";
import { createId, getShellIconBody, parsePathData, serializePathData } from "../../_host";
import { parseHtml, type HtmlElementNode } from "./html-author/parser";
import { fetchIconBodies, resolveAlias } from "../assets/iconify";
import { parseIconBodyWith } from "../assets/svg-body-core";
import { parsePhotoSpec, searchPhotoBySpec, type PhotoSearchSpec } from "./photo-search";

const ASSET_TIMEOUT_MS = 4500;
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const ATTR_START_RE = /<([a-zA-Z0-9-]+)\b([^>]*\bdata-fish-(icon|photo)\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*)>/gi;
const CACHE_LIMIT = 240;

interface IconGeom {
  d: string;
  mode: "fill" | "stroke";
  strokeWidth: number;
}

interface PhotoMeta {
  uri: string;
  width?: number;
  height?: number;
  credit?: { name: string; url: string };
}

export interface ResolvedPhotoData {
  uri: string;
  width?: number;
  height?: number;
  embedded?: boolean;
}

export interface AssetOpsAdapter {
  resolvePhotoUrl?: (url: string, opts: { embed: boolean }) => Promise<ResolvedPhotoData | null>;
  probeVideoUrl?: (url: string) => Promise<{ width: number; height: number; duration?: number } | null>;
  embed?: boolean;
  pixabayApiKey?: string;
}

export interface DeclarativeAssetResolution {
  doc: DesignDocument;
  ops: unknown[];
  resolvedIcons: number;
  resolvedPhotos: number;
  resolvedVideos: number;
  embeddedPhotos: number;
  remotePhotos: number;
  unresolved: string[];
}

const iconGeomCache = new Map<string, IconGeom>();
const photoMetaCache = new Map<string, PhotoMeta>();

function cachePut<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, value);
}

export function withAssetTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function collectDeclaredTags(html: string): { icons: string[]; photos: string[] } {
  const icons = new Set<string>();
  const photos = new Set<string>();
  const walk = (nodes: ReturnType<typeof parseHtml>["roots"]) => {
    for (const node of nodes) {
      if (node.kind !== "element") continue;
      const el = node as HtmlElementNode;
      if (el.attrs["data-fish-icon"]?.trim()) icons.add(el.attrs["data-fish-icon"].trim());
      if (el.attrs["data-fish-photo"]?.trim()) photos.add(el.attrs["data-fish-photo"].trim());
      walk(el.children);
    }
  };
  walk(parseHtml(html).roots);
  return { icons: [...icons], photos: [...photos] };
}

function parseIconSpec(spec: string): { prefix: string; name: string } {
  const idx = spec.indexOf(":");
  if (idx > 0) return { prefix: spec.slice(0, idx).toLowerCase(), name: spec.slice(idx + 1).replace(/\s+/g, "-").toLowerCase() };
  return { prefix: "lucide", name: spec.replace(/\s+/g, "-").toLowerCase() };
}

function iconCacheKey(spec: string): string {
  const parsed = parseIconSpec(spec);
  return `${parsed.prefix}:${parsed.name}`;
}

function findMatchingCloseEnd(html: string, tag: string, fromIdx: number): number {
  const tokenRe = new RegExp(`<(\\/)?${tag}\\b[^>]*>`, "gi");
  tokenRe.lastIndex = fromIdx;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html))) {
    const closing = Boolean(m[1]);
    const selfClosed = !closing && m[0].endsWith("/>");
    if (closing) depth -= 1;
    else if (!selfClosed) depth += 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return fromIdx;
}

function cleanAttrs(rawAttrs: string): string {
  return rawAttrs
    .replace(/\bdata-fish-(?:icon|photo)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\/\s*$/, "")
    .trim();
}

function strVal(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function numVal(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function isHttpUrl(v: string | undefined): v is string {
  return Boolean(v && /^https?:\/\/\S+$/i.test(v));
}

function extractMediaNameFromUrl(url: string, fallback: string): string {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean).pop() ?? "";
    const clean = decodeURIComponent(seg).replace(/\.[^/.]+$/, "");
    if (clean) return clean;
  } catch {
  }
  return fallback;
}

export function hasDeclarativeAssetOps(opsInput: unknown): boolean {
  const list = Array.isArray(opsInput)
    ? opsInput
    : opsInput && typeof opsInput === "object" && Array.isArray((opsInput as { ops?: unknown }).ops)
      ? (opsInput as { ops: unknown[] }).ops
      : [];
  for (const op of list) {
    if (!op || typeof op !== "object") continue;
    const rec = op as Record<string, unknown>;
    if (rec.op === "insert-icon" || rec.op === "insert-photo" || rec.op === "insert-video") return true;
    if (rec.op === "insert-html" && typeof rec.html === "string" && /data-fish-(?:icon|photo)\s*=/.test(rec.html)) {
      return true;
    }
  }
  return false;
}

export async function resolveDeclarativeAssetOps(
  doc: DesignDocument,
  opsInput: unknown[],
  adapter: AssetOpsAdapter = {}
): Promise<DeclarativeAssetResolution> {
  const allIcons = new Set<string>();
  const allPhotos = new Map<string, PhotoSearchSpec>();
  const allPhotoUrls = new Set<string>();
  const allVideoUrls = new Set<string>();
  let hasAssetWork = false;
  const defaultEmbed = Boolean(adapter.embed);

  for (const op of opsInput) {
    if (!op || typeof op !== "object") continue;
    const rec = op as Record<string, unknown>;
    if (rec.op === "insert-html" && typeof rec.html === "string") {
      const { icons, photos } = collectDeclaredTags(rec.html);
      if (icons.length > 0 || photos.length > 0) hasAssetWork = true;
      icons.forEach((i) => allIcons.add(i));
      photos.forEach((p) => {
        const spec = parsePhotoSpec(p);
        allPhotos.set(spec.key, spec);
      });
    } else if (rec.op === "insert-icon") {
      hasAssetWork = true;
      const spec = strVal(rec.icon) ?? strVal(rec.query);
      if (spec) {
        const set = strVal(rec.set);
        allIcons.add(set && !spec.includes(":") ? `${set}:${spec}` : spec);
      }
    } else if (rec.op === "insert-photo") {
      hasAssetWork = true;
      const assetId = strVal(rec.assetId);
      const rawUrl = strVal(rec.url) ?? strVal(rec.src);
      const query = strVal(rec.query);
      const urlCandidate = rawUrl ? rawUrl.trim().replace(/^asset:/i, "") : "";
      const urlMatchesDocAsset = Boolean(urlCandidate && doc.assets?.some((a) => a.id === urlCandidate));
      if (!assetId && !urlMatchesDocAsset) {
        if (isHttpUrl(rawUrl)) allPhotoUrls.add(rawUrl);
        else if (query) {
          const spec = parsePhotoSpec(query, rec.source);
          allPhotos.set(spec.key, spec);
        }
      }
    } else if (rec.op === "insert-video") {
      hasAssetWork = true;
      const assetId = strVal(rec.assetId);
      const rawUrl = strVal(rec.url) ?? strVal(rec.src);
      if (!assetId && isHttpUrl(rawUrl)) allVideoUrls.add(rawUrl);
    }
  }

  if (!hasAssetWork) {
    return {
      doc,
      ops: opsInput,
      resolvedIcons: 0,
      resolvedPhotos: 0,
      resolvedVideos: 0,
      embeddedPhotos: 0,
      remotePhotos: 0,
      unresolved: []
    };
  }

  const byPrefix = new Map<string, string[]>();
  const specMap = new Map<string, { prefix: string; name: string }>();
  const iconGeomMap = new Map<string, IconGeom>();
  for (const spec of allIcons) {
    const parsed = parseIconSpec(spec);
    specMap.set(spec, parsed);
    const cacheKey = iconCacheKey(spec);
    const cached = iconGeomCache.get(cacheKey);
    if (cached) {
      iconGeomMap.set(spec, cached);
      continue;
    }
    if (parsed.prefix === "lucide" && typeof getShellIconBody === "function") {
      const localBody = getShellIconBody(parsed.name);
      if (localBody) {
        const localGeom = parseIconBodyWith(localBody, {
          parsePathData,
          serializePathData: serializePathData as (net: never) => string
        });
        if (localGeom) {
          const resolved: IconGeom = {
            d: localGeom.d,
            mode: localGeom.mode,
            strokeWidth: localGeom.strokeWidth ?? 2
          };
          cachePut(iconGeomCache, cacheKey, resolved);
          iconGeomMap.set(spec, resolved);
          continue;
        }
      }
    }
    const list = byPrefix.get(parsed.prefix) ?? [];
    list.push(spec);
    byPrefix.set(parsed.prefix, list);
  }

  const photoAssetMap = new Map<string, AssetRef>();
  const photoUrlAssetMap = new Map<string, AssetRef>();
  const videoUrlAssetMap = new Map<string, AssetRef>();
  const unresolved: string[] = [];

  const resolveUri = async (url: string, embed: boolean): Promise<ResolvedPhotoData> => {
    if (adapter.resolvePhotoUrl) {
      const resolved = await adapter.resolvePhotoUrl(url, { embed });
      if (resolved) return resolved;
    }
    return { uri: url, embedded: url.startsWith("data:") };
  };

  const prefixTasks = [...byPrefix.entries()].map(async ([prefix, specs]) => {
    const names = specs.map((spec) => specMap.get(spec)?.name).filter((n): n is string => Boolean(n));
    const batch = await withAssetTimeout(fetchIconBodies(prefix, names), ASSET_TIMEOUT_MS, null);
    for (const spec of specs) {
      const sp = specMap.get(spec);
      if (!sp) continue;
      const icon = batch ? resolveAlias(sp.name, batch) : undefined;
      const geom = icon
        ? parseIconBodyWith(icon.body, {
            parsePathData,
            serializePathData: serializePathData as (net: never) => string
          })
        : null;
      if (!geom) {
        unresolved.push(`icon:${spec}`);
        continue;
      }
      const resolved: IconGeom = {
        d: geom.d,
        mode: geom.mode,
        strokeWidth: geom.strokeWidth ?? 2
      };
      cachePut(iconGeomCache, iconCacheKey(spec), resolved);
      iconGeomMap.set(spec, resolved);
    }
  });

  const photoTasks = [...allPhotos.values()].map(async (spec) => {
    let meta = photoMetaCache.get(spec.key);
    let missingKey = false;
    if (!meta) {
      const searched = await searchPhotoBySpec(
        spec,
        (p) => withAssetTimeout(p, ASSET_TIMEOUT_MS, null),
        adapter.pixabayApiKey
      );
      missingKey = Boolean(searched.missingKey);
      const hit = searched.hit;
      const uri = hit?.src || hit?.preview;
      if (!uri) return { spec, meta: null as PhotoMeta | null, missingKey };
      meta = {
        uri,
        ...(hit.width ? { width: hit.width } : {}),
        ...(hit.height ? { height: hit.height } : {}),
        ...(hit.credit ? { credit: { name: hit.credit.name, url: hit.credit.url || searched.fallbackUrl } } : {})
      };
      cachePut(photoMetaCache, spec.key, meta);
    }
    const finalData = await resolveUri(meta.uri, defaultEmbed);
    return {
      spec,
      missingKey,
      meta: {
        ...meta,
        uri: finalData.uri,
        ...(finalData.width ? { width: finalData.width } : {}),
        ...(finalData.height ? { height: finalData.height } : {})
      }
    };
  });

  const photoUrlTasks = [...allPhotoUrls].map(async (url) => {
    const existing = doc.assets?.find((asset) => asset.uri === url);
    if (existing) return { url, asset: existing };
    const finalData = await resolveUri(url, defaultEmbed);
    return {
      url,
      asset: {
        id: createId("asset"),
        name: extractMediaNameFromUrl(url, "Image"),
        uri: finalData.uri,
        ...(finalData.width ? { width: finalData.width } : {}),
        ...(finalData.height ? { height: finalData.height } : {})
      } satisfies AssetRef
    };
  });

  const videoUrlTasks = [...allVideoUrls].map(async (url) => {
    const parsed = parseVideoUrl(url);
    const targetUri = parsed.isEmbed ? parsed.embedUrl : url;
    const existing = doc.assets?.find((asset) => asset.uri === targetUri);
    if (existing) return { url, asset: existing };
    const size = parsed.isEmbed
      ? { width: 1920, height: 1080 }
      : adapter.probeVideoUrl
        ? await adapter.probeVideoUrl(targetUri)
        : null;
    const w = size?.width ?? 640;
    const h = size?.height ?? 360;
    return {
      url,
      asset: {
        id: createId("asset"),
        name: parsed.defaultTitle || extractVideoNameFromUrl(url),
        uri: targetUri,
        width: w,
        height: h,
        ...(size && "duration" in size && typeof size.duration === "number" ? { duration: size.duration } : {})
      } satisfies AssetRef
    };
  });

  const [, photoResults, photoUrlResults, videoUrlResults] = await Promise.all([
    Promise.all(prefixTasks),
    Promise.all(photoTasks),
    Promise.all(photoUrlTasks),
    Promise.all(videoUrlTasks)
  ]);
  for (const { url, asset } of photoUrlResults) photoUrlAssetMap.set(url, asset);
  for (const { url, asset } of videoUrlResults) videoUrlAssetMap.set(url, asset);
  for (const { spec, meta, missingKey } of photoResults) {
    if (!meta) {
      const label = spec.source === "auto" ? spec.query : `${spec.source}:${spec.query}`;
      unresolved.push(missingKey ? `photo:${label} (missing PIXABAY_API_KEY)` : `photo:${label}`);
      continue;
    }
    const existing = doc.assets?.find((asset) => asset.uri === meta.uri);
    photoAssetMap.set(
      spec.key,
      existing ?? {
        id: createId("asset"),
        name: spec.query,
        uri: meta.uri,
        ...(meta.width !== undefined ? { width: meta.width } : {}),
        ...(meta.height !== undefined ? { height: meta.height } : {}),
        ...(meta.credit ? { credit: meta.credit } : {})
      }
    );
  }

  const candidateAssets = [
    ...photoAssetMap.values(),
    ...photoUrlAssetMap.values(),
    ...videoUrlAssetMap.values()
  ];
  const seenAssetIds = new Set((doc.assets ?? []).map((a) => a.id));
  const freshAssets: AssetRef[] = [];
  for (const asset of candidateAssets) {
    if (seenAssetIds.has(asset.id)) continue;
    seenAssetIds.add(asset.id);
    freshAssets.push(asset);
  }
  const nextAssets = freshAssets.length > 0 ? [...(doc.assets ?? []), ...freshAssets] : doc.assets;
  const nextDoc: DesignDocument = freshAssets.length > 0 ? { ...doc, assets: nextAssets } : doc;

  let resolvedIcons = 0;
  let resolvedPhotos = 0;
  let resolvedVideos = 0;
  let embeddedPhotos = 0;
  let remotePhotos = 0;

  const trackPhotoAsset = (asset: AssetRef | undefined) => {
    if (!asset) return;
    if (asset.uri?.startsWith("data:")) embeddedPhotos += 1;
    else if (asset.uri) remotePhotos += 1;
  };

  const rewriteHtml = (html: string): string => {
    let out = "";
    let cursor = 0;
    ATTR_START_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = ATTR_START_RE.exec(html))) {
      if (m.index < cursor) continue;
      const fullOpen = m[0];
      const tag = m[1].toLowerCase();
      const rawAttrs = m[2];
      const kind = m[3].toLowerCase();
      const value = (m[4] ?? m[5] ?? "").trim();
      const selfClosed = fullOpen.endsWith("/>") || VOID_TAGS.has(tag);
      const openEnd = m.index + fullOpen.length;
      const replaceEnd = selfClosed ? openEnd : findMatchingCloseEnd(html, tag, openEnd);
      const attrs = cleanAttrs(rawAttrs);
      const attrSuffix = attrs ? ` ${attrs}` : "";

      if (kind === "icon") {
        const resolved = iconGeomMap.get(value);
        if (!resolved) continue;
        resolvedIcons += 1;
        const pathAttrs =
          resolved.mode === "fill"
            ? ' fill="currentColor" stroke="none"'
            : ` fill="none" stroke="currentColor" stroke-width="${resolved.strokeWidth}"`;
        out += html.slice(cursor, m.index);
        out += `<svg viewBox="0 0 24 24" data-fish-name="${escapeAttr(value)}"${attrSuffix}><path d="${escapeAttr(resolved.d)}"${pathAttrs} /></svg>`;
        cursor = replaceEnd;
        ATTR_START_RE.lastIndex = cursor;
      } else {
        const photoSpec = parsePhotoSpec(value);
        const asset = photoAssetMap.get(photoSpec.key);
        if (!asset) continue;
        resolvedPhotos += 1;
        trackPhotoAsset(asset);
        out += html.slice(cursor, m.index);
        out += `<img data-fish-asset-id="${escapeAttr(asset.id)}" data-fish-name="${escapeAttr(photoSpec.query)}"${attrSuffix} />`;
        cursor = replaceEnd;
        ATTR_START_RE.lastIndex = cursor;
      }
    }
    return out + html.slice(cursor);
  };

  const nextOps = opsInput.map((op) => {
    if (!op || typeof op !== "object") return op;
    const rec = op as Record<string, unknown>;

    if (rec.op === "insert-html" && typeof rec.html === "string") {
      return { ...rec, html: rewriteHtml(rec.html) };
    }

    const MEDIA_RESERVED_KEYS = new Set([
      "op",
      "parentId",
      "index",
      "position",
      "id",
      "name",
      "width",
      "height",
      "x",
      "y",
      "elementProps",
      "icon",
      "query",
      "set",
      "size",
      "color",
      "strokeWidth",
      "stroke-width",
      "url",
      "src",
      "asset",
      "assetId",
      "photo",
      "fit",
      "source",
      "autoplay",
      "loop",
      "muted",
      "controls",
      "borderRadius",
      "border-radius"
    ]);
    const isPlacementPosition = (pos: unknown): boolean =>
      pos === "side-by-side" || (typeof pos === "object" && pos !== null && !Array.isArray(pos));
    const buildMediaBase = (r: Record<string, unknown>): {
      baseInsert: Record<string, unknown>;
      forwarded: Record<string, unknown>;
    } => {
      const idx = numVal(r.index);
      const baseInsert: Record<string, unknown> = {
        op: "insert",
        ...(strVal(r.parentId) ? { parentId: strVal(r.parentId) } : {}),
        ...(idx !== undefined ? { index: Math.max(0, Math.floor(idx)) } : {}),
        ...(isPlacementPosition(r.position) ? { position: r.position } : {})
      };
      const forwarded: Record<string, unknown> = {};
      if (r.elementProps && typeof r.elementProps === "object" && !Array.isArray(r.elementProps)) {
        Object.assign(forwarded, r.elementProps as Record<string, unknown>);
      }
      if (typeof r.position === "string" && r.position !== "side-by-side" && forwarded.position === undefined) {
        forwarded.position = r.position;
      }
      for (const [k, v] of Object.entries(r)) {
        if (MEDIA_RESERVED_KEYS.has(k) || v === undefined) continue;
        forwarded[k] = v;
      }
      return { baseInsert, forwarded };
    };

    if (rec.op === "insert-icon") {
      const rawSpec = strVal(rec.icon) ?? strVal(rec.query) ?? "";
      const set = strVal(rec.set);
      const spec = set && rawSpec && !rawSpec.includes(":") ? `${set}:${rawSpec}` : rawSpec;
      const size = numVal(rec.size) ?? numVal(rec.width) ?? 20;
      const color = strVal(rec.color) ?? "#ECF3F8";
      const id = strVal(rec.id);
      const name = strVal(rec.name) ?? (spec || "Icon");
      const x = numVal(rec.x);
      const y = numVal(rec.y);
      const geom = spec ? iconGeomMap.get(spec) : undefined;
      const { baseInsert, forwarded } = buildMediaBase(rec);
      if (geom) {
        resolvedIcons += 1;
        const sw = numVal(rec.strokeWidth ?? rec["stroke-width"]) ?? geom.strokeWidth;
        const paintProp =
          forwarded.strokes !== undefined || forwarded.fills !== undefined
            ? {}
            : geom.mode === "fill"
              ? { fills: [color] }
              : { strokes: [{ color, width: sw, cap: "round", join: "round" }] };
        const element: Record<string, unknown> = {
          ...(id ? { id } : {}),
          type: "path",
          name,
          viewBox: "0 0 24 24",
          d: geom.d,
          width: size,
          height: size,
          ...(x !== undefined ? { x } : {}),
          ...(y !== undefined ? { y } : {}),
          ...paintProp,
          ...forwarded
        };
        return { ...baseInsert, element };
      }
      return {
        ...baseInsert,
        element: {
          ...(id ? { id } : {}),
          type: "frame",
          name,
          width: size,
          height: size,
          ...(x !== undefined ? { x } : {}),
          ...(y !== undefined ? { y } : {}),
          ...forwarded,
          children: []
        }
      };
    }

    if (rec.op === "insert-photo") {
      const rawAssetId = strVal(rec.assetId);
      const existingAssetId = rawAssetId ? rawAssetId.replace(/^asset:/i, "") : undefined;
      const rawUrl = strVal(rec.url) ?? strVal(rec.src);
      const isHttpPhotoUrl: boolean = isHttpUrl(rawUrl);
      const urlCandidate = !existingAssetId && rawUrl && !isHttpPhotoUrl ? rawUrl.trim().replace(/^asset:/i, "") : "";
      const urlDocAsset = urlCandidate ? doc.assets?.find((a) => a.id === urlCandidate) : undefined;
      const query = strVal(rec.query) ?? "";
      const photoSpec = query ? parsePhotoSpec(query, rec.source) : null;
      const urlAsset = !existingAssetId && !urlDocAsset && rawUrl && isHttpPhotoUrl ? photoUrlAssetMap.get(rawUrl) : undefined;
      const queryAsset = !existingAssetId && !urlDocAsset && !rawUrl && photoSpec ? photoAssetMap.get(photoSpec.key) : undefined;
      const existingAsset = existingAssetId ? doc.assets?.find((a) => a.id === existingAssetId) : urlDocAsset;
      const asset = urlAsset ?? queryAsset ?? existingAsset;
      const assetId = existingAssetId ?? urlDocAsset?.id ?? asset?.id;
      if (!assetId && rawUrl && !isHttpPhotoUrl) {
        unresolved.push(`photo:${rawUrl} (for an existing doc.assets entry, use assetId: "<id>")`);
      }
      const naturalW = asset?.width;
      const naturalH = asset?.height;
      const autoScale = naturalW && naturalH ? Math.min(1, 400 / Math.max(naturalW, naturalH)) : 1;
      const width = numVal(rec.width) ?? (naturalW ? Math.max(1, Math.round(naturalW * autoScale)) : 320);
      const height = numVal(rec.height) ?? (naturalH ? Math.max(1, Math.round(naturalH * autoScale)) : 200);
      const id = strVal(rec.id);
      const name = strVal(rec.name) ?? (asset?.name || query || "Photo");
      const x = numVal(rec.x);
      const y = numVal(rec.y);
      const fit = rec.fit === "contain" || rec.fit === "fill" ? rec.fit : "cover";
      const radius = rec.borderRadius ?? rec["border-radius"];
      if (asset || assetId) {
        resolvedPhotos += 1;
        if (urlAsset || queryAsset) trackPhotoAsset(urlAsset ?? queryAsset);
      }
      const { baseInsert, forwarded } = buildMediaBase(rec);
      const element: Record<string, unknown> = {
        ...(id ? { id } : {}),
        type: "rect",
        name,
        width,
        height,
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(radius !== undefined ? { "border-radius": radius } : {}),
        fills: assetId ? [{ type: "image", assetId, fit }] : [{ type: "solid", color: "#26282E" }],
        ...forwarded
      };
      return {
        ...baseInsert,
        element
      };
    }

    if (rec.op === "insert-video") {
      const existingAssetId = strVal(rec.assetId);
      const rawUrl = strVal(rec.url) ?? strVal(rec.src);
      const urlAsset = !existingAssetId && isHttpUrl(rawUrl) ? videoUrlAssetMap.get(rawUrl) : undefined;
      const existingAsset = existingAssetId ? doc.assets?.find((a) => a.id === existingAssetId) : undefined;
      const asset = urlAsset ?? existingAsset;
      const assetId = existingAssetId ?? urlAsset?.id ?? "";
      if (!assetId && rawUrl) unresolved.push(`video:${rawUrl}`);
      const targetSize = computeVideoTargetSize(asset?.width ?? 640, asset?.height ?? 360);
      const width = numVal(rec.width) ?? targetSize.width;
      const height = numVal(rec.height) ?? targetSize.height;
      const id = strVal(rec.id);
      const name = strVal(rec.name) ?? (asset?.name || "Video");
      const x = numVal(rec.x);
      const y = numVal(rec.y);
      const radius = rec.borderRadius ?? rec["border-radius"];
      if (assetId) resolvedVideos += 1;
      const { baseInsert, forwarded } = buildMediaBase(rec);
      const element: Record<string, unknown> = {
        ...(id ? { id } : {}),
        type: "video",
        name,
        width,
        height,
        assetId,
        autoplay: typeof rec.autoplay === "boolean" ? rec.autoplay : false,
        loop: typeof rec.loop === "boolean" ? rec.loop : true,
        muted: typeof rec.muted === "boolean" ? rec.muted : true,
        controls: typeof rec.controls === "boolean" ? rec.controls : true,
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(radius !== undefined ? { "border-radius": radius } : {}),
        ...forwarded
      };
      return {
        ...baseInsert,
        element
      };
    }

    return op;
  });

  return {
    doc: nextDoc,
    ops: nextOps,
    resolvedIcons,
    resolvedPhotos,
    resolvedVideos,
    embeddedPhotos,
    remotePhotos,
    unresolved
  };
}
