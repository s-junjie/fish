
import { t } from "../../i18n";

export const MAX_CLIPBOARD_CHARS = 64_000_000;

export const MAX_IMPORT_FILE_BYTES = 256 * 1024 * 1024;

export const MAX_IMPORTED_ELEMENTS = 20_000;

export const MAX_ELEMENT_DEPTH = 128;

function megabytes(n: number): number {
  return Math.max(1, Math.round(n / 1_000_000));
}

export function describeImportRefusal(refusal: ImportRefusal): string {
  switch (refusal.kind) {
    case "too-large":
      return t("importLimits.tooLarge", {
        size: megabytes(refusal.actual),
        limit: megabytes(refusal.limit)
      });
    case "too-many-elements":
      return t("importLimits.tooManyElements", { limit: refusal.limit });
    case "too-deep":
      return t("importLimits.tooDeep", { limit: refusal.limit });
  }
}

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

export function refuseElementTree(roots: readonly unknown[]): ImportRefusal | null {
  const seen = new Set<unknown>();
  const stack: Array<{ node: unknown; depth: number }> = roots.map((node) => ({ node, depth: 1 }));
  let count = 0;

  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    count += 1;
    if (count > MAX_IMPORTED_ELEMENTS) {
      return { kind: "too-many-elements", limit: MAX_IMPORTED_ELEMENTS, actual: count };
    }
    if (depth > MAX_ELEMENT_DEPTH) {
      return { kind: "too-deep", limit: MAX_ELEMENT_DEPTH, actual: depth };
    }
    const children = (node as { children?: unknown }).children;
    if (Array.isArray(children)) {
      for (const child of children) stack.push({ node: child, depth: depth + 1 });
    }
  }
  return null;
}
