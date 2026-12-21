import type { AssetSearchResult } from "../../../core/plugins/types";
import { searchOpenverse } from "../assets/openverse-search";
import { readConfiguredPixabayKey, searchPixabay } from "../assets/pixabay-search";
import { searchWikimedia } from "../assets/wikimedia-search";

export type PhotoSearchSource = "auto" | "openverse" | "wikimedia" | "pixabay";

export interface PhotoSearchSpec {
  source: PhotoSearchSource;
  query: string;
  key: string;
}

const VALID_SOURCES = new Set<PhotoSearchSource>(["auto", "openverse", "wikimedia", "pixabay"]);

export function normalizePhotoSource(raw: unknown): PhotoSearchSource {
  if (typeof raw !== "string") return "auto";
  const clean = raw.trim().toLowerCase() as PhotoSearchSource;
  return VALID_SOURCES.has(clean) ? clean : "auto";
}

export function parsePhotoSpec(rawQuery: string, explicitSource?: unknown): PhotoSearchSpec {
  const trimmed = rawQuery.trim();
  const explicit = normalizePhotoSource(explicitSource);
  if (explicit !== "auto") {
    return { source: explicit, query: trimmed, key: `${explicit}:${trimmed}` };
  }
  const colon = trimmed.indexOf(":");
  if (colon > 0) {
    const prefix = trimmed.slice(0, colon).trim().toLowerCase();
    const rest = trimmed.slice(colon + 1).trim();
    if ((prefix === "openverse" || prefix === "wikimedia" || prefix === "pixabay") && rest) {
      return { source: prefix, query: rest, key: `${prefix}:${rest}` };
    }
  }
  return { source: "auto", query: trimmed, key: `auto:${trimmed}` };
}

export async function searchPhotoBySpec(
  spec: PhotoSearchSpec,
  timeout: <T>(p: Promise<T>) => Promise<T | null>,
  overridePixabayKey?: string
): Promise<{ hit: AssetSearchResult | null; fallbackUrl: string; missingKey?: boolean }> {
  const pixabayKey = (overridePixabayKey ?? readConfiguredPixabayKey()).trim();

  if (spec.source === "openverse") {
    const hits = (await timeout(searchOpenverse(spec.query, 1, 0))) ?? [];
    return { hit: hits[0] ?? null, fallbackUrl: "https://openverse.org" };
  }

  if (spec.source === "wikimedia") {
    const hits = (await timeout(searchWikimedia(spec.query, 1))) ?? [];
    return { hit: hits[0] ?? null, fallbackUrl: "https://commons.wikimedia.org" };
  }

  if (spec.source === "pixabay") {
    if (!pixabayKey) return { hit: null, fallbackUrl: "https://pixabay.com", missingKey: true };
    const hits = (await timeout(searchPixabay(pixabayKey, spec.query, 3))) ?? [];
    return { hit: hits[0] ?? null, fallbackUrl: "https://pixabay.com" };
  }

  if (pixabayKey) {
    const pb = (await timeout(searchPixabay(pixabayKey, spec.query, 3))) ?? [];
    if (pb[0]?.src || pb[0]?.preview) return { hit: pb[0], fallbackUrl: "https://pixabay.com" };
  }

  const ov = (await timeout(searchOpenverse(spec.query, 1, 0))) ?? [];
  if (ov[0]?.src || ov[0]?.preview) return { hit: ov[0], fallbackUrl: "https://openverse.org" };

  const wm = (await timeout(searchWikimedia(spec.query, 1))) ?? [];
  if (wm[0]?.src || wm[0]?.preview) return { hit: wm[0], fallbackUrl: "https://commons.wikimedia.org" };

  return { hit: null, fallbackUrl: "https://openverse.org" };
}
