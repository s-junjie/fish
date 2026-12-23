import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".tif": "image/tiff",
  ".tiff": "image/tiff"
};

function guessMime(source: string): string {
  const clean = source.split(/[?#]/)[0];
  const ext = path.extname(clean).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

export interface LoadedAsset {
  dataUrl: string;
  name: string;
  mime: string;
}

export async function loadAssetToDataUrl(source: string): Promise<LoadedAsset> {
  const trimmed = source.trim();
  if (!trimmed) throw new Error("asset source is empty");
  if (/^data:/i.test(trimmed)) {
    const mime = /^data:([^;,]+)/i.exec(trimmed)?.[1] ?? "application/octet-stream";
    return { dataUrl: trimmed, name: "image", mime };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const res = await fetch(trimmed, { redirect: "follow" });
    if (!res.ok) throw new Error(`failed to download asset (${res.status} ${res.statusText})`);
    const buf = Buffer.from(await res.arrayBuffer());
    const headerType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const mime = headerType.startsWith("image/") ? headerType : guessMime(trimmed);
    if (!mime.startsWith("image/")) {
      throw new Error(`remote URL returned non-image content (${headerType || "unknown"})`);
    }
    let name = "image";
    try {
      name = decodeURIComponent(new URL(trimmed).pathname.split("/").pop() || "image");
    } catch {}
    return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, name, mime };
  }
  const expanded = trimmed.startsWith("~" + path.sep) ? path.join(os.homedir(), trimmed.slice(2)) : trimmed;
  const resolved = path.resolve(process.cwd(), expanded);
  const buf = await fs.readFile(resolved);
  const mime = guessMime(resolved);
  if (!mime.startsWith("image/")) {
    throw new Error(`unsupported asset extension for ${path.basename(resolved)}`);
  }
  return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, name: path.basename(resolved), mime };
}
