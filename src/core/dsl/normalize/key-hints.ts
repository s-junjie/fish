import { LAYOUT_FIELD_TO_FLAT } from "../layout-flat";
import { REGISTRY_CANONICAL_KEYS } from "../property-runtime";
import { LAYOUT_FIELDS } from "./auto-layout";
import { FLAT_TEXT_KEYS } from "./flat-text-keys";
import { canonicalKey, type ElementType } from "./shared";

const LAYOUT_HINT: Record<string, string> = Object.fromEntries(
  Object.entries(LAYOUT_FIELDS).flatMap(([field, spellings]) => spellings.map((spelling) => [spelling, field]))
);

const FLAT_FIELD_NAME: Record<string, string> = LAYOUT_FIELD_TO_FLAT;

export function flatKeyHint(key: string, type: ElementType): string | undefined {
  const c = canonicalKey(key);
  const layoutField = LAYOUT_HINT[c];
  if (layoutField) return FLAT_FIELD_NAME[layoutField] ?? layoutField;
  if (type === "html" && c === "html") return "srcdoc";
  if (type !== "text") return undefined;
  const textTarget = FLAT_TEXT_KEYS[c];
  return textTarget ? `style.${textTarget}` : undefined;
}

function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export function nearestElementKey(key: string): string | undefined {
  const c = canonicalKey(key);
  if (c.length < 4 || c.includes("_")) return undefined;
  for (const candidate of REGISTRY_CANONICAL_KEYS) {
    if (candidate.length < 4 || candidate.includes("_")) continue;
    if (oneEditApart(c, candidate)) return candidate;
  }
  return undefined;
}

export function authoredKeyHint(key: string, type: ElementType): string | undefined {
  return flatKeyHint(key, type) ?? nearestElementKey(key);
}
