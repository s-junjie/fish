import type { CodeCompileError } from "./types";

function lineColAt(src: string, idx: number): { line: number; column: number } {
  let line = 1;
  let col = 1;
  for (let i = 0; i < idx && i < src.length; i++) {
    if (src[i] === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, column: col };
}

export function makeError(src: string, idx: number, message: string): CodeCompileError {
  const { line, column } = lineColAt(src, Math.max(0, idx));
  return { message, line, column };
}

export function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

export function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

export function readBalanced(src: string, start: number, open: string, close: string): number {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(src, i);
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 ? src.length : nl + 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

export function skipString(src: string, start: number): number {
  const q = src[start];
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (q === "`" && ch === "$" && src[i + 1] === "{") {
      const end = readBalanced(src, i + 1, "{", "}");
      i = end === -1 ? src.length : end + 1;
      continue;
    }
    if (ch === q) return i + 1;
    i++;
  }
  return src.length;
}

export function maskStringsAndComments(src: string): { masked: string; tokens: string[] } {
  const tokens: string[] = [];
  const push = (raw: string): string => {
    const idx = tokens.length;
    tokens.push(raw);
    return `__FISH_LIT_${idx}__`;
  };
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(src, i);
      out += push(src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      let chunkStart = i;
      while (j < src.length) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === "$" && src[j + 1] === "{") {
          out += push(src.slice(chunkStart, j + 2));
          const exprEnd = readBalanced(src, j + 1, "{", "}");
          if (exprEnd === -1) {
            out += src.slice(j + 2);
            i = src.length;
            chunkStart = -1;
            break;
          }
          const inner = maskStringsAndComments(src.slice(j + 2, exprEnd));
          const offset = tokens.length;
          for (const tok of inner.tokens) tokens.push(tok);
          out += inner.masked.replace(/__FISH_LIT_(\d+)__/g, (_, n: string) => `__FISH_LIT_${offset + Number(n)}__`);
          chunkStart = exprEnd;
          j = exprEnd + 1;
          continue;
        }
        if (src[j] === "`") {
          out += push(src.slice(chunkStart, j + 1));
          i = j + 1;
          chunkStart = -1;
          break;
        }
        j++;
      }
      if (chunkStart !== -1 && i < src.length) {
        out += push(src.slice(chunkStart));
        i = src.length;
      }
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      const end = nl === -1 ? src.length : nl;
      out += push(src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const next = end === -1 ? src.length : end + 2;
      out += push(src.slice(i, next));
      i = next;
      continue;
    }
    out += ch;
    i++;
  }
  return { masked: out, tokens };
}

export function unmaskStringsAndComments(src: string, tokens: readonly string[]): string {
  return src.replace(/__FISH_LIT_(\d+)__/g, (_, idx: string) => tokens[Number(idx)] ?? "");
}

export function findTopLevelEquals(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "<") depth++;
    else if (c === ">") {
      if (text[i - 1] !== "=") depth = Math.max(0, depth - 1);
    } else if (depth === 0 && c === "=" && text[i + 1] !== ">") {
      return i;
    }
  }
  return -1;
}
