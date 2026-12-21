import { pickedJsonFromRaw, type PickedJson } from "../persistence/json-file";
import { readDocumentFromHtml } from "../persistence/container";
import { describeImportRefusal, refuseFile } from "./import-limits";
import { t } from "../../i18n";

const MEDIA_EXTENSIONS = /\.(png|jpe?g|webp|svg|gif|avif|heic|heif|mp4|webm|ogg|mov|m4v)$/i;

const DOCUMENT_MIME = new Set([
  "application/json",
  "text/json",
  "text/html",
  "application/xhtml+xml",
  "application/zip",
  "application/x-zip-compressed",
  "application/octet-stream"
]);

export function isDroppedMedia(file: File): boolean {
  return file.type.startsWith("image/") || file.type.startsWith("video/") || MEDIA_EXTENSIONS.test(file.name || "");
}

export function dragCarriesDocument(dt: DataTransfer | null): boolean {
  const mimes = publishedMimes(dt);
  if (!mimes) return false;
  if (mimes.length === 0) return true;
  return mimes.some((mime) => mime === "" || DOCUMENT_MIME.has(mime) || mime.startsWith("text/"));
}

export function dragCarriesMedia(dt: DataTransfer | null): boolean {
  const mimes = publishedMimes(dt);
  if (!mimes) return false;
  if (mimes.length === 0) return true;
  return mimes.some((mime) => mime.startsWith("image/") || mime.startsWith("video/"));
}

function publishedMimes(dt: DataTransfer | null): string[] | null {
  if (!dt) return null;
  const types = Array.from(dt.types || []).map((type) => type.toLowerCase());
  if (!types.includes("files")) return null;
  return types.filter((type) => type !== "files");
}

export function acceptsDroppedFiles(dt: DataTransfer | null): boolean {
  return dragCarriesDocument(dt) || dragCarriesMedia(dt);
}

export function partitionDroppedFiles(files: readonly File[]): { media: File[]; documents: File[] } {
  const media: File[] = [];
  const documents: File[] = [];
  for (const file of files) (isDroppedMedia(file) ? media : documents).push(file);
  return { media, documents };
}

export type DroppedDocumentRead =
  | { ok: true; picked: PickedJson }
  | { ok: true; handoff: { file: File; source: "figma" | "html" } }
  | { ok: false; message: string };

export async function readDroppedDocument(file: File): Promise<DroppedDocumentRead> {
  const oversize = refuseFile(file.size);
  if (oversize) return { ok: false, message: describeImportRefusal(oversize) };

  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (looksLikeZipBytes(head)) {
    return { ok: true, handoff: { file, source: "figma" } };
  }

  const text = await file.text();
  if (text.trimStart().startsWith("<")) return readAsHtml(file, text);

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, message: t("documentJson.dropUnsupported") };
  }
  if (isFigmaPluginExportShape(raw) || isForeignFigmaShape(raw)) {
    return { ok: true, handoff: { file, source: "figma" } };
  }
  if (!looksLikeFishDocument(raw)) return { ok: false, message: t("documentJson.dropUnsupported") };
  return { ok: true, picked: pickedJsonFromRaw(raw, file.name) };
}

function looksLikeZipBytes(head: Uint8Array): boolean {
  return head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

function isFigmaPluginExportShape(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === "object" && (raw as { format?: unknown }).format === "fish.figma.export";
}

function isForeignFigmaShape(raw: unknown): boolean {
  if (!raw || typeof raw !== "object") return false;
  const value = raw as { document?: unknown; pages?: unknown };
  return Boolean(value.document) && !Array.isArray(value.pages);
}

function looksLikeFishDocument(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === "object" && Array.isArray((raw as { pages?: unknown }).pages);
}

function readAsHtml(file: File, text: string): DroppedDocumentRead {
  const read = readDocumentFromHtml(text);
  if (read) return { ok: true, picked: { fileName: file.name, doc: read.document, repairs: read.repairs } };
  return { ok: true, handoff: { file, source: "html" } };
}
