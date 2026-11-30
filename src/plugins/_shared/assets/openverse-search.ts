import type {
  AssetSearchOptions,
  AssetSearchResult
} from "../../../core/plugins/types";

const API = "https://api.openverse.org/v1/images";
const ATTRIBUTION_HOME = "https://openverse.org";

export const OPENVERSE_LICENSE_FILTERS = {
  all: "",
  unrestricted: "license=cc0,pdm",
  commercial: "license_type=commercial",
  remixable: "license_type=commercial,modification"
} as const;

export type OpenverseLicenseFilter = keyof typeof OPENVERSE_LICENSE_FILTERS;

const MAX_PAGE_SIZE = 20;
const MIN_SPACING_MS = 1050;
let lastRequestAt = 0;

async function spaceRequests(): Promise<void> {
  const wait = lastRequestAt + MIN_SPACING_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequestAt = Date.now();
}

export function __resetOpenverseThrottle(): void {
  lastRequestAt = 0;
}

class OpenverseError extends Error {}

interface OpenverseImage {
  id: string;
  title?: string | null;
  url?: string | null;
  thumbnail?: string | null;
  creator?: string | null;
  foreign_landing_url?: string | null;
  width?: number | null;
  height?: number | null;
  license?: string | null;
  license_version?: string | null;
  mature?: boolean;
}

function creditName(image: OpenverseImage): string {
  return image.creator?.trim() || image.title?.trim() || "Unknown";
}

function licenceLabel(license?: string | null, version?: string | null): string {
  const id = license?.trim().toLowerCase();
  if (!id) return "";
  const suffix = version?.trim() ? ` ${version.trim()}` : "";
  if (id === "cc0") return `CC0${suffix}`;
  if (id === "pdm") return `Public domain${suffix}`;
  return `CC ${id.toUpperCase().replace(/^CC/, "")}${suffix}`;
}

function creditOf(image: OpenverseImage): AssetSearchResult["credit"] {
  const licence = licenceLabel(image.license, image.license_version);
  return {
    name: creditName(image),
    url: image.foreign_landing_url?.trim() || ATTRIBUTION_HOME,
    ...(licence ? { license: licence } : {})
  };
}

export async function searchOpenverse(
  query: string,
  limit: number = MAX_PAGE_SIZE,
  _offset: number = 0,
  options?: AssetSearchOptions
): Promise<AssetSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const pageSize = Math.max(1, Math.min(Math.floor(limit) || MAX_PAGE_SIZE, MAX_PAGE_SIZE));
  const key = options?.license as OpenverseLicenseFilter | undefined;
  const filter = key ? OPENVERSE_LICENSE_FILTERS[key] : undefined;
  const url =
    `${API}/?q=${encodeURIComponent(q)}&page_size=${pageSize}&mature=false` +
    (filter ? `&${filter}` : "");

  await spaceRequests();
  const res = await fetch(url);
  if (res.status === 429 || res.status === 403) throw new OpenverseError("assets.throttled");
  if (!res.ok) throw new OpenverseError("assets.searchFailed");
  const data = (await res.json()) as { results?: OpenverseImage[] };
  const images = Array.isArray(data?.results) ? data.results : [];

  return images
    .filter((image) => image.mature !== true)
    .map((image) => {
      const preview = image.thumbnail?.trim() || undefined;
      return {
        id: `openverse:${image.id}`,
        name: image.title?.trim() || image.creator?.trim() || "Openverse image",
        preview,
        src: image.url?.trim() || preview,
        width: image.width ?? undefined,
        height: image.height ?? undefined,
        credit: creditOf(image)
      };
    })
    .filter((result) => result.src);
}
