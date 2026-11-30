import { pickedJsonFromRaw, type PickedJson } from "../persistence/json-file";
import { readDocumentFromHtml } from "../persistence/container";
import { describeImportRefusal, refuseFile } from "./import-limits";
import { FigmaExportError, isFigmaPluginExport } from "./figma-export";
import { figmaImportErrorMessage, readFigmaImportFile, type FigmaReadProgress } from "./figma-file-read";
import { standaloneFigmaDocument } from "./figma-landing";
import { withImportedDesignSystem } from "./imported-tokens";
import { looksLikeZip } from "./figma-bundle";
import { t } from "../../i18n";


const MEDIA_EXTENSIONS = /\.(png|jpe?g|webp|svg|gif|mp4|webm|ogg|mov|m4v)$/i;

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

export type DroppedDocumentRead = { ok: true; picked: PickedJson } | { ok: false; message: string };

export interface DroppedDocumentOptions {
  onProgress?: FigmaReadProgress;
}

export async function readDroppedDocument(file: File, options?: DroppedDocumentOptions): Promise<DroppedDocumentRead> {
  const oversize = refuseFile(file.size);
  if (oversize) return { ok: false, message: describeImportRefusal(oversize) };

  try {
    const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    if (looksLikeZip(head)) return await readAsFigma(file, undefined, options);

    const text = await file.text();
    if (text.trimStart().startsWith("<")) return readAsHtml(file, text);

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ok: false, message: t("documentJson.dropUnsupported") };
    }
    if (isFigmaPluginExport(raw) || isForeignFigmaShape(raw)) return await readAsFigma(file, raw, options);
    if (!looksLikeFishDocument(raw)) return { ok: false, message: t("documentJson.dropUnsupported") };
    return { ok: true, picked: pickedJsonFromRaw(raw, file.name) };
  } catch (err) {
    return { ok: false, message: figmaImportErrorMessage(err) };
  }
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
  if (!read) return { ok: false, message: t("documentJson.dropUnsupported") };
  return { ok: true, picked: { fileName: file.name, doc: read.document, repairs: read.repairs } };
}

async function readAsFigma(
  file: File,
  envelope: unknown,
  options?: DroppedDocumentOptions
): Promise<DroppedDocumentRead> {
  try {
    const { result } = await readFigmaImportFile(
      file,
      { styles: [], tokens: [] },
      { envelope, onProgress: options?.onProgress }
    );
    const doc = standaloneFigmaDocument(result);
    const picked: PickedJson = {
      fileName: file.name,
      doc: { ...doc, ...withImportedDesignSystem(doc, result.tokens) },
      repairs: []
    };
    return { ok: true, picked };
  } catch (err) {
    if (err instanceof FigmaExportError) return { ok: false, message: err.message };
    throw err;
  }
}
