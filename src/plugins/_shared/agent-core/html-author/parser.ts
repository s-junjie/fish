export interface HtmlAttr {
  name: string;
  value: string;
}

export interface HtmlElementNode {
  kind: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlAstNode[];
  line: number;
}

export interface HtmlTextNode {
  kind: "text";
  text: string;
  line: number;
}

export type HtmlAstNode = HtmlElementNode | HtmlTextNode;

export interface CssDeclaration {
  prop: string;
  value: string;
  line: number;
}

export interface CssRule {
  selector: string;
  declarations: CssDeclaration[];
  line: number;
}

export interface ParsedStylesheet {
  variables: Record<string, string>;
  rules: CssRule[];
  unsupportedSelectors: Array<{ selector: string; line: number }>;
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

function lineAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[name] = decodeEntities(val);
  }
  return attrs;
}

export function parseInlineDeclarations(styleText: string, line: number): CssDeclaration[] {
  const out: CssDeclaration[] = [];
  let current = "";
  let parenDepth = 0;
  let quote: string | null = null;
  const push = (seg: string) => {
    const colon = seg.indexOf(":");
    if (colon <= 0) return;
    const prop = seg.slice(0, colon).trim().toLowerCase();
    const value = seg.slice(colon + 1).trim();
    if (prop && value) out.push({ prop, value, line });
  };
  for (let i = 0; i < styleText.length; i++) {
    const ch = styleText[i];
    if (quote) {
      if (ch === quote && styleText[i - 1] !== "\\") quote = null;
      current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "(") parenDepth++;
    else if (ch === ")" && parenDepth > 0) parenDepth--;
    else if (ch === ";" && parenDepth === 0) {
      push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  push(current);
  return out;
}

export function parseStylesheet(cssText: string, baseLine: number): ParsedStylesheet {
  const variables: Record<string, string> = {};
  const rules: CssRule[] = [];
  const unsupportedSelectors: Array<{ selector: string; line: number }> = [];

  const cleaned = cssText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(cleaned)) !== null) {
    const rawSel = m[1].trim();
    const body = m[2];
    const selOffset = Math.max(0, m[1].search(/\S/));
    const ruleLine = baseLine + lineAt(cleaned, m.index + selOffset) - 1;
    const bodyLine = baseLine + lineAt(cleaned, m.index + m[1].length + 1) - 1;
    const decls = parseInlineDeclarations(body, bodyLine);

    if (rawSel === ":root") {
      for (const d of decls) {
        if (d.prop.startsWith("--")) variables[d.prop] = d.value;
      }
      continue;
    }

    for (const part of rawSel.split(",")) {
      const sel = part.trim().replace(/\s+/g, " ");
      if (!sel) continue;
      if (/^@/.test(sel) || /:/.test(sel) || /[>+~[\]]/.test(sel)) {
        unsupportedSelectors.push({ selector: sel, line: ruleLine });
        continue;
      }
      const segments = sel.split(" ");
      const valid = segments.every((seg) => seg.length > 0 && /^(?:[a-zA-Z*][\w-]*)?(?:[.#][a-zA-Z_-][\w-]*)*$/.test(seg));
      if (!valid) {
        unsupportedSelectors.push({ selector: sel, line: ruleLine });
        continue;
      }
      rules.push({ selector: sel, declarations: decls, line: ruleLine });
    }
  }

  return { variables, rules, unsupportedSelectors };
}

export function parseHtml(html: string): { roots: HtmlAstNode[]; styles: ParsedStylesheet[] } {
  const rootChildren: HtmlAstNode[] = [];
  const stack: HtmlElementNode[] = [];
  const styles: ParsedStylesheet[] = [];

  const currentList = (): HtmlAstNode[] => (stack.length > 0 ? stack[stack.length - 1].children : rootChildren);

  let i = 0;
  const n = html.length;

  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      const tail = html.slice(i);
      if (tail.trim()) currentList().push({ kind: "text", text: decodeEntities(tail), line: lineAt(html, i) });
      break;
    }
    if (lt > i) {
      const txt = html.slice(i, lt);
      if (txt.trim() || stack.length > 0) {
        currentList().push({ kind: "text", text: decodeEntities(txt), line: lineAt(html, i) });
      }
    }
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt)) {
      const end = html.indexOf(">", lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const gt = html.indexOf(">", lt + 1);
    if (gt === -1) break;

    const rawTag = html.slice(lt + 1, gt).trim();
    const line = lineAt(html, lt);

    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim().toLowerCase();
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].tag === closeName) {
          stack.length = s;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const tagBody = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = tagBody.search(/\s/);
    const tag = (spaceIdx === -1 ? tagBody : tagBody.slice(0, spaceIdx)).toLowerCase();
    const attrText = spaceIdx === -1 ? "" : tagBody.slice(spaceIdx + 1);
    const attrs = parseAttributes(attrText);

    if (tag === "style" && !selfClosing) {
      const closeIdx = html.toLowerCase().indexOf("</style>", gt + 1);
      const cssEnd = closeIdx === -1 ? n : closeIdx;
      const cssText = html.slice(gt + 1, cssEnd);
      styles.push(parseStylesheet(cssText, lineAt(html, gt + 1)));
      i = closeIdx === -1 ? n : closeIdx + 8;
      continue;
    }

    const node: HtmlElementNode = { kind: "element", tag, attrs, children: [], line };
    currentList().push(node);

    if (!selfClosing && !VOID_TAGS.has(tag)) {
      stack.push(node);
    }
    i = gt + 1;
  }

  return { roots: rootChildren, styles };
}
