
import type { CompileDiagnostic } from "./compile";
import type { DesignDocument, DesignElement, TextElement } from "./dsl/types";
import { getActivePage } from "./dsl/document-ops";
import { flattenElements } from "./geometry/tree-ops";
import { DEFAULT_FONT_FAMILY, declaresFallback, splitFontStack } from "./font-stack";
import { canonicalWebFamily } from "./fonts/google-catalog";

const carriedFamilies = (doc: DesignDocument): Set<string> => {
  const carried = new Set<string>();
  for (const font of doc.fonts ?? []) {
    if (!font?.src || !font.family) continue;
    for (const name of splitFontStack(font.family)) carried.add(name.toLowerCase());
  }
  return carried;
};

const textFamilies = (el: TextElement): string[] => {
  const own = el.style?.fontFamily || DEFAULT_FONT_FAMILY;
  const spans = (el.spans ?? [])
    .map((span) => span?.style?.fontFamily)
    .filter((family): family is string => typeof family === "string" && family.trim().length > 0);
  return [own, ...spans];
};

export function fontDiagnostics(
  doc: DesignDocument,
  strict = false,
  resolveLocalFont?: (src: string) => boolean
): CompileDiagnostic[] {
  const out: CompileDiagnostic[] = [];
  for (const font of doc.fonts ?? []) {
    if (!font?.src || !font.family) continue;
    const s = font.src.trim();
    if (s.startsWith("data:")) {
      const b64Match = /^data:[^,]*;base64,([A-Za-z0-9+/=\s]*)$/i.exec(s);
      const b64 = b64Match?.[1]?.replace(/\s+/g, "") ?? "";
      if (!b64Match || b64.length === 0 || b64.length % 4 !== 0) {
        out.push({
          level: "warning",
          message: `Font "${font.family}" has an invalid or empty data URI in fonts[].src`
        });
      }
    } else if (/^https?:\/\//i.test(s)) {
      if (strict) {
        out.push({
          level: "warning",
          message: `Font "${font.family}" uses remote URL "${s}" in fonts[].src — inline as data:font/woff2;base64,… for offline self-contained files`
        });
      }
    } else {
      if (resolveLocalFont && !resolveLocalFont(s)) {
        out.push({
          level: "warning",
          message: `Font "${font.family}" src "${s}" not found relative to document directory`
        });
      } else if (strict) {
        out.push({
          level: "warning",
          message: `Font "${font.family}" uses local path "${s}" in fonts[].src — inline as data:font/woff2;base64,… for self-contained files`
        });
      }
    }
  }

  const carried = carriedFamilies(doc);
  const missing = new Map<string, { family: string; count: number; firstId: string }>();

  const roots: DesignElement[] = doc.pages?.length
    ? doc.pages.flatMap((page) => page.children ?? [])
    : getActivePage(doc).children ?? [];

  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    if (text.visible === false) continue;
    for (const family of textFamilies(text)) {
      if (declaresFallback(family)) continue;
      const unclaimed = splitFontStack(family).filter((name) => !carried.has(name.toLowerCase()));
      if (unclaimed.length === 0) continue;
      const key = unclaimed.join(", ").toLowerCase();
      const seen = missing.get(key);
      if (seen) seen.count++;
      else missing.set(key, { family: unclaimed.join(", "), count: 1, firstId: text.id });
    }
  }

  return [
    ...out,
    ...[...missing.values()].map((entry) => {
      const served = canonicalWebFamily(splitFontStack(entry.family)[0] ?? "") !== null;
      const message = served
        ? `Font "${entry.family}" is used by ${entry.count} text(s) but no fonts[] entry carries it with a "src" — ` +
          `Google Fonts serves this family, so the canvas reads it online when the file opens; the export embeds no bytes.`
        : `Font "${entry.family}" is used by ${entry.count} text(s) but no fonts[] entry carries it with a "src" — ` +
          `the canvas resolves it from this machine, so elsewhere every line re-wraps and the export embeds no @font-face. ` +
          `Fix: add fonts: [{ family: "${entry.family}", src: "data:font/woff2;base64,…" }], or name a fallback ` +
          `("${entry.family}, sans-serif") to say the substitution is intended.`;
      return {
        level: strict ? ("warning" as const) : ("info" as const),
        elementId: entry.firstId,
        message
      };
    })
  ];
}
