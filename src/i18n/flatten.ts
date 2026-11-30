export interface FlatDictionary {
  keys: string[];
  values: string[];
}

export function flattenDictionary(
  dict: Record<string, unknown>,
  prefix = "",
  out: FlatDictionary = { keys: [], values: [] }
): FlatDictionary {
  for (const key of Object.keys(dict)) {
    const value = dict[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") {
      out.keys.push(path);
      out.values.push(value);
    } else if (value && typeof value === "object") {
      flattenDictionary(value as Record<string, unknown>, path, out);
    }
  }
  return out;
}
