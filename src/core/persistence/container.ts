import { DesignDocument, AssetRef } from "../dsl/types";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { parseLenientJson } from "../dsl/lenient-json";
import { syncDocumentBindings } from "../interactions/style-ops";
import { mintFileId } from "../id";
import { toDocumentText, toDocumentTextParts } from "../document-json";
import { insertCoverBlock, stripCoverBlock } from "../cover-block";
import { documentTitleFor, stampDocumentTitle } from "../document-title";
import { computePayloadHash } from "./recovery";
import { FishCommentsDocument } from "../comments/types";
import { getActiveComments, loadInitialComments, parseCommentsBlock } from "../comments/comments-bridge";
import { readFileIdFromShell } from "./file-identity";
import { stampFilePolicy, type FilePolicy } from "./file-policy";
import { getFileName } from "./file-paths";
import { isAssetMarker, sliceEpoch, sliceKey, slicedAssetFor, type SlicedAsset } from "../assets/asset-source";

export const DOC_BLOCK_RE = /<script\s+id=["']design-doc["'][^>]*>([\s\S]*?)<\/script>/i;
export const ASSETS_BLOCK_RE = /<script\s+id=["']fish-assets["'][^>]*>([\s\S]*?)<\/script>/i;
export const BOTH_BLOCKS_RE =
  /(<meta\s+name=["']fish:fileId["'][^>]*>\s*)?<script\s+id=["']design-doc["'][^>]*>[\s\S]*?<\/script>((\s*<script\s+id=["']fish-comments["'][^>]*>[\s\S]*?<\/script>)|(\s*<script\s+id=["']fish-assets["'][^>]*>[\s\S]*?<\/script>))*/i;

let pristineHtml = "";
let pristineComments: FishCommentsDocument | null = null;

const PAYLOAD_BLOCK_IDS = ["design-doc", "fish-assets", "fish-comments"];

export function setPristineHtml(html: string): void {
  pristineHtml = html;
}

export function capturedShell(): string {
  if (!pristineHtml) capturePristine();
  return pristineHtml;
}

function captureComments(): FishCommentsDocument | null {
  if (typeof document.getElementById !== "function") return null;
  const comments = loadInitialComments();
  return comments.threads.length > 0 ? comments : null;
}

function blankPayloadText(): () => void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof doc.getElementById !== "function") return () => {};
  const saved: Array<{ el: Element; text: string }> = [];
  for (const id of PAYLOAD_BLOCK_IDS) {
    const el = doc.getElementById(id);
    if (!el) continue;
    const text = el.textContent ?? "";
    if (!text) continue;
    saved.push({ el, text });
    el.textContent = "";
  }
  return () => {
    for (const { el, text } of saved) el.textContent = text;
  };
}

export function capturePristine(): void {
  if (typeof document === "undefined") return;
  pristineComments = captureComments();
  const restorePayload = blankPayloadText();
  let clone: HTMLElement;
  try {
    clone = document.documentElement.cloneNode(true) as HTMLElement;
  } finally {
    restorePayload();
  }
  const injected = clone.querySelectorAll("[data-fish-transient]");
  for (let i = 0; i < injected.length; i++) injected[i].remove();
  const stamps = clone.querySelectorAll('meta[name="fish:fileId"]');
  for (let i = 0; i < stamps.length; i++) stamps[i].remove();
  if (typeof clone.querySelector === "function") {
    let slotPlaced = false;
    for (const id of PAYLOAD_BLOCK_IDS) {
      const el = clone.querySelector(`#${id}`);
      if (!el) continue;
      if (slotPlaced) {
        el.remove();
        continue;
      }
      el.outerHTML = PAYLOAD_SLOT;
      slotPlaced = true;
    }
  }
  pristineHtml = `<!DOCTYPE html>\n${clone.outerHTML}`;
}

export function mergeAssets(doc: DesignDocument, uris: Record<string, string>): DesignDocument {
  if (!doc.assets || doc.assets.length === 0) return doc;
  return {
    ...doc,
    assets: doc.assets.map((ref) => {
      const uri = uris[ref.id];
      return uri ? { ...ref, uri } : ref;
    })
  };
}

export function parseAssetsText(text: string): Record<string, string> {
  if (!/\S/.test(text)) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function parseAssetsBlock(html: string): Record<string, string> {
  const body = ASSETS_BLOCK_RE.exec(html)?.[1];
  if (!body) return {};
  return parseAssetsText(body);
}

export function readDocument(raw: unknown): DesignDocument {
  return readDocumentWithRepairs(raw).document;
}

export function readDocumentWithRepairs(raw: unknown): { document: DesignDocument; repairs: NormalizationRepair[] } {
  const { document, repairs } = normalizeRuntimeDocument(raw, { preserveUnknown: true });
  return { document: syncDocumentBindings(document), repairs };
}

export function payloadTextFromHtml(html: string): string | undefined {
  const match = DOC_BLOCK_RE.exec(html);
  if (!match) return undefined;
  return match[1];
}

export function payloadHashFromHtml(html: string): string | undefined {
  const text = payloadTextFromHtml(html);
  if (text === undefined) return undefined;
  return computePayloadHash(text);
}

let assetBlockSlot: { assets: readonly AssetRef[]; epoch: number; blob: Blob } | null = null;
const assetChunks = new WeakMap<AssetRef, { key: string; file?: SlicedAsset["file"]; blob: Blob }>();

const ASSETS_BLOCK_HEAD = '\n  <script id="fish-assets" type="application/json">\n{\n';
const ASSETS_BLOCK_TAIL = "\n}\n  </script>";

function assetsBlockText(uris: Record<string, string>): string {
  return `\n  <script id="fish-assets" type="application/json">\n${JSON.stringify(uris, null, 2).replace(
    /<\//g,
    "\\u003c/"
  )}\n  </script>`;
}

function assetChunk(ref: AssetRef, uri: string | undefined): Blob {
  const slice = isAssetMarker(ref.uri ?? "") ? slicedAssetFor(ref.uri) : undefined;
  const key = slice ? `slice:${sliceKey(slice)}` : `uri:${uri ?? ""}`;
  const cached = assetChunks.get(ref);
  if (cached && cached.key === key && cached.file === slice?.file) return cached.blob;
  const blob = slice
    ? new Blob([`  ${JSON.stringify(ref.id)}: "`, slice.prefix, slice.file.slice(slice.start, slice.end), '"'])
    : new Blob([`  ${JSON.stringify(ref.id)}: ${JSON.stringify(uri ?? "")}`.replace(/<\//g, "\\u003c/")]);
  assetChunks.set(ref, { key, file: slice?.file, blob });
  return blob;
}

function chunkedAssetsBlock(assets: readonly AssetRef[], uris: Record<string, string>): Blob | null {
  const wanted = new Set(Object.keys(uris).filter((id) => !isAssetMarker(uris[id] ?? "")));
  for (const ref of assets) if (isAssetMarker(ref.uri ?? "")) wanted.add(ref.id);
  const parts: BlobPart[] = [ASSETS_BLOCK_HEAD];
  const written = new Set<string>();
  for (const ref of assets) {
    const uri = uris[ref.id];
    const fromSlice = isAssetMarker(ref.uri ?? "");
    if (!fromSlice && (typeof uri !== "string" || isAssetMarker(uri))) continue;
    if (written.has(ref.id)) continue;
    written.add(ref.id);
    if (written.size > 1) parts.push(",\n");
    parts.push(assetChunk(ref, uri));
  }
  if (written.size !== wanted.size) return null;
  parts.push(ASSETS_BLOCK_TAIL);
  return new Blob(parts, { type: "text/plain;charset=utf-8" });
}

function assertAssetBytes(assets: readonly AssetRef[] | undefined): void {
  for (const ref of assets ?? []) {
    if (isAssetMarker(ref.uri ?? "") && !slicedAssetFor(ref.uri)) {
      throw new Error("FISH: an asset marker reached a writer with no bytes behind it");
    }
  }
}

function assetsBlockBlobFor(
  assets: readonly AssetRef[] | undefined,
  uris: Record<string, string>
): Blob | null {
  assertAssetBytes(assets);
  const sliced = assets?.filter((ref) => isAssetMarker(ref.uri ?? "")).length ?? 0;
  const inline = Object.keys(uris).filter((id) => !isAssetMarker(uris[id] ?? "")).length;
  if (inline === 0 && sliced === 0) return null;
  if (assets && assetBlockSlot?.assets === assets && assetBlockSlot.epoch === sliceEpoch()) {
    return assetBlockSlot.blob;
  }
  const chunked = assets ? chunkedAssetsBlock(assets, uris) : null;
  if (!chunked && sliced > 0) throw new Error("FISH: an asset row could not be composed");
  const blob = chunked ?? new Blob([assetsBlockText(uris)], { type: "text/plain;charset=utf-8" });
  assetBlockSlot = assets ? { assets, epoch: sliceEpoch(), blob } : null;
  return blob;
}

function assetsBlockFor(assets: readonly AssetRef[] | undefined, uris: Record<string, string>): string {
  assertAssetBytes(assets);
  if (assets?.some((ref) => isAssetMarker(ref.uri ?? ""))) {
    throw new Error("FISH: sliced assets can only be written through serializeSelfParts");
  }
  const inline = Object.fromEntries(
    Object.entries(uris).filter(([, uri]) => !isAssetMarker(uri))
  );
  if (Object.keys(inline).length === 0) return "";
  return assetsBlockText(inline);
}

const PAYLOAD_SLOT = "<!--__FISH_PAYLOAD_SLOT__-->";
let shellSkeletonCache: { source: string; lightShell: string } | null = null;

export function stripPayloadForShell(html: string): string {
  if (html.includes(PAYLOAD_SLOT)) return html;
  if (shellSkeletonCache && shellSkeletonCache.source === html) {
    return shellSkeletonCache.lightShell;
  }
  let lightShell: string;
  if (BOTH_BLOCKS_RE.test(html)) {
    lightShell = html.replace(BOTH_BLOCKS_RE, () => PAYLOAD_SLOT);
  } else if (/<head[^>]*>/i.test(html)) {
    lightShell = html.replace(/<head[^>]*>/i, (m) => `${m}\n  ${PAYLOAD_SLOT}`);
  } else {
    lightShell = `<!DOCTYPE html>\n<html>\n<head>\n  ${PAYLOAD_SLOT}\n</head>\n<body>\n${html}\n</body>\n</html>`;
  }
  shellSkeletonCache = { source: html, lightShell };
  return lightShell;
}

function prepareShellHalves(
  targetHtml: string,
  opts: { title?: string; policy: FilePolicy | null; previewHtml?: string | null }
): { prefix: string; suffix: string } {
  let lightShell = stripPayloadForShell(targetHtml);
  lightShell = stampFilePolicy(lightShell, opts.policy);
  lightShell = stripCoverBlock(lightShell);
  if (opts.title) lightShell = stampDocumentTitle(lightShell, opts.title);
  if (opts.previewHtml && isSafePreviewHtml(opts.previewHtml)) {
    lightShell = insertCoverBlock(lightShell, opts.previewHtml);
  }
  const slotAt = lightShell.indexOf(PAYLOAD_SLOT);
  if (slotAt === -1) return { prefix: lightShell, suffix: "" };
  return {
    prefix: lightShell.slice(0, slotAt),
    suffix: lightShell.slice(slotAt + PAYLOAD_SLOT.length)
  };
}

export type PreviewGenerator = (doc: DesignDocument) => string | null;
let activePreviewGenerator: PreviewGenerator | null = null;

export function registerPreviewGenerator(fn: PreviewGenerator | null): void {
  activePreviewGenerator = fn;
}

export type PreviewPrimer = (doc: DesignDocument) => Promise<void>;
let activePreviewPrimer: PreviewPrimer | null = null;

export function registerPreviewPrimer(fn: PreviewPrimer | null): void {
  activePreviewPrimer = fn;
}

export async function awaitPreviewPrime(doc: DesignDocument): Promise<void> {
  if (!activePreviewPrimer) return;
  try {
    await activePreviewPrimer(doc);
  } catch {}
}

export function isSafePreviewHtml(html: string): boolean {
  if (!html.includes('data-fish-preview="1"')) return false;
  if (!html.includes('data-fish-preview-end="1"')) return false;
  const lower = html.toLowerCase();
  if (lower.includes("<script")) return false;
  if (lower.includes("</noscript")) return false;
  const styleOpens = lower.match(/<style/g) || [];
  const styleCloses = lower.match(/<\/style>/g) || [];
  if (styleOpens.length !== styleCloses.length) return false;
  const divOpens = lower.match(/<div\b/g) || [];
  const divCloses = lower.match(/<\/div>/g) || [];
  if (divOpens.length !== divCloses.length) return false;
  return true;
}

export interface SerializedSelf {
  blob: Blob;
  fileId: string;
  docJsonParts: string[];
  lightShell: string;
}

export function serializeSelfParts(
  doc: DesignDocument,
  templateHtml?: string,
  opts?: { freshFileId?: boolean; title?: string; comments?: FishCommentsDocument; policy?: FilePolicy | null }
): SerializedSelf {
  const { jsonParts, assetUris: uris } = toDocumentTextParts(doc, { pretty: true, assets: "external" });
  const assetsBlob = assetsBlockBlobFor(doc.assets, uris);

  const targetHtml = templateHtml ?? capturedShell();

  const commentsDoc =
    opts?.comments ?? getActiveComments() ?? pristineComments ?? parseCommentsBlock(targetHtml);
  const commentsScriptBlock =
    commentsDoc.threads.length === 0
      ? ""
      : `\n  <script id="fish-comments" type="application/json">\n${JSON.stringify(commentsDoc, null, 2).replace(
          /<\//g,
          "\\u003c/"
        )}\n  </script>`;

  const fileId = opts?.freshFileId ? mintFileId() : (readFileIdFromShell() ?? mintFileId());
  const metaTag = `<meta name="fish:fileId" content="${fileId}">`;
  const title = opts?.title ?? documentTitleFor(getFileName(), doc.name);

  let previewHtml: string | null = null;
  if (activePreviewGenerator) {
    try {
      previewHtml = activePreviewGenerator(doc);
    } catch (err) {
      console.warn("FISH: Failed to generate thumbnail preview:", err);
    }
  }

  const { prefix, suffix } = prepareShellHalves(targetHtml, {
    title,
    policy: opts?.policy ?? null,
    previewHtml
  });

  const blobParts: BlobPart[] = [
    prefix,
    metaTag,
    '\n  <script id="design-doc" type="application/json">\n',
    ...jsonParts,
    "\n  </script>",
    commentsScriptBlock,
    ...(assetsBlob ? [assetsBlob] : []),
    suffix
  ];
  const blob = new Blob(blobParts, { type: "text/html;charset=utf-8" });
  return {
    blob,
    fileId,
    docJsonParts: jsonParts,
    lightShell: stripPayloadForShell(targetHtml)
  };
}

export function serializeSelf(
  doc: DesignDocument,
  templateHtml?: string,
  opts?: { freshFileId?: boolean; title?: string; comments?: FishCommentsDocument; policy?: FilePolicy | null }
): string {
  const { json, assetUris: uris } = toDocumentText(doc, { pretty: true, assets: "external" });
  const jsonString = json.replace(/<\//g, "\\u003c/");
  const jsonScriptBlock = `<script id="design-doc" type="application/json">\n${jsonString}\n  </script>`;
  const assetsScriptBlock = assetsBlockFor(doc.assets, uris);

  const targetHtml = templateHtml ?? capturedShell();

  const commentsDoc =
    opts?.comments ?? getActiveComments() ?? pristineComments ?? parseCommentsBlock(targetHtml);
  const commentsScriptBlock =
    commentsDoc.threads.length === 0
      ? ""
      : `\n  <script id="fish-comments" type="application/json">\n${JSON.stringify(commentsDoc, null, 2).replace(
          /<\//g,
          "\\u003c/"
        )}\n  </script>`;

  const fileId = opts?.freshFileId ? mintFileId() : (readFileIdFromShell() ?? mintFileId());
  const metaTag = `<meta name="fish:fileId" content="${fileId}">`;

  const injectedBlocks = `${metaTag}\n  ${jsonScriptBlock}${commentsScriptBlock}${assetsScriptBlock}`;
  const slotAt = targetHtml.indexOf(PAYLOAD_SLOT);
  let resultHtml = "";
  if (slotAt !== -1) {
    resultHtml =
      targetHtml.slice(0, slotAt) + injectedBlocks + targetHtml.slice(slotAt + PAYLOAD_SLOT.length);
  } else if (BOTH_BLOCKS_RE.test(targetHtml)) {
    resultHtml = targetHtml.replace(BOTH_BLOCKS_RE, () => injectedBlocks);
  } else if (/<head[^>]*>/i.test(targetHtml)) {
    resultHtml = targetHtml.replace(/<head[^>]*>/i, (m) => `${m}\n  ${injectedBlocks}`);
  } else {
    resultHtml = `<!DOCTYPE html>\n<html>\n<head>\n  ${injectedBlocks}\n</head>\n<body>\n${targetHtml}\n</body>\n</html>`;
  }

  const title = opts?.title ?? documentTitleFor(getFileName(), doc.name);

  resultHtml = stampFilePolicy(resultHtml, opts?.policy);
  resultHtml = stripCoverBlock(resultHtml);
  if (title) resultHtml = stampDocumentTitle(resultHtml, title);

  if (activePreviewGenerator) {
    try {
      const previewHtml = activePreviewGenerator(doc);
      if (previewHtml && isSafePreviewHtml(previewHtml)) {
        resultHtml = insertCoverBlock(resultHtml, previewHtml);
      }
    } catch (err) {
      console.warn("FISH: Failed to generate thumbnail preview:", err);
    }
  }

  return resultHtml;
}

export function documentFromHtml(html: string): DesignDocument | undefined {
  return readDocumentFromHtml(html)?.document;
}

export function documentFromPayload(payload: string): DesignDocument | undefined {
  const body = payload.trim();
  if (!body) return undefined;
  try {
    return readDocumentWithRepairs(parseLenientJson<DesignDocument>(body)).document;
  } catch {
    return undefined;
  }
}

export interface ReadHtmlDocument {
  document: DesignDocument;
  repairs: NormalizationRepair[];
}

export function readDocumentFromHtml(html: string): ReadHtmlDocument | undefined {
  const match = DOC_BLOCK_RE.exec(html);
  const body = match?.[1]?.trim();
  if (!body) return undefined;
  try {
    const read = readDocumentWithRepairs(parseLenientJson<DesignDocument>(body));
    return { document: mergeAssets(read.document, parseAssetsBlock(html)), repairs: read.repairs };
  } catch {
    return undefined;
  }
}
