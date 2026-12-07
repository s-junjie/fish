import { externalFetch } from "../net/external-fetch";

export interface WebFontFace {
  family: string;
  style: "normal" | "italic";
  weight: number;
  src: string;
  range: string;
}

const BLOCK = /@font-face\s*\{([^}]*)\}/gi;
const WOFF2 = /url\(\s*(['"]?)([^'")]+)\1\s*\)\s*format\(\s*['"]woff2['"]\s*\)/i;
const FIRST_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/i;

function field(body: string, name: string): string {
  const hit = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(body);
  return hit ? hit[1].trim() : "";
}

function bare(value: string): string {
  const quoted = /^(['"])([\s\S]*)\1$/.exec(value.trim());
  return quoted ? quoted[2] : value.trim();
}

export function parseFontFaceCss(css: string): WebFontFace[] {
  const faces: WebFontFace[] = [];
  for (const match of css.matchAll(BLOCK)) {
    const body = match[1];
    const family = bare(field(body, "font-family"));
    if (!family) continue;
    const sources = field(body, "src");
    const src = WOFF2.exec(sources)?.[2] ?? FIRST_URL.exec(sources)?.[2];
    if (!src) continue;
    const weight = Number.parseInt(field(body, "font-weight"), 10);
    faces.push({
      family,
      style: field(body, "font-style") === "italic" ? "italic" : "normal",
      weight: Number.isFinite(weight) ? weight : 400,
      src,
      range: field(body, "unicode-range")
    });
  }
  return faces;
}

export function webFontCssUrl(family: string, weights: readonly number[]): string {
  const list = [...new Set(weights.filter((w) => Number.isFinite(w) && w > 0))].sort((a, b) => a - b);
  const axis = list.length > 0 ? `:wght@${list.join(";")}` : "";
  const name = encodeURIComponent(family.trim()).replace(/%20/g, "+");
  return `https://fonts.googleapis.com/css2?family=${name}${axis}&display=swap`;
}

export function isWebFontCssUrl(src: string | undefined | null): boolean {
  return typeof src === "string" && /^https:\/\/fonts\.googleapis\.com\/css2\?/i.test(src.trim());
}

export function weightsInUrl(src: string): number[] {
  const hit = /wght@([^&]+)/.exec(src);
  if (!hit) return [];
  return hit[1]
    .split(";")
    .map((part) => Number.parseInt(part.split("..")[0], 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

const fetches = new Map<string, Promise<WebFontFace[]>>();

export function fetchWebFaces(url: string): Promise<WebFontFace[]> {
  const hit = fetches.get(url);
  if (hit) return hit;
  const task = externalFetch(url, { timeoutMs: 8_000 }).then((response) => {
    if (!response.ok) throw new Error(`Google Fonts answered ${response.status}`);
    return response.text();
  }).then(parseFontFaceCss);
  fetches.set(url, task);
  task.catch(() => fetches.delete(url));
  return task;
}

export function resetWebFontFetches(): void {
  fetches.clear();
}
