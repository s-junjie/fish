import type { DesignDocument } from "../dsl/types";
import {
  getFileHandle,
  setFileHandle,
  openedFileName,
  openedFilePath,
  pickerStartIn,
  type PickerStartIn,
  writeFileSafely,
  markDiskSnapshotKnown
} from "../data-bridge";
import { reconcileCommentsBlock } from "../comments/comments-bridge";
import { computePayloadHash } from "./recovery";
import { readHtmlSlices, type HtmlSlices, type ReadableHtml } from "./slice-read";
import { awaitPreviewPrime, serializeSelfParts } from "./container";
import { stableHashPartsAsync } from "./hash";
import { documentTitleFor } from "../document-title";
import { writeBytesAtomically } from "./atomic-write";
import { rebindSlices } from "./save-in-place";
import { DEV_SHELL_MISSING, isDevPage, standaloneShell } from "./standalone-shell";
import type { FilePolicy } from "./file-policy";
import { setFileStamp } from "./file-stamp";
import { IdbBackend, MemoryBackend, hasIndexedDb } from "./backend";
import { createHandleStore, type HandleStore, type FileSystemFileHandleLike } from "./handles";

const backend = hasIndexedDb() ? new IdbBackend() : new MemoryBackend();
const handleStore: HandleStore = createHandleStore(backend);

export function handleStoreKey(
  fileId: string,
  filePath: string | undefined = openedFilePath()
): string {
  return filePath ? `${fileId}::${filePath}` : fileId;
}

export async function persistHandle(docId: string): Promise<void> {
  const h = getFileHandle();
  if (h) await handleStore.save(handleStoreKey(docId), h as FileSystemFileHandleLike);
}

export async function loadHandle(fileId: string): Promise<void> {
  const h = await handleStore.load(handleStoreKey(fileId));
  if (h) setFileHandle(h);
}

export async function forgetHandle(fileId: string): Promise<void> {
  await handleStore.clear(handleStoreKey(fileId));
}

export function writebackTargetName(): string | undefined {
  const handle = getFileHandle();
  return (handle as { name?: string } | null)?.name ?? openedFileName();
}

type OpenFilePickerFn = (opts: {
  multiple?: boolean;
  types?: { description?: string; accept?: Record<string, string[]> }[];
  startIn?: PickerStartIn;
  id?: string;
}) => Promise<FileSystemFileHandleLike[]>;

export async function pickWritebackFile(): Promise<{
  ok: boolean;
  reason?: string;
  name?: string;
  handle?: FileSystemFileHandleLike;
}> {
  const picker = (typeof window !== "undefined" ? (window as any).showOpenFilePicker : undefined) ?? (globalThis as any).showOpenFilePicker;
  if (typeof picker !== "function") return { ok: false, reason: "no-open-picker" };
  const startIn = pickerStartIn();
  let handles: FileSystemFileHandleLike[];
  try {
    handles = await picker({
      multiple: false,
      id: "fish-document",
      ...(startIn ? { startIn } : {})
    });
  } catch (e) {
    if ((e as { name?: string }).name === "AbortError") return { ok: false, reason: "aborted" };
    return { ok: false, reason: e instanceof Error ? e.message : "picker-failed" };
  }
  const handle = handles?.[0];
  if (!handle) return { ok: false, reason: "no-file" };
  return { ok: true, name: handle.name, handle };
}

export async function verifyPickedFile(
  handle: FileSystemFileHandleLike,
  expectedHash: string | undefined,
  expectedName?: string,
  expectedFileId?: string
): Promise<{ ok: boolean; reason?: string }> {
  if (!expectedHash) return { ok: true };
  const getFile = (handle as { getFile?: () => Promise<{ text: () => Promise<string>; lastModified?: number }> }).getFile;
  if (typeof getFile !== "function") return { ok: false, reason: "cannot-read" };
  let read: { text: () => Promise<string>; lastModified?: number };
  let slices: HtmlSlices | undefined;
  try {
    read = await getFile.call(handle);
    slices = await readHtmlSlices(read as unknown as ReadableHtml);
  } catch {
    return { ok: false, reason: "cannot-read" };
  }
  if (!slices) return { ok: false, reason: "not-a-fish-file" };
  const hash = computePayloadHash(slices.payloadText);
  if (hash !== expectedHash && (!expectedFileId || slices.fileId !== expectedFileId)) {
    return { ok: false, reason: "content-mismatch" };
  }
  if (expectedName && handle.name !== expectedName) return { ok: false, reason: "name-mismatch" };
  setFileStamp(read.lastModified);
  reconcileCommentsBlock(slices.fileId, slices.commentsText);
  const ownId = expectedFileId ?? slices.fileId;
  if (ownId) markDiskSnapshotKnown(ownId, read.lastModified);
  return { ok: true };
}

export async function verifyRestoredHandle(
  fileId: string,
  expectedHash: string | undefined,
  expectedName?: string
): Promise<{ ok: boolean; reason?: string }> {
  const handle = getFileHandle();
  if (!handle) return { ok: false, reason: "no-handle" };
  const check = await verifyPickedFile(handle, expectedHash, expectedName, fileId);
  if (check.ok) return { ok: true };
  setFileHandle(null);
  await forgetHandle(fileId).catch(() => undefined);
  return check;
}

export type WritebackPermission = "granted" | "prompt" | "denied" | "unsupported";

export async function queryWritebackPermission(): Promise<WritebackPermission> {
  const h = getFileHandle();
  if (!h || typeof h.queryPermission !== "function") return "unsupported";
  const state = await h.queryPermission({ mode: "readwrite" });
  return state === "granted" || state === "denied" ? state : "prompt";
}

export async function requestWritebackPermission(): Promise<WritebackPermission> {
  const h = getFileHandle();
  if (!h || typeof h.requestPermission !== "function") return "unsupported";
  const state = await h.requestPermission({ mode: "readwrite" });
  return state === "granted" ? "granted" : state === "denied" ? "denied" : "prompt";
}

export interface WritebackResult {
  ok: boolean;
  reason?: string;
  payloadHash?: string;
  handle?: FileSystemFileHandleLike;
  name?: string;
  fileId?: string;
}

export async function writeBackFile(
  doc: DesignDocument,
  opts: { force?: boolean } = {}
): Promise<WritebackResult> {
  const h = getFileHandle();
  if (!h || typeof h.createWritable !== "function") return { ok: false, reason: "no-handle" };
  const perm = await queryWritebackPermission();
  if (perm !== "granted") return { ok: false, reason: `permission:${perm}` };
  try {
    const outcome = await writeFileSafely(doc, h, undefined, {
      requireBackup: true,
      requireUnchanged: opts.force !== true
    });
    if (!outcome.ok) return { ok: false, reason: outcome.reason };
    return { ok: true, payloadHash: outcome.payloadHash };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "write-failed" };
  }
}

function withCopySuffix(currentName: string, suffix: string): string {
  if (/(\.fish)?\.html?$/i.test(currentName)) {
    return currentName.replace(/(\.fish)?\.html?$/i, suffix);
  }
  const base = currentName.trim();
  return base ? `${base}${suffix}` : `untitled${suffix}`;
}

export function saveAsCopyName(currentName: string): string {
  return withCopySuffix(currentName, "-copy.fish.html");
}

export function readOnlyCopyName(currentName: string): string {
  return withCopySuffix(currentName, "-read-only.fish.html");
}

export function presentationCopyName(currentName: string): string {
  return withCopySuffix(currentName, "-presentation.fish.html");
}

export async function saveDocAsNewFile(
  doc: DesignDocument,
  filename: string,
  templateHtml?: string,
  opts?: { freshFileId?: boolean; policy?: FilePolicy | null }
): Promise<WritebackResult> {
  const shell = templateHtml ?? (await standaloneShell());
  if (!shell && isDevPage()) return { ok: false, reason: DEV_SHELL_MISSING };
  const picker = (typeof window !== "undefined" ? (window as any).showSaveFilePicker : undefined) ?? (globalThis as any).showSaveFilePicker;
  if (typeof picker !== "function") {
    if (typeof document !== "undefined") {
      await awaitPreviewPrime(doc);
      const { blob } = serializeSelfParts(doc, shell, {
        ...opts,
        title: documentTitleFor(filename, doc.name)
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename.endsWith(".html") ? filename : `${filename}.fish.html`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true };
    }
    return { ok: false, reason: "no-save-picker" };
  }
  let handle: FileSystemFileHandleLike;
  const startIn = pickerStartIn();
  try {
    handle = await picker({
      suggestedName: filename,
      id: "fish-document",
      ...(startIn ? { startIn } : {}),
      types: [
        {
          description: "FISH Single-File Design Document (*.fish.html)",
          accept: { "text/html": [".html", ".htm"] }
        }
      ]
    });
  } catch (e) {
    if ((e as { name?: string }).name === "AbortError") return { ok: false, reason: "aborted" };
    return { ok: false, reason: e instanceof Error ? e.message : "picker-failed" };
  }
  await awaitPreviewPrime(doc);
  const parts = serializeSelfParts(doc, shell, {
    ...opts,
    title: documentTitleFor(handle.name ?? filename, doc.name)
  });
  try {
    if (typeof handle.createWritable !== "function") {
      return { ok: false, reason: "no-writable" };
    }
    await writeBytesAtomically(handle, parts.blob);
    if (!opts?.policy) await rebindSlices(handle, doc);
    return {
      ok: true,
      handle,
      name: handle.name ?? filename,
      fileId: parts.fileId,
      payloadHash: await stableHashPartsAsync(parts.docJsonParts)
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "write-failed" };
  }
}

type SaveFilePickerFn = (opts: {
  suggestedName: string;
  types?: { description?: string; accept?: Record<string, string[]> }[];
  startIn?: PickerStartIn;
  id?: string;
}) => Promise<FileSystemFileHandleLike>;
