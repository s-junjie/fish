import { getFileName } from "./file-paths";

export const FILE_ID_META_RE = /<meta\s+name=["']fish:fileId["']\s+content=["']([^"']+)["']/i;

export function readFileIdFromShell(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const meta = document.querySelector?.('meta[name="fish:fileId"]');
  return meta?.getAttribute("content") ?? undefined;
}

export function fileIdFromHtml(html: string): string | undefined {
  return FILE_ID_META_RE.exec(html)?.[1];
}

export function getFileId(): string {
  const fromShell = readFileIdFromShell();
  if (fromShell) return fromShell;
  const name = getFileName();
  return name ? `byname_${name}` : "unknown-file";
}

export function adoptFileId(fileId: string): void {
  if (typeof document === "undefined" || !document.head) return;
  const existing = document.querySelector?.('meta[name="fish:fileId"]');
  if (existing) {
    existing.setAttribute("content", fileId);
    return;
  }
  const meta = document.createElement("meta");
  meta.setAttribute("name", "fish:fileId");
  meta.setAttribute("content", fileId);
  document.head.appendChild(meta);
}

