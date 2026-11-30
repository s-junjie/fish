import type { DesignDocument } from "../dsl/types";
import { normalizeRuntimeDocument } from "../dsl/normalize/runtime-document";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { documentJson } from "../document-json";
import { documentJsonFileName } from "../document-import";
import { getFileName, pickerStartIn, type PickerStartIn } from "../data-bridge";
import { writeBytesAtomically } from "./atomic-write";


export type JsonExportResult = { ok: true } | { ok: false; reason: string };

const JSON_MIME = { "application/json": [".json"] };

export async function saveDocumentJson(doc: DesignDocument): Promise<JsonExportResult> {
  const text = documentJson(doc);
  const picker = (globalThis as { showSaveFilePicker?: SavePickerFn }).showSaveFilePicker;
  const suggestedName = documentJsonFileName(doc, getFileName());
  const startIn = pickerStartIn();

  if (typeof picker !== "function") {
    downloadBlob(new Blob([text], { type: "application/json;charset=utf-8" }), suggestedName);
    return { ok: true };
  }

  let handle: FileSystemFileHandleLike;
  try {
    handle = await picker({
      suggestedName,
      id: "fish-document-json",
      ...(startIn ? { startIn } : {}),
      types: [{ description: "FISH JSON Document (*.fish.json)", accept: JSON_MIME }]
    });
  } catch (e) {
    if ((e as { name?: string }).name === "AbortError") return { ok: false, reason: "aborted" };
    return { ok: false, reason: e instanceof Error ? e.message : "picker-failed" };
  }

  try {
    await writeBytesAtomically(handle, text);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "write-failed" };
  }
}

export interface PickedJson {
  fileName: string;
  doc: DesignDocument;
  repairs: NormalizationRepair[];
}

export function pickedJsonFromRaw(raw: unknown, fileName: string): PickedJson {
  const { document, repairs } = normalizeRuntimeDocument(raw);
  return { fileName, doc: document as DesignDocument, repairs };
}

export async function pickDocumentJson(): Promise<
  | { ok: true; picked: PickedJson }
  | { ok: false; reason: string }
> {
  const picker = (globalThis as { showOpenFilePicker?: OpenPickerFn }).showOpenFilePicker;
  if (typeof picker !== "function") return { ok: false, reason: "no-open-picker" };
  const startIn = pickerStartIn();

  let handles: FileSystemFileHandleLike[];
  try {
    handles = await picker({
      multiple: false,
      id: "fish-document-json",
      ...(startIn ? { startIn } : {}),
      types: [{ description: "FISH JSON Document (*.fish.json)", accept: JSON_MIME }]
    });
  } catch (e) {
    if ((e as { name?: string }).name === "AbortError") return { ok: false, reason: "aborted" };
    return { ok: false, reason: e instanceof Error ? e.message : "picker-failed" };
  }

  const handle = handles?.[0];
  if (!handle?.getFile) return { ok: false, reason: "no-file" };

  let raw: unknown;
  try {
    raw = JSON.parse(await (await handle.getFile()).text());
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "not-json" };
  }

  const { document, repairs } = normalizeRuntimeDocument(raw);
  return { ok: true, picked: { fileName: handle.name, doc: document as DesignDocument, repairs } };
}

export async function readDocumentJsonFile(file: File): Promise<
  | { ok: true; picked: PickedJson }
  | { ok: false; reason: string }
> {
  let raw: unknown;
  try {
    raw = JSON.parse(await file.text());
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : "not-json" };
  }
  return { ok: true, picked: pickedJsonFromRaw(raw, file.name) };
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface FileSystemFileHandleLike {
  name: string;
  getFile?: () => Promise<{ text: () => Promise<string> }>;
  createWritable?: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
}

type SavePickerFn = (opts: {
  suggestedName: string;
  types?: { description?: string; accept?: Record<string, string[]> }[];
  startIn?: PickerStartIn;
  id?: string;
}) => Promise<FileSystemFileHandleLike>;

type OpenPickerFn = (opts: {
  multiple?: boolean;
  types?: { description?: string; accept?: Record<string, string[]> }[];
  startIn?: PickerStartIn;
  id?: string;
}) => Promise<FileSystemFileHandleLike[]>;