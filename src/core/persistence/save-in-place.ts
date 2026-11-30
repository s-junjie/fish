import { DesignDocument } from "../dsl/types";
import { writeBytesAtomically } from "./atomic-write";
import { IdbBackend, MemoryBackend, hasIndexedDb } from "./backend";
import { getFileHandle, setFileHandle, clearFileHandle } from "./file-handle";
import { openedFileName, pickerStartIn, getFileName } from "./file-paths";
import { getFileId, adoptFileId } from "./file-identity";
import { FILE_CHANGED_REASON, fileStamp, rememberFileStamp } from "./file-stamp";
import { reconcileCommentsWithFile, reconcileCommentsBlock, clearDeletedCommentIds, getActiveComments } from "../comments/comments-bridge";
import type { FishCommentsDocument } from "../comments/types";
import { readHtmlSlices, type ReadableHtml } from "./slice-read";
import { serializeSelfParts, setPristineHtml, awaitPreviewPrime } from "./container";
import { stableHashPartsAsync } from "./hash";
import { DEV_SHELL_MISSING, isDevPage, standaloneShell } from "./standalone-shell";
import { documentTitleFor } from "../document-title";
import { attachAssetSlices } from "./asset-slices";
import { detachReplacedSlices, isAssetMarker, markerKey } from "../assets/asset-source";

export interface WriteOutcome {
  ok: boolean;
  reason?: string;
  backupFailed?: boolean;
  payloadHash?: string;
}

const backupBackend = hasIndexedDb() ? new IdbBackend() : new MemoryBackend();

let lastBackup: { fileId: string; text: string } | null = null;
let lastWrittenSnapshot: { fileId: string; mtime: number } | null = null;
let lastBackedUp: { fileId: string; mtime: number } | null = null;

export function markDiskSnapshotKnown(fileId: string, mtime: number | undefined): void {
  if (mtime === undefined) return;
  lastWrittenSnapshot = { fileId, mtime };
}

async function backupBeforeWrite(
  handle: unknown,
  skipReadIfMtime?: number
): Promise<
  | { ok: true; comments?: FishCommentsDocument; mtime?: number; skippedRead?: boolean }
  | { ok: false; reason: string }
> {
  try {
    const getFile = (handle as { getFile?: () => Promise<{ text: () => Promise<string>; lastModified?: number }> } | null)?.getFile;
    if (typeof getFile !== "function") return { ok: false, reason: "no-getFile" };
    const file = await getFile.call(handle);
    const fileId = getFileId();
    const isBlob = typeof Blob !== "undefined" && file instanceof Blob;
    const lastModified = (file as { lastModified?: number }).lastModified;
    if (skipReadIfMtime !== undefined && lastModified !== undefined) {
      if (lastModified !== skipReadIfMtime) return { ok: true, mtime: lastModified };
      if (
        isBlob &&
        lastWrittenSnapshot &&
        lastWrittenSnapshot.fileId === fileId &&
        lastWrittenSnapshot.mtime === lastModified
      ) {
        return { ok: true, mtime: lastModified, skippedRead: true };
      }
    }
    const alreadyBacked =
      lastModified !== undefined && lastBackedUp?.fileId === fileId && lastBackedUp.mtime === lastModified;
    const store = async (text?: string) => {
      await backupBackend.put("backups", {
        key: fileId,
        ...(isBlob ? { blob: file } : { text }),
        at: new Date().toISOString()
      });
      lastBackup = text === undefined ? null : { fileId, text };
      if (lastModified !== undefined) lastBackedUp = { fileId, mtime: lastModified };
    };
    if (isBlob) {
      const slices = await readHtmlSlices(file as unknown as ReadableHtml);
      if (!alreadyBacked) await store();
      return {
        ok: true,
        comments: reconcileCommentsBlock(slices?.fileId, slices?.commentsText),
        mtime: lastModified
      };
    }
    const text = await file.text();
    if (!text) return { ok: true, mtime: lastModified };
    const repeated = lastBackup !== null && lastBackup.fileId === fileId && lastBackup.text === text;
    if (!alreadyBacked && !repeated) await store(text);
    return { ok: true, comments: reconcileCommentsWithFile(text), mtime: lastModified };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

export async function readFileBackup(fileId: string): Promise<string | undefined> {
  try {
    const row = (await backupBackend.get("backups", fileId)) as { text?: string; blob?: Blob } | undefined;
    if (row?.text !== undefined) return row.text;
    if (row?.blob) return await row.blob.text();
    return undefined;
  } catch {
    return undefined;
  }
}

let openedFileHash: string | undefined;

export function getOpenedFileHash(): string | undefined {
  return openedFileHash;
}

export function setOpenedFileHash(payloadHash: string | undefined): void {
  openedFileHash = payloadHash;
}

export async function rebindSlices(handle: unknown, doc: DesignDocument): Promise<void> {
  if (!doc.assets?.some((ref) => isAssetMarker(ref.uri ?? ""))) return;
  const getFile = (handle as { getFile?: () => Promise<File> }).getFile;
  if (typeof getFile !== "function") return;
  try {
    await attachAssetSlices(await getFile.call(handle), doc);
  } catch {}
}

export async function writeFileSafely(
  doc: DesignDocument,
  handle: unknown,
  templateHtml?: string,
  opts: { requireBackup?: boolean; requireUnchanged?: boolean } = {}
): Promise<WriteOutcome> {
  const shell = templateHtml ?? (await standaloneShell());
  if (!shell && isDevPage()) return { ok: false, reason: DEV_SHELL_MISSING };
  const expectedMtime = opts.requireUnchanged !== false ? fileStamp() : undefined;
  const backup = await backupBeforeWrite(handle, expectedMtime);
  if (!backup.ok && opts.requireBackup) {
    return { ok: false, reason: `backup-unavailable:${backup.reason}` };
  }
  if (
    opts.requireUnchanged !== false &&
    backup.ok &&
    backup.mtime !== undefined &&
    fileStamp() !== undefined &&
    backup.mtime !== fileStamp()
  ) {
    return { ok: false, reason: FILE_CHANGED_REASON };
  }
  const targetName = (handle as { name?: string } | null)?.name;
  const mergedComments = backup.ok
    ? backup.skippedRead
      ? (getActiveComments() ?? undefined)
      : backup.comments
    : undefined;
  const docToWrite: DesignDocument = { ...doc, updatedAt: new Date().toISOString() };
  await awaitPreviewPrime(docToWrite);
  const { blob, fileId, docJsonParts, lightShell } = serializeSelfParts(docToWrite, shell, {
    title: documentTitleFor(targetName, doc.name),
    ...(mergedComments ? { comments: mergedComments } : {})
  });
  const kept = new Set<string>();
  for (const ref of docToWrite.assets ?? []) {
    if (isAssetMarker(ref.uri ?? "")) kept.add(markerKey(ref.uri));
  }
  await detachReplacedSlices(kept);
  await writeBytesAtomically(handle, blob);
  await rebindSlices(handle, docToWrite);
  await rememberFileStamp(handle);
  if (shell) {
    setPristineHtml(lightShell);
  }
  clearDeletedCommentIds();
  adoptFileId(fileId);
  const activeFileId = getFileId();
  const newMtime = fileStamp();
  if (newMtime !== undefined) {
    lastWrittenSnapshot = { fileId: activeFileId, mtime: newMtime };
    lastBackup = null;
  } else {
    lastWrittenSnapshot = null;
  }
  const payloadHash = await stableHashPartsAsync(docJsonParts);
  const opened = getFileName();
  if (!targetName || !opened || targetName === opened) openedFileHash = payloadHash;
  return {
    ok: true,
    payloadHash,
    ...(backup.ok ? {} : { backupFailed: true })
  };
}

export async function saveInPlace(doc: DesignDocument): Promise<{
  success: boolean;
  method: "fsa" | "download";
  filename: string;
  error?: string;
  payloadHash?: string;
}> {
  const docToWrite: DesignDocument = { ...doc, updatedAt: new Date().toISOString() };

  const filename =
    openedFileName() || `${(doc.name || "untitled").toLowerCase().replace(/\s+/g, "-")}.fish.html`;

  const shell = await standaloneShell();
  if (!shell && isDevPage()) {
    return { success: false, method: "fsa", filename, error: DEV_SHELL_MISSING };
  }

  let currentFileHandle = getFileHandle();
  let requireUnchanged = !!currentFileHandle;

  if (typeof window !== "undefined" && "showSaveFilePicker" in window) {
    try {
      if (currentFileHandle) {
        let perm = "granted";
        if (typeof currentFileHandle.queryPermission === "function") {
          try {
            perm = await currentFileHandle.queryPermission({ mode: "readwrite" });
          } catch {
            perm = "prompt";
          }
        }
        if (perm === "prompt" && typeof currentFileHandle.requestPermission === "function") {
          try {
            perm = await currentFileHandle.requestPermission({ mode: "readwrite" });
          } catch {
            perm = "denied";
          }
        }
        if (perm !== "granted") {
          currentFileHandle = null;
          requireUnchanged = false;
          setFileHandle(null);
        }
      }

      if (!currentFileHandle) {
        const startIn = pickerStartIn();
        currentFileHandle = await (window as any).showSaveFilePicker({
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
        setFileHandle(currentFileHandle);
        requireUnchanged = false;
      }

      const outcome = await writeFileSafely(doc, currentFileHandle, shell, { requireUnchanged });
      if (!outcome.ok) {
        return { success: false, method: "fsa", filename, error: outcome.reason };
      }

      return {
        success: true,
        method: "fsa",
        filename: currentFileHandle.name || filename,
        payloadHash: outcome.payloadHash
      };
    } catch (err: any) {
      if (err.name === "AbortError") {
        return { success: false, method: "fsa", filename };
      }
      clearFileHandle();
      return {
        success: false,
        method: "fsa",
        filename,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  await awaitPreviewPrime(docToWrite);
  const { blob } = serializeSelfParts(docToWrite, shell, {
    title: documentTitleFor(filename, docToWrite.name)
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { success: true, method: "download", filename };
}
