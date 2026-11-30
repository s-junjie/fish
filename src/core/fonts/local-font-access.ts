
export interface LocalFontFace {
  family: string;
  style: string;
  fullName?: string;
  postscriptName?: string;
  blob: () => Promise<Blob>;
}

export type LocalFontsResult =
  | { ok: true; faces: LocalFontFace[]; families: string[] }
  | { ok: false; reason: "no-api" | "denied" };

function familyNames(faces: LocalFontFace[]): string[] {
  const seen = new Set<string>();
  for (const face of faces) {
    const family = (face.family || "").trim();
    if (!family || family.length > 80) continue;
    seen.add(family);
  }
  return [...seen].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

const NO_API: LocalFontsResult = { ok: false, reason: "no-api" };
const DENIED: LocalFontsResult = { ok: false, reason: "denied" };

let cache: LocalFontsResult | null = null;
let inflight: Promise<LocalFontsResult> | null = null;

const listeners = new Set<(result: LocalFontsResult) => void>();

export function subscribeLocalFonts(onResult: (result: LocalFontsResult) => void): () => void {
  listeners.add(onResult);
  if (cache) onResult(cache);
  return () => {
    listeners.delete(onResult);
  };
}

function query(): (() => Promise<LocalFontFace[]>) | null {
  if (typeof window === "undefined") return null;
  const qlf = (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
  return typeof qlf === "function" ? (qlf as () => Promise<LocalFontFace[]>).bind(window) : null;
}

export function supportsLocalFonts(): boolean {
  return query() !== null;
}

export function hasLocalFonts(): boolean {
  return cache !== null;
}

export function readLocalFonts(): Promise<LocalFontsResult> {
  if (cache) return Promise.resolve(cache);
  if (inflight) return inflight;
  const qlf = query();
  if (!qlf) {
    cache = NO_API;
    for (const listener of [...listeners]) listener(cache);
    return Promise.resolve(cache);
  }
  inflight = qlf()
    .then((faces) => {
      cache = { ok: true, faces, families: familyNames(faces) };
      return cache;
    })
    .catch(() => {
      cache = DENIED;
      return cache;
    })
    .finally(() => {
      inflight = null;
      if (cache) for (const listener of [...listeners]) listener(cache);
    });
  return inflight;
}