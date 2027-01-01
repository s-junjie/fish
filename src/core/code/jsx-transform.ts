import type { CodeCompileError } from "./types";
import { isIdentStart, makeError, readBalanced, skipString } from "./ts-scan";

interface JsxResult {
  js: string;
  error?: CodeCompileError;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: "\u00A0",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  middot: "\u00B7",
  bull: "\u2022",
  deg: "\u00B0",
  times: "\u00D7",
  divide: "\u00F7",
  minus: "\u2212",
  plusmn: "\u00B1",
  rarr: "\u2192",
  larr: "\u2190",
  uarr: "\u2191",
  darr: "\u2193",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  hellip: "\u2026",
  mdash: "\u2014",
  ndash: "\u2013",
  laquo: "\u00AB",
  raquo: "\u00BB",
  lsaquo: "\u2039",
  rsaquo: "\u203A",
  check: "\u2713",
  cross: "\u2717"
};

function decodeJsxEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity) ? NAMED_ENTITIES[entity] : full;
  });
}

function looksLikeJsxStart(src: string, idx: number): boolean {
  const after = src[idx + 1];
  if (!after) return false;
  if (after !== ">" && !isIdentStart(after)) return false;

  let prevIdx = idx - 1;
  while (prevIdx >= 0 && /\s/.test(src[prevIdx])) prevIdx--;
  if (prevIdx < 0) return true;
  const prev = src[prevIdx];
  if ("([{:;,=?&|!~+-*/%^>".includes(prev)) return true;
  const wordMatch = /([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(src.slice(Math.max(0, prevIdx - 16), prevIdx + 1));
  if (wordMatch && ["return", "case", "yield", "await", "throw", "typeof", "void", "else", "do"].includes(wordMatch[1])) {
    return true;
  }
  return false;
}

function transformJsxAt(src: string, start: number): { code: string; end: number; error?: CodeCompileError } {
  let i = start + 1;
  if (src[i] === ">") {
    i++;
    const children = parseJsxChildren(src, i, "");
    if (children.error) return { code: "", end: children.end, error: children.error };
    const args = children.items.length ? `, ${children.items.join(", ")}` : "";
    return { code: `__FISH_H__(__FISH_FRAG__, null${args})`, end: children.end };
  }

  const tagStart = i;
  while (i < src.length && /[A-Za-z0-9_$.:-]/.test(src[i])) i++;
  const tagName = src.slice(tagStart, i);
  if (!tagName) return { code: "", end: start, error: makeError(src, start, "Expected JSX tag name") };
  const isComponent = /^[A-Z]/.test(tagName) || tagName.includes(".");
  const tagExpr = isComponent ? tagName : JSON.stringify(tagName);

  const propsParts: string[] = [];
  let selfClosing = false;
  while (i < src.length) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === "/" && src[i + 1] === ">") {
      selfClosing = true;
      i += 2;
      break;
    }
    if (src[i] === ">") {
      i++;
      break;
    }
    if (src[i] === "{" && src[i + 1] === "." && src[i + 2] === "." && src[i + 3] === ".") {
      const end = readBalanced(src, i, "{", "}");
      if (end === -1) return { code: "", end: src.length, error: makeError(src, i, "Unclosed JSX spread attribute") };
      const expr = transformJsx(src.slice(i + 4, end));
      if (expr.error) return { code: "", end, error: expr.error };
      propsParts.push(`...(${expr.js})`);
      i = end + 1;
      continue;
    }
    const nameStart = i;
    while (i < src.length && /[A-Za-z0-9_:-]/.test(src[i])) i++;
    const propName = src.slice(nameStart, i);
    if (!propName) return { code: "", end: i, error: makeError(src, i, `Unexpected token in <${tagName}>`) };
    while (i < src.length && /\s/.test(src[i])) i++;
    const key = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(propName) ? propName : JSON.stringify(propName);
    if (src[i] !== "=") {
      propsParts.push(`${key}: true`);
      continue;
    }
    i++;
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src[i] === '"' || src[i] === "'") {
      const end = skipString(src, i);
      propsParts.push(`${key}: ${JSON.stringify(src.slice(i + 1, end - 1))}`);
      i = end;
    } else if (src[i] === "{") {
      const end = readBalanced(src, i, "{", "}");
      if (end === -1) return { code: "", end: src.length, error: makeError(src, i, `Unclosed expression for prop "${propName}"`) };
      const inner = transformJsx(src.slice(i + 1, end));
      if (inner.error) return { code: "", end, error: inner.error };
      propsParts.push(`${key}: (${inner.js})`);
      i = end + 1;
    } else {
      return { code: "", end: i, error: makeError(src, i, `Invalid value for prop "${propName}"`) };
    }
  }

  const propsExpr = propsParts.length ? `{${propsParts.join(", ")}}` : "null";
  if (selfClosing) {
    return { code: `__FISH_H__(${tagExpr}, ${propsExpr})`, end: i };
  }
  const children = parseJsxChildren(src, i, tagName);
  if (children.error) return { code: "", end: children.end, error: children.error };
  const args = children.items.length ? `, ${children.items.join(", ")}` : "";
  return { code: `__FISH_H__(${tagExpr}, ${propsExpr}${args})`, end: children.end };
}

function parseJsxChildren(
  src: string,
  start: number,
  closingTag: string
): { items: string[]; end: number; error?: CodeCompileError } {
  const items: string[] = [];
  let i = start;
  let textBuf = "";
  const flushText = () => {
    if (!textBuf) return;
    const lines = textBuf.split(/\r?\n/);
    const cleaned = lines
      .map((line, idx) => {
        let s = line;
        if (idx > 0) s = s.replace(/^\s+/, "");
        if (idx < lines.length - 1) s = s.replace(/\s+$/, "");
        return s;
      })
      .filter((s) => s.length > 0)
      .join(" ");
    if (cleaned) items.push(JSON.stringify(decodeJsxEntities(cleaned)));
    textBuf = "";
  };

  while (i < src.length) {
    const ch = src[i];
    if (ch === "<") {
      if (src[i + 1] === "/") {
        const closeStart = i + 2;
        const closeEnd = src.indexOf(">", closeStart);
        if (closeEnd === -1) return { items, end: src.length, error: makeError(src, i, "Unclosed closing JSX tag") };
        const foundTag = src.slice(closeStart, closeEnd).trim();
        if (foundTag !== closingTag) {
          return {
            items,
            end: closeEnd,
            error: makeError(src, i, `Mismatched closing tag </${foundTag}> (expected </${closingTag}>)`)
          };
        }
        flushText();
        return { items, end: closeEnd + 1 };
      }
      flushText();
      const child = transformJsxAt(src, i);
      if (child.error) return { items, end: child.end, error: child.error };
      items.push(child.code);
      i = child.end;
      continue;
    }
    if (ch === "{") {
      flushText();
      const end = readBalanced(src, i, "{", "}");
      if (end === -1) return { items, end: src.length, error: makeError(src, i, "Unclosed JSX expression") };
      const rawExpr = src.slice(i + 1, end).trim();
      if (rawExpr && !rawExpr.startsWith("/*")) {
        const transformed = transformJsx(rawExpr);
        if (transformed.error) return { items, end, error: transformed.error };
        if (transformed.js.trim()) items.push(transformed.js.trim());
      }
      i = end + 1;
      continue;
    }
    textBuf += ch;
    i++;
  }
  return {
    items,
    end: src.length,
    error: makeError(src, start, `Unclosed JSX tag <${closingTag || ""}>`)
  };
}

export function transformJsx(src: string): JsxResult {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = skipString(src, i);
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      const end = nl === -1 ? src.length : nl;
      out += src.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const next = end === -1 ? src.length : end + 2;
      out += src.slice(i, next);
      i = next;
      continue;
    }
    if (ch === "<" && looksLikeJsxStart(src, i)) {
      const res = transformJsxAt(src, i);
      if (res.error) return { js: "", error: res.error };
      out += res.code;
      i = res.end;
      continue;
    }
    out += ch;
    i++;
  }
  return { js: out };
}
