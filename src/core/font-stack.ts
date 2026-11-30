
export const DEFAULT_FONT_FAMILY = "system-ui";

export const SUBSTITUTE_STACK = "system-ui, sans-serif";

const GENERIC_FAMILIES = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
  "-apple-system",
  "blinkmacsystemfont"
]);

export function isGenericFamily(name: string): boolean {
  return GENERIC_FAMILIES.has(name.trim().toLowerCase());
}

export function splitFontStack(stack: string | undefined | null): string[] {
  if (!stack) return [];
  const parts: string[] = [];
  let buffer = "";
  let quote: string | null = null;

  for (let i = 0; i < stack.length; i++) {
    const ch = stack[i];
    if (quote) {
      if (ch === "\\" && i + 1 < stack.length) {
        buffer += stack[i + 1];
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      else buffer += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ",") {
      parts.push(buffer);
      buffer = "";
      continue;
    }
    buffer += ch;
  }
  parts.push(buffer);

  return parts.map((name) => name.trim()).filter((name) => name.length > 0 && !name.startsWith("var("));
}

export function firstNamedFamily(stack: string | undefined | null): string {
  for (const name of splitFontStack(stack)) {
    if (!isGenericFamily(name)) return name;
  }
  return "";
}

export function cssFamilyName(name: string): string {
  const trimmed = name.trim();
  return /^-?[A-Za-z_][\w\- ]*$/.test(trimmed)
    ? trimmed
    : `"${trimmed.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function declaresFallback(stack: string | undefined | null): boolean {
  return splitFontStack(stack).some(isGenericFamily);
}

export function resolveStack(fontFamily: string | undefined | null): string {
  const names = splitFontStack(fontFamily);
  if (names.length === 0) return SUBSTITUTE_STACK;
  if (names.some(isGenericFamily)) return names.map(cssFamilyName).join(", ");
  return `${names.map(cssFamilyName).join(", ")}, ${SUBSTITUTE_STACK}`;
}
