import type { TextDecorationLine } from "./types";
import { canonicalKey } from "./normalize/shared";

export const DECORATION_LINES = ["underline", "line-through"] as const;

const isLine = (value: unknown): value is TextDecorationLine =>
  typeof value === "string" && (DECORATION_LINES as readonly string[]).includes(value);

export function normalizeTextDecoration(
  raw: unknown,
  options?: {
    keepEmpty?: boolean;
  }
): TextDecorationLine[] | undefined {
  const written = typeof raw === "string" || Array.isArray(raw);
  const tokens = typeof raw === "string" ? raw.split(/[\s,]+/) : Array.isArray(raw) ? raw : [];

  const seen = new Set<string>();
  for (const token of tokens) {
    const key = canonicalKey(typeof token === "string" ? token : "");
    if (isLine(key)) seen.add(key);
  }

  const ordered = DECORATION_LINES.filter((line) => seen.has(line));
  if (ordered.length > 0) return [...ordered];
  return options?.keepEmpty && written ? [] : undefined;
}

export function textDecorationCss(lines: TextDecorationLine[] | undefined): string | undefined {
  return lines && lines.length > 0 ? lines.join(" ") : undefined;
}

export function effectiveDecoration(
  spanDecoration: TextDecorationLine[] | undefined,
  elementDecoration: TextDecorationLine[] | undefined
): TextDecorationLine[] | undefined {
  return spanDecoration ?? elementDecoration;
}

export function hasDecoration(
  lines: TextDecorationLine[] | undefined,
  line: TextDecorationLine
): boolean {
  return Boolean(lines?.includes(line));
}

export function toggledDecoration(
  lines: TextDecorationLine[] | undefined,
  line: TextDecorationLine,
  on: boolean
): TextDecorationLine[] {
  const next = new Set(lines ?? []);
  if (on) next.add(line);
  else next.delete(line);
  return DECORATION_LINES.filter((candidate) => next.has(candidate));
}
