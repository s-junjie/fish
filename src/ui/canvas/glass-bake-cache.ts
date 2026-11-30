
export const BAKE_CACHE_BYTES = 96 * 1024 * 1024;

export interface BakeCache<T> {
  get(key: string): T | undefined;
  set(key: string, value: T): void;
  size(): number;
  bytes(): number;
  clear(): void;
}

export function createBakeCache<T>(budgetBytes: number, costOf: (value: T) => number): BakeCache<T> {
  const entries = new Map<string, T>();
  let bytes = 0;

  return {
    get(key) {
      return entries.get(key);
    },

    set(key, value) {
      const replaced = entries.get(key);
      if (replaced !== undefined) bytes -= costOf(replaced);
      entries.set(key, value);
      bytes += costOf(value);

      while (bytes > budgetBytes) {
        const oldest = entries.keys().next();
        if (oldest.done || oldest.value === key) break;
        const dropped = entries.get(oldest.value);
        entries.delete(oldest.value);
        bytes -= dropped === undefined ? 0 : costOf(dropped);
      }
    },

    size: () => entries.size,
    bytes: () => bytes,
    clear() {
      entries.clear();
      bytes = 0;
    }
  };
}

export function dataUriCost(uris: Array<string | null | undefined>, fixed = 256): number {
  let chars = fixed;
  for (const uri of uris) if (uri) chars += uri.length;
  return chars * 2;
}