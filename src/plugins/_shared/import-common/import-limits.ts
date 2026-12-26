export const MAX_CLIPBOARD_CHARS = 64_000_000;

export const MAX_IMPORT_FILE_BYTES = 256 * 1024 * 1024;

export type ImportRefusal =
  | { kind: "too-large"; limit: number; actual: number }
  | { kind: "too-many-elements"; limit: number; actual: number }
  | { kind: "too-deep"; limit: number; actual: number };

export function refuseClipboardText(text: string): ImportRefusal | null {
  if (text.length <= MAX_CLIPBOARD_CHARS) return null;
  return { kind: "too-large", limit: MAX_CLIPBOARD_CHARS, actual: text.length };
}

export function refuseFile(sizeBytes: number): ImportRefusal | null {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= MAX_IMPORT_FILE_BYTES) return null;
  return { kind: "too-large", limit: MAX_IMPORT_FILE_BYTES, actual: sizeBytes };
}
