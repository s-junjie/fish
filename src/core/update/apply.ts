import {
  getFileHandle,
  getFileName,
  openedFileName,
  serializeSelf,
  setFileHandle,
  setOpenedFileHash,
  setPristineHtml,
  writeFileSafely
} from "../data-bridge";
import { queryWritebackPermission, saveDocAsNewFile } from "../persistence/writeback";
import { timeoutSignal } from "../net/external-fetch";
import type { DesignDocument } from "../dsl/types";
import { rememberJustUpdated } from "./config";
import { UpdateError, verifyDigest, type ReleasePayload } from "./manifest";
import type { FetchLike } from "./check";

const RUNTIME_BLOCK_ID = "fish-rt";

export type ApplyOutcome =
  | { ok: true; method: "in-place" | "saved-as" | "downloaded"; version: string; payloadHash?: string }
  | { ok: false; reason: string; message: string };

export function assertUsableShell(doc: Document, version: string): void {
  if (!doc.head) {
    throw new UpdateError(`the downloaded shell (v${version}) is not a document — refusing it`);
  }
  if (!doc.getElementById(RUNTIME_BLOCK_ID)) {
    throw new UpdateError(
      `the downloaded shell (v${version}) carries no editor runtime — refusing it`
    );
  }
}

export type ShellFetchLike = (
  input: string,
  init?: { cache?: string; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export async function downloadShell(
  release: ReleasePayload,
  fetchImpl?: ShellFetchLike
): Promise<string> {
  const doFetch = fetchImpl ?? (globalThis.fetch as unknown as ShellFetchLike | undefined);
  if (typeof doFetch !== "function") {
    throw new UpdateError("this browser cannot make network requests");
  }
  let bytes: ArrayBuffer;
  try {
    const response = await doFetch(release.url, {
      cache: "no-store",
      signal: timeoutSignal()
    });
    if (!response.ok) throw new UpdateError(`downloading the update failed (${response.status})`);
    bytes = await response.arrayBuffer();
  } catch (e) {
    if (e instanceof UpdateError) throw e;
    throw new UpdateError("the update could not be downloaded from this file");
  }
  await verifyDigest(bytes, release.sha256);
  const parsed = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "text/html");
  assertUsableShell(parsed, release.version);
  return `<!DOCTYPE html>\n${parsed.documentElement.outerHTML}`;
}

export function buildUpdatedFile(doc: DesignDocument, shellHtml: string): string {
  return serializeSelf(doc, shellHtml);
}

export async function applyUpdate(
  doc: DesignDocument,
  release: ReleasePayload,
  opts: { fetchImpl?: ShellFetchLike } = {}
): Promise<ApplyOutcome> {
  let shell: string;
  try {
    shell = await downloadShell(release, opts.fetchImpl);
  } catch (e) {
    return { ok: false, reason: "download", message: describe(e) };
  }
  const handle = getFileHandle();
  if (handle && typeof handle.createWritable === "function") {
    const permission = await queryWritebackPermission();
    if (permission === "granted") {
      try {
        const outcome = await writeFileSafely(doc, handle, shell, { requireBackup: true });
        if (!outcome.ok) {
          const reason = outcome.reason ?? "write-failed";
          return { ok: false, reason, message: reason };
        }
        rememberJustUpdated(release.version);
        return {
          ok: true,
          method: "in-place",
          version: release.version,
          payloadHash: outcome.payloadHash
        };
      } catch (e) {
        return { ok: false, reason: "write", message: describe(e) };
      }
    }
  }
  const name = getFileName() ?? openedFileName();
  try {
    const saved = await saveDocAsNewFile(doc, name ?? `${doc.name}.fish.html`, shell);
    if (!saved.ok) {
      return { ok: false, reason: saved.reason ?? "save-failed", message: saved.reason ?? "" };
    }
    if (saved.handle && (!name || saved.name === name)) {
      setFileHandle(saved.handle);
      setOpenedFileHash(saved.payloadHash);
    }
    setPristineHtml(shell);
    return {
      ok: true,
      method: typeof (globalThis as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function"
        ? "saved-as"
        : "downloaded",
      version: release.version,
      payloadHash: saved.payloadHash
    };
  } catch (e) {
    return { ok: false, reason: "save", message: describe(e) };
  }
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}