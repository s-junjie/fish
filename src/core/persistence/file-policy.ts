export const POLICY_META_NAME = "fish:policy";
export const READ_ONLY_POLICY = "read-only";
export const PRESENTATION_POLICY = "presentation";

export type FilePolicy = typeof READ_ONLY_POLICY | typeof PRESENTATION_POLICY;

const POLICY_META_RE = /[ \t]*<meta\s+name=["']fish:policy["'][^>]*>\s*/gi;

export function isFilePolicy(value: string | null | undefined): value is FilePolicy {
  return value === READ_ONLY_POLICY || value === PRESENTATION_POLICY;
}

export function filePolicyFromShell(): FilePolicy | null {
  if (typeof document === "undefined") return null;
  const meta = document.querySelector?.(`meta[name="${POLICY_META_NAME}"]`);
  const content = meta?.getAttribute("content") ?? null;
  return isFilePolicy(content) ? content : null;
}

export function stampFilePolicy(html: string, policy: FilePolicy | null | undefined): string {
  const stripped = html.replace(POLICY_META_RE, "");
  if (!policy) return stripped;
  const tag = `<meta name="${POLICY_META_NAME}" content="${policy}">`;
  if (/<\/head>/i.test(stripped)) return stripped.replace(/<\/head>/i, `  ${tag}\n</head>`);
  if (/<head[^>]*>/i.test(stripped)) return stripped.replace(/<head[^>]*>/i, (m) => `${m}\n  ${tag}`);
  return `${tag}\n${stripped}`;
}
