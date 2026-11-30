
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function emptyAsUndefined<T>(value: T[] | undefined): T[] | undefined {
  return Array.isArray(value) && value.length === 0 ? undefined : value;
}
