
const BRAND = "FISH";

const DOCUMENT_EXTENSION_RE = /\.(?:fish\.)?html?$/i;

const HTML_EXTENSION_RE = /\.html?$/i;

const TITLE_RE = /<title(?:\s[^>]*)?>[\s\S]*?<\/title>/i;
const HEAD_RE = /<head[^>]*>/i;

export function documentTitleFor(fileName?: string | null, docName?: string | null): string | undefined {
  const subject = documentStem(fileName, docName);
  return subject ? `${subject} — ${BRAND}` : undefined;
}

export function documentStem(fileName?: string | null, docName?: string | null): string {
  const fromFile = (fileName ?? "").trim();
  const stem = HTML_EXTENSION_RE.test(fromFile) ? fromFile.replace(DOCUMENT_EXTENSION_RE, "").trim() : "";
  return stem || (docName ?? "").trim();
}

export function applyDocumentTitle(fileName?: string | null, docName?: string | null): void {
  if (typeof document === "undefined") return;
  const next = documentTitleFor(fileName, docName);
  if (!next || document.title === next) return;
  document.title = next;
}

function escapeTitleText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

export function stampDocumentTitle(html: string, title: string): string {
  const head = HEAD_RE.exec(html);
  if (!head) return html;
  const headEnd = html.toLowerCase().indexOf("</head>", head.index);
  const scope = html.slice(head.index, headEnd === -1 ? undefined : headEnd);
  const match = TITLE_RE.exec(scope);
  const text = `<title>${escapeTitleText(title)}</title>`;
  if (!match) {
    const after = head.index + head[0].length;
    return `${html.slice(0, after)}\n  ${text}${html.slice(after)}`;
  }
  const at = head.index + match.index;
  return `${html.slice(0, at)}${text}${html.slice(at + match[0].length)}`;
}