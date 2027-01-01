import type { DesignDocument } from "./dsl/types";

const SVG_NS = "http://www.w3.org/2000/svg";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
const RASTER_TIMEOUT_MS = 4000;
const MAX_RASTER_EDGE = 4096;

export function rasterizeHtml(source: string, width: number, height: number, scale: number): Promise<string | null> {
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

export async function embedRasterUri(
  el: { width: number; height: number; posterAssetId?: string },
  doc: DesignDocument,
  scale: number,
  htmlSource?: string
): Promise<string | null> {
  if (htmlSource && htmlSource.trim()) {
    const raster = await rasterizeHtml(htmlSource, el.width, el.height, scale);
    if (raster) return raster;
  }
  const poster = (doc.assets || []).find((a) => a.id === el.posterAssetId);
  return poster?.uri ?? null;
}
