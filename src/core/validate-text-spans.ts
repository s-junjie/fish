import type { CompileDiagnostic } from "./compile";
import { getActivePage } from "./dsl/document-ops";
import { TEXT_STYLE_KEYS } from "./dsl/text-style-declarations";
import { normalizeTextDecoration } from "./dsl/text-decoration";
import type { DesignDocument, TextElement, TextStyleDefinition } from "./dsl/types";
import { flattenElements } from "./geometry/tree-ops";

function sameDeclaration(key: string, run: unknown, declared: unknown): boolean {
  if (key === "textDecoration") {
    const a = normalizeTextDecoration(run, { keepEmpty: true });
    const b = normalizeTextDecoration(declared, { keepEmpty: true });
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  }
  return JSON.stringify(run ?? null) === JSON.stringify(declared ?? null);
}

function textStylesById(doc: DesignDocument): Map<string, TextStyleDefinition> {
  const out = new Map<string, TextStyleDefinition>();
  for (const style of doc.styles ?? []) {
    if (style.styleType === "text") out.set(style.id, style);
  }
  return out;
}

export function validateTextSpanShadows(doc: DesignDocument): CompileDiagnostic[] {
  const out: CompileDiagnostic[] = [];
  const styles = textStylesById(doc);
  if (styles.size === 0) return out;
  const pages = doc.pages && doc.pages.length > 0 ? doc.pages : [{ children: getActivePage(doc).children }];

  for (const page of pages) {
    for (const element of flattenElements(page.children ?? [])) {
      if (element.type !== "text") continue;
      const text = element as TextElement;
      const style = text.textStyleId ? styles.get(text.textStyleId) : undefined;
      if (!style) continue;
      const spans = text.spans;
      if (!spans || spans.length === 0) continue;
      const content = text.content ?? "";
      if (!content) continue;
      if (spans.map((span) => span.text ?? "").join("") !== content) continue;

      const declared = style.style as unknown as Record<string, unknown>;
      const pinned: string[] = [];
      let repeats = true;
      for (const key of TEXT_STYLE_KEYS) {
        const runs = spans.map((span) => (span.style ?? {}) as Record<string, unknown>);
        if (!runs.every((run) => run[key] !== undefined)) continue;
        pinned.push(key);
        if (!runs.every((run) => sameDeclaration(key, run[key], declared[key]))) repeats = false;
      }
      if (pinned.length === 0) continue;
      const keys = pinned.join(", ");

      out.push({
        level: "warning",
        message:
          `Text "${text.name || text.id}" wears style "${style.name || style.id}", but ` +
          (spans.length === 1
            ? `its whole content is a single run that ${repeats ? "repeats" : "carries"} ${keys}`
            : `every one of its ${spans.length} runs ${repeats ? "repeats" : "carries"} ${keys}`) +
          ` — ${pinned.length === 1 ? "a property" : "properties"} the style owns. ` +
          `A run outranks the paragraph, so the canvas paints the runs: editing ${keys} on the style will not reach this text, and the two are free to disagree. ` +
          `Remove the spans so the style owns the type, or keep the override deliberately and know it stays pinned.`,
        elementId: text.id
      });
    }
  }

  return out;
}
