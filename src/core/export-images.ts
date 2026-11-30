
import type { DesignDocument } from "./dsl/types";
import { isAssetMarker, markerId, sliceDataUri } from "./assets/asset-source";
import { externalFetch, publicProxyUrl } from "./net/external-fetch";

const FETCH_TIMEOUT_MS = 6000;

function blobToDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fetchToDataUri(url: string): Promise<string | null> {
  try {
    const response = await externalFetch(url, { timeoutMs: FETCH_TIMEOUT_MS });
    if (!response.ok) return null;
    return await blobToDataUri(await response.blob());
  } catch {
    return null;
  }
}

async function canvasToDataUri(url: string): Promise<string | null> {
  if (typeof document === "undefined" || typeof Image === "undefined") return null;
  const image = new Image();
  image.crossOrigin = "anonymous";
  const loaded = await new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    image.onload = () => settle(true);
    image.onerror = () => settle(false);
    setTimeout(() => settle(false), FETCH_TIMEOUT_MS);
    image.src = url;
  });
  if (!loaded || image.naturalWidth === 0 || image.naturalHeight === 0) return null;

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(image, 0, 0);
  try {
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

async function fetchViaProxyToDataUri(url: string): Promise<string | null> {
  const proxyUrl = publicProxyUrl(url);
  if (!proxyUrl) return null;
  try {
    const response = await externalFetch(proxyUrl, { timeoutMs: FETCH_TIMEOUT_MS });
    if (!response.ok) return null;
    return await blobToDataUri(await response.blob());
  } catch {
    return null;
  }
}

export async function resolveImageAsDataUri(url: string): Promise<string | null> {
  const clean = url.trim();
  if (!clean.startsWith("http://") && !clean.startsWith("https://")) return null;
  return (
    (await fetchToDataUri(clean)) ??
    (await canvasToDataUri(clean)) ??
    (await fetchViaProxyToDataUri(clean))
  );
}

async function resolveAssetMarkerAsDataUri(marker: string, doc?: DesignDocument): Promise<string | null> {
  const sliced = await sliceDataUri(marker);
  if (sliced) return sliced;
  const id = markerId(marker);
  const fallback = doc?.assets?.find((a) => a.id === id)?.uri?.trim();
  if (!fallback || isAssetMarker(fallback)) return null;
  if (fallback.startsWith("data:")) return fallback;
  if (fallback.startsWith("http://") || fallback.startsWith("https://")) {
    return resolveImageAsDataUri(fallback);
  }
  return null;
}

async function resolveBlobAsDataUri(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await blobToDataUri(await response.blob());
  } catch {
    return null;
  }
}

async function resolveExportImageUri(href: string, doc?: DesignDocument): Promise<string | null> {
  if (isAssetMarker(href)) return resolveAssetMarkerAsDataUri(href, doc);
  if (href.startsWith("blob:")) return resolveBlobAsDataUri(href);
  if (href.startsWith("http://") || href.startsWith("https://")) return resolveImageAsDataUri(href);
  return null;
}

export async function inlineExternalImages(clone: SVGSVGElement, doc?: DesignDocument): Promise<void> {
  const images = Array.from(
    new Set([...Array.from(clone.querySelectorAll("image")), ...Array.from(clone.querySelectorAll("feImage"))])
  );
  if (images.length === 0) return;

  const urlsToFetch = new Set<string>();
  for (const img of images) {
    const href = img.getAttribute("href") || img.getAttribute("xlink:href");
    if (
      href &&
      (href.startsWith("http://") ||
        href.startsWith("https://") ||
        isAssetMarker(href) ||
        href.startsWith("blob:"))
    ) {
      urlsToFetch.add(href);
    }
  }

  if (urlsToFetch.size === 0) return;

  const cache = new Map<string, string>();
  await Promise.all(
    Array.from(urlsToFetch).map(async (url) => {
      const dataUri = await resolveExportImageUri(url, doc);
      if (dataUri) cache.set(url, dataUri);
    })
  );

  for (const img of images) {
    const href = img.getAttribute("href") || img.getAttribute("xlink:href");
    if (href && cache.has(href)) {
      const inlined = cache.get(href)!;
      img.setAttribute("href", inlined);
      if (img.hasAttribute("xlink:href")) {
        img.removeAttribute("xlink:href");
      }
    }
  }
}
