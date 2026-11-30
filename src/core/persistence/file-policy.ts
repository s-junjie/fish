export const POLICY_META_NAME = "fish:policy";
export const READ_ONLY_POLICY = "read-only";

const POLICY_META_RE = /[ \t]*<meta\s+name=["']fish:policy["'][^>]*>\s*/gi;

export function readOnlyFromShell(): boolean {
  if (typeof document === "undefined") return false;
  const meta = document.querySelector?.(`meta[name="${POLICY_META_NAME}"]`);
  return meta?.getAttribute("content") === READ_ONLY_POLICY;
}

export function stampFilePolicy(html: string, readOnly: boolean): string {
  const stripped = html.replace(POLICY_META_RE, "");
  if (!readOnly) return stripped;
  const tag = `<meta name="${POLICY_META_NAME}" content="${READ_ONLY_POLICY}">`;
  if (/<\/head>/i.test(stripped)) return stripped.replace(/<\/head>/i, `  ${tag}\n</head>`);
  if (/<head[^>]*>/i.test(stripped)) return stripped.replace(/<head[^>]*>/i, (m) => `${m}\n  ${tag}`);
  return `${tag}\n${stripped}`;
}
