
import type { DesignDocument, HtmlEmbedElement } from "./dsl/types";
import { sourceUriFor } from "./assets/render-uri";
import { expandHtmlAssetRefs, resolveHtmlSource } from "./interactions/html-embed-loader";
import { externalFetch } from "./net/external-fetch";

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const RASTER_TIMEOUT_MS = 4000;
const FETCH_TIMEOUT_MS = 2500;
const MAX_RASTER_EDGE = 4096;

export async function embedRasterUri(
  el: HtmlEmbedElement,
  doc: DesignDocument,
  scale: number
): Promise<string | null> {
  const inline = expandHtmlAssetRefs(resolveHtmlSource(doc, el.srcdoc), doc, (uri) => sourceUriFor(uri));
  if (inline.trim()) {
    const raster = await rasterizeHtml(inline, el.width, el.height, scale);
    if (raster) return raster;
  }

  const poster = (doc.assets || []).find((a) => a.id === el.posterAssetId);
  if (poster?.uri) return sourceUriFor(poster.uri);
  if (!el.src) return null;

  let sameOrigin = false;
  try {
    sameOrigin =
      typeof location === "undefined" ||
      new URL(el.src, location.href).origin === location.origin;
  } catch {
    return null;
  }
  if (!sameOrigin) return null;

  try {
    const response = await externalFetch(el.src, { timeoutMs: FETCH_TIMEOUT_MS });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") || "";
    if (!/html/i.test(type)) return null;
    return rasterizeHtml(await response.text(), el.width, el.height, scale);
  } catch {
    return null;
  }
}

function rasterizeHtml(source: string, width: number, height: number, scale: number): Promise<string | null> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const fit = Math.min(scale, MAX_RASTER_EDGE / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * fit));
  const ph = Math.max(1, Math.round(h * fit));

  if (typeof DOMParser === "undefined" || typeof Image === "undefined") return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    const done = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => done(null), RASTER_TIMEOUT_MS);

    try {
      const parsed = new DOMParser().parseFromString(source, "text/html");
      const root = parsed.documentElement;
      root.setAttribute("xmlns", XHTML_NS);
      root.style.setProperty("width", `${w}px`);
      root.style.setProperty("height", `${h}px`);
      root.style.setProperty("margin", "0");
      if (parsed.body) {
        parsed.body.style.setProperty("width", `${w}px`);
        parsed.body.style.setProperty("height", `${h}px`);
        parsed.body.style.setProperty("margin", "0");
        parsed.body.style.setProperty("box-sizing", "border-box");
      }
      for (const script of Array.from(root.querySelectorAll("script"))) script.remove();

      const xhtml = new XMLSerializer().serializeToString(root);
      const svg =
        `<svg xmlns="${SVG_NS}" width="${pw}" height="${ph}" viewBox="0 0 ${w} ${h}">` +
        `<foreignObject x="0" y="0" width="${w}" height="${h}">${xhtml}</foreignObject></svg>`;
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = pw;
          canvas.height = ph;
          const ctx = canvas.getContext("2d");
          if (!ctx) return done(null);
          ctx.drawImage(img, 0, 0, pw, ph);
          done(canvas.toDataURL("image/png"));
        } catch {
          done(null);
        }
      };
      img.onerror = () => done(null);
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    } catch {
      done(null);
    }
  });
}
