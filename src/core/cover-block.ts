
export const COVER_BLOCK_RE =
  /\s*<div\s+data-fish-preview="1"[^>]*>[\s\S]*?<div\s+data-fish-preview-end="1"[^>]*>\s*<\/div>\s*<\/div>/gi;

export function coverBlockHtml(inner: string, background: string): string {
  const previewAttr = ["data", "fish", 'preview="1"'].join("-");
  const previewEndAttr = ["data", "fish", 'preview-end="1"'].join("-");
  return (
    `<div ${previewAttr}><div style="position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:${background};overflow:hidden">${inner}</div><div ${previewEndAttr}></div></div>`
  );
}

export function removeCoverFromDom(): void {
  if (typeof document === "undefined") return;
  const nodes = document.querySelectorAll("[data-fish-preview]");
  for (let i = nodes.length; i--; ) nodes[i].remove();
}

export function stripCoverBlock(html: string): string {
  return html.replace(COVER_BLOCK_RE, "");
}

export function insertCoverBlock(html: string, block: string): string {
  const stripped = stripCoverBlock(html);
  const trimmed = block.trim();
  if (!trimmed) return stripped;

  const bodyAt = lastMatchEnd(stripped, /<body[^>]*>/i);
  if (bodyAt >= 0) return `${stripped.slice(0, bodyAt)}\n  ${trimmed}${stripped.slice(bodyAt)}`;

  const appAt = lastMatchStart(stripped, /<div\s+id=["']app["'][^>]*>/i);
  if (appAt >= 0) return `${stripped.slice(0, appAt)}${trimmed}\n  ${stripped.slice(appAt)}`;

  return stripped;
}

function lastMatchEnd(html: string, re: RegExp): number {
  const scan = new RegExp(re.source, "gi");
  let end = -1;
  for (let m = scan.exec(html); m; m = scan.exec(html)) end = m.index + m[0].length;
  return end;
}

function lastMatchStart(html: string, re: RegExp): number {
  const scan = new RegExp(re.source, "gi");
  let start = -1;
  for (let m = scan.exec(html); m; m = scan.exec(html)) start = m.index;
  return start;
}
