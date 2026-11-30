export const FNV1A_INIT = 0x811c9dc5;

export function fnv1aStep(h: number, str: string, start = 0, end = str.length): number {
  for (let i = start; i < end; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h;
}

export function fnv1aFinish(h: number): string {
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function stableHash(str: string): string {
  return fnv1aFinish(fnv1aStep(FNV1A_INIT, str));
}

function yieldToMain(): Promise<void> {
  const sched = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (sched && typeof sched.yield === "function") return sched.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const isWhitespace = (code: number): boolean =>
  code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d || code === 0x0b || code === 0x0c || code === 0xa0;

export function stableHashTrimmed(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isWhitespace(text.charCodeAt(start))) start += 1;
  while (end > start && isWhitespace(text.charCodeAt(end - 1))) end -= 1;
  return fnv1aFinish(fnv1aStep(FNV1A_INIT, text, start, end));
}

export async function stableHashPartsAsync(
  parts: readonly string[],
  chunkChars = 512_000
): Promise<string> {
  let firstPart = -1;
  let firstOffset = 0;
  for (let p = 0; p < parts.length; p++) {
    const s = parts[p];
    for (let i = 0; i < s.length; i++) {
      if (!isWhitespace(s.charCodeAt(i))) {
        firstPart = p;
        firstOffset = i;
        break;
      }
    }
    if (firstPart !== -1) break;
  }
  if (firstPart === -1) return fnv1aFinish(FNV1A_INIT);

  let lastPart = firstPart;
  let lastOffset = parts[firstPart].length;
  for (let p = parts.length - 1; p >= firstPart; p--) {
    const s = parts[p];
    const min = p === firstPart ? firstOffset : 0;
    let found = -1;
    for (let i = s.length - 1; i >= min; i--) {
      if (!isWhitespace(s.charCodeAt(i))) {
        found = i + 1;
        break;
      }
    }
    if (found !== -1) {
      lastPart = p;
      lastOffset = found;
      break;
    }
  }

  let h = FNV1A_INIT;
  let processedSinceYield = 0;
  for (let p = firstPart; p <= lastPart; p++) {
    const s = parts[p];
    let pos = p === firstPart ? firstOffset : 0;
    const end = p === lastPart ? lastOffset : s.length;
    while (pos < end) {
      const budget = chunkChars - processedSinceYield;
      const stepEnd = Math.min(end, pos + budget);
      h = fnv1aStep(h, s, pos, stepEnd);
      processedSinceYield += stepEnd - pos;
      pos = stepEnd;
      if (processedSinceYield >= chunkChars && (pos < end || p < lastPart)) {
        processedSinceYield = 0;
        await yieldToMain();
      }
    }
  }
  return fnv1aFinish(h);
}

const MAX_CACHED_CHARS = 65_536;
const MAX_CACHED_TOTAL_CHARS = 4_000_000;
const MAX_CACHED_ENTRIES = 4096;

let cachedChars = 0;
const hashCache = new Map<string, string>();

export function cachedHash(str: string): string {
  if (str.length > MAX_CACHED_CHARS) return stableHash(str);
  const hit = hashCache.get(str);
  if (hit !== undefined) return hit;
  const hash = stableHash(str);
  if (hashCache.size >= MAX_CACHED_ENTRIES || cachedChars + str.length > MAX_CACHED_TOTAL_CHARS) {
    hashCache.clear();
    cachedChars = 0;
  }
  hashCache.set(str, hash);
  cachedChars += str.length;
  return hash;
}

const objectHashes = new WeakMap<object, { str: string; hash: string }>();

export function objectHash(owner: object, str: string): string {
  if (str.length <= MAX_CACHED_CHARS) return cachedHash(str);
  const cached = objectHashes.get(owner);
  if (cached && cached.str === str) return cached.hash;
  const hash = stableHash(str);
  objectHashes.set(owner, { str, hash });
  return hash;
}
