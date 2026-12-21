import type { AssetSearchResult } from "../../../core/plugins/types";

const API = "https://pixabay.com/api/";
const PIXABAY_STORAGE_KEY = "fish.pixabay.api-key";

export type PixabayErrorCode = "invalidKey" | "throttled" | "searchFailed";

export class PixabayError extends Error {
  constructor(readonly code: PixabayErrorCode) {
    super(code);
    this.name = "PixabayError";
  }
}

interface PixabayHit {
  id: number;
  pageURL?: string;
  tags?: string;
  previewURL?: string;
  webformatURL?: string;
  largeImageURL?: string;
  imageWidth?: number;
  imageHeight?: number;
  user?: string;
}

export function readConfiguredPixabayKey(): string {
  try {
    const envKey = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
      ?.PIXABAY_API_KEY;
    if (typeof envKey === "string" && envKey.trim()) return envKey.trim();
  } catch {
  }
  try {
    const stored = globalThis.localStorage?.getItem(PIXABAY_STORAGE_KEY)?.trim();
    if (stored) return stored;
  } catch {
  }
  return "";
}

export async function searchPixabay(
  apiKey: string,
  query: string,
  limit = 24
): Promise<AssetSearchResult[]> {
  const key = apiKey.trim();
  const q = query.trim();
  if (!key || !q) return [];

  const params = new URLSearchParams({
    key,
    q,
    image_type: "photo",
    safesearch: "true",
    per_page: String(Math.max(3, Math.min(Math.floor(limit) || 24, 200)))
  });

  const res = await fetch(`${API}?${params.toString()}`);
  if (res.status === 400 || res.status === 401) throw new PixabayError("invalidKey");
  if (res.status === 429) throw new PixabayError("throttled");
  if (!res.ok) throw new PixabayError("searchFailed");

  const data = (await res.json()) as { hits?: PixabayHit[] };
  const hits = Array.isArray(data?.hits) ? data.hits : [];

  return hits
    .map((hit) => {
      const src = hit.largeImageURL?.trim() || hit.webformatURL?.trim();
      const preview = hit.webformatURL?.trim() || hit.previewURL?.trim();
      if (!src) return null;

      const result: AssetSearchResult = {
        id: `pixabay:${hit.id}`,
        name: hit.tags?.trim() || `Pixabay ${hit.id}`,
        preview,
        src,
        width: hit.imageWidth ?? undefined,
        height: hit.imageHeight ?? undefined,
        credit: {
          name: hit.user?.trim() || "Pixabay",
          url: hit.pageURL?.trim() || "https://pixabay.com",
          license: "Pixabay"
        }
      };
      return result;
    })
    .filter((result): result is AssetSearchResult => result !== null);
}
