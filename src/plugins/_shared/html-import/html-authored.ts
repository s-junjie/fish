const AUTHORED_ATTRIBUTE = "data-fish-authored";

const cache = new WeakMap<Element, Record<string, string> | null>();

function parseAuthored(el: Element): Record<string, string> | null {
  const cached = cache.get(el);
  if (cached !== undefined) return cached;
  let parsed: Record<string, string> | null = null;
  try {
    const raw = typeof el.getAttribute === "function" ? el.getAttribute(AUTHORED_ATTRIBUTE) : null;
    if (raw) {
      const value = JSON.parse(raw) as unknown;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        parsed = value as Record<string, string>;
      }
    }
  } catch {
    parsed = null;
  }
  cache.set(el, parsed);
  return parsed;
}

export function authoredFromAttribute(el: Element, property: string): string | undefined {
  const map = parseAuthored(el);
  if (!map || !Object.prototype.hasOwnProperty.call(map, property)) return undefined;
  const value = map[property];
  return typeof value === "string" && value.trim() ? value : undefined;
}
