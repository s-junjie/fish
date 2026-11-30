
export function nextVariantPropertyName(
  taken: readonly string[],
  label: (n: number) => string
): string {
  for (let n = 1; ; n++) {
    const candidate = label(n);
    if (!taken.includes(candidate)) return candidate;
  }
}

export function nextVariantValueName(
  taken: readonly string[],
  labels: { first: string; nth: (n: number) => string }
): string {
  if (!taken.includes(labels.first)) return labels.first;
  for (let n = 2; ; n++) {
    const candidate = labels.nth(n);
    if (!taken.includes(candidate)) return candidate;
  }
}

export function variantName(
  properties: Record<string, string> | undefined,
  fallback: string
): string {
  const parts = Object.entries(properties ?? {});
  return parts.length > 0 ? parts.map(([k, v]) => `${k}=${v}`).join(", ") : fallback;
}

export function parseVariantName(name: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of name.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key && value) out[key] = value;
  }
  return out;
}

export function parseSlashNaming(
  names: readonly string[]
): { setName: string; propertyValues: string[][] } {
  const segments = names.map((n) => n.split("/").map((s) => s.trim()));
  const setName = segments[0]?.[0] ?? "";
  const depth = Math.min(...segments.map((s) => s.length));
  const propertyValues: string[][] = [];
  for (let column = 1; column < depth; column++) {
    const values: string[] = [];
    for (const s of segments) {
      const v = s[column];
      if (v && !values.includes(v)) values.push(v);
    }
    propertyValues.push(values);
  }
  return { setName, propertyValues };
}