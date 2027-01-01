import { findTopLevelEquals, isIdentChar, isIdentStart, readBalanced, skipString } from "./ts-scan";

export { maskStringsAndComments, unmaskStringsAndComments } from "./ts-scan";

function isAtStatementStart(text: string): boolean {
  let k = text.length - 1;
  while (k >= 0) {
    const c = text[k];
    if (c === " " || c === "\t" || c === "\r") {
      k--;
      continue;
    }
    if (c === "/" && k > 0 && text[k - 1] === "*") {
      const open = text.lastIndexOf("/*", k - 2);
      k = open === -1 ? -1 : open - 1;
      continue;
    }
    return c === "\n" || c === ";" || c === "{" || c === "}";
  }
  return true;
}

export function stripTsDeclarations(src: string): string {
  let out = src;
  out = out.replace(/^\s*import\s+type\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "");
  out = out.replace(/^\s*export\s+type\s*\{[^}]*\}(?:\s*from\s+["'][^"']+["'])?;?\s*$/gm, "");

  let i = 0;
  let result = "";
  while (i < out.length) {
    const ch = out[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      const end = skipString(out, i);
      result += out.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && out[i + 1] === "/") {
      const nl = out.indexOf("\n", i + 2);
      const end = nl === -1 ? out.length : nl;
      result += out.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "/" && out[i + 1] === "*") {
      const end = out.indexOf("*/", i + 2);
      const next = end === -1 ? out.length : end + 2;
      result += out.slice(i, next);
      i = next;
      continue;
    }
    if (isIdentStart(ch)) {
      const atStmt = isAtStatementStart(result);
      const match = /^((?:export\s+)?)(interface|type)\s+[A-Za-z_$][A-Za-z0-9_$]*/.exec(out.slice(i));
      if (match && atStmt) {
        const kw = match[2];
        let j = i + match[0].length;
        while (j < out.length && /\s/.test(out[j])) j++;
        if (out[j] === "<") {
          const gt = readBalanced(out, j, "<", ">");
          if (gt !== -1) j = gt + 1;
        }
        while (j < out.length && /\s/.test(out[j])) j++;
        if (kw === "interface") {
          while (j < out.length && out[j] !== "{" && out[j] !== ";") j++;
          if (out[j] === "{") {
            const close = readBalanced(out, j, "{", "}");
            i = close === -1 ? out.length : close + 1;
            continue;
          }
        } else if (kw === "type" && out[j] === "=") {
          j++;
          let depth = 0;
          while (j < out.length) {
            const c = out[j];
            if (c === '"' || c === "'" || c === "`") {
              j = skipString(out, j);
              continue;
            }
            if (c === "{" || c === "(" || c === "[") depth++;
            else if (c === "}" || c === ")" || c === "]") depth = Math.max(0, depth - 1);
            else if (depth === 0 && (c === ";" || (c === "\n" && !/^\s*[|&?:]/.test(out.slice(j + 1)) && !/[=<>|&(,]\s*$/.test(out.slice(0, j))))) {
              j += c === ";" ? 1 : 0;
              break;
            }
            j++;
          }
          i = j;
          continue;
        }
      }
    }
    result += ch;
    i++;
  }
  return result;
}

function skipTypeExpr(src: string, start: number, stopAt: "brace" | "arrow"): number {
  let i = start;
  let depth = 0;
  let angleDepth = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "(" || ch === "[" || ch === "{") {
      if (stopAt === "brace" && depth === 0 && angleDepth === 0 && ch === "{" && i > start) {
        const prevNonWs = src.slice(start, i).trimEnd();
        const last = prevNonWs.slice(-1);
        if (prevNonWs.length > 0 && !["|", "&", "(", "<", ",", ":"].includes(last)) {
          return i;
        }
      }
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
    } else if (ch === "<") {
      angleDepth++;
    } else if (ch === ">") {
      if (angleDepth > 0) angleDepth--;
      else if (stopAt === "arrow" && depth === 0 && src[i - 1] === "=") return i - 1;
    } else if (stopAt === "arrow" && depth === 0 && angleDepth === 0 && ch === "=" && src[i + 1] === ">") {
      return i;
    } else if (depth === 0 && angleDepth === 0 && (ch === ";" || ch === "\n")) {
      return -1;
    }
    i++;
  }
  return -1;
}

const GENERIC_CALL_NAMES = new Set([
  "useState", "useRef", "useReducer", "useContext", "createContext",
  "useMemo", "useCallback", "Array", "Set", "Map", "WeakMap", "WeakSet", "Promise"
]);

function stripBalancedCallGenerics(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (isIdentStart(src[i])) {
      let end = i + 1;
      while (end < src.length && isIdentChar(src[end])) end++;
      const word = src.slice(i, end);
      let ws = end;
      while (ws < src.length && /\s/.test(src[ws])) ws++;

      if (src[ws] === "<") {
        let shouldStrip = GENERIC_CALL_NAMES.has(word);
        if (!shouldStrip) {
          const before = out.trimEnd();
          if (/\bfunction(?:\s*\*)?$/.test(before)) shouldStrip = true;
          else if (word === "function" && /\bexport\s+default$/.test(before)) shouldStrip = true;
        }
        if (shouldStrip) {
          const gt = readBalanced(src, ws, "<", ">");
          if (gt !== -1) {
            let after = gt + 1;
            while (after < src.length && /\s/.test(src[after])) after++;
            if (src[after] === "(") {
              out += word;
              i = gt + 1;
              continue;
            }
          }
        }
      }
      out += word;
      i = end;
      continue;
    }
    out += src[i];
    i++;
  }
  return out;
}

const AS_LOWER_TYPES = new Set([
  "const", "string", "number", "boolean", "any", "unknown", "never",
  "object", "null", "undefined", "void", "symbol", "bigint", "typeof"
]);

function canStartAsType(src: string, idx: number): boolean {
  const ch = src[idx];
  if (!ch) return false;
  if (ch === "(" || ch === "{" || ch === "[") return true;
  if (/[A-Z]/.test(ch)) return true;
  if (isIdentStart(ch)) {
    let end = idx + 1;
    while (end < src.length && isIdentChar(src[end])) end++;
    return AS_LOWER_TYPES.has(src.slice(idx, end));
  }
  return false;
}

function skipAsTypeExpr(src: string, start: number): number {
  let i = start;
  while (i < src.length) {
    while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
    const ch = src[i];
    if (!ch) break;
    if (ch === "(") {
      const close = readBalanced(src, i, "(", ")");
      if (close === -1) return start;
      i = close + 1;
    } else if (ch === "{") {
      const close = readBalanced(src, i, "{", "}");
      if (close === -1) return start;
      i = close + 1;
    } else if (ch === "[") {
      const close = readBalanced(src, i, "[", "]");
      if (close === -1) return start;
      i = close + 1;
    } else if (ch === "<") {
      const close = readBalanced(src, i, "<", ">");
      if (close === -1) return start;
      i = close + 1;
    } else if (isIdentStart(ch)) {
      let end = i + 1;
      while (end < src.length && isIdentChar(src[end])) end++;
      const word = src.slice(i, end);
      i = end;
      if (word === "typeof") continue;
      if (word === "const") break;
    } else {
      break;
    }
    while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
    while (src[i] === "[" && src[i + 1] === "]") {
      i += 2;
      while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
    }
    if (src[i] === "<") {
      const close = readBalanced(src, i, "<", ">");
      if (close !== -1) {
        i = close + 1;
        while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
      }
    }
    while (src[i] === "[" && src[i + 1] === "]") {
      i += 2;
      while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
    }
    if (src[i] === ".") {
      i++;
      continue;
    }
    if ((src[i] === "|" && src[i + 1] !== "|") || (src[i] === "&" && src[i + 1] !== "&")) {
      i++;
      continue;
    }
    break;
  }
  return i;
}

function stripAsAssertions(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (isIdentStart(src[i])) {
      let end = i + 1;
      while (end < src.length && isIdentChar(src[end])) end++;
      const word = src.slice(i, end);
      const prevTrim = out.trimEnd();
      const prevCh = prevTrim.slice(-1);
      const atStmt = prevCh === "" || prevCh === ";" || prevCh === "{" || prevCh === "}" || prevCh === "\n";

      if (atStmt && word === "import") {
        let j = end;
        while (j < src.length && src[j] !== ";" && src[j] !== "\n") j++;
        out += src.slice(i, j);
        i = j;
        continue;
      }
      if (atStmt && word === "export") {
        let j = end;
        while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
        if (src[j] === "{") {
          const close = readBalanced(src, j, "{", "}");
          if (close !== -1) {
            let k = close + 1;
            while (k < src.length && src[k] !== ";" && src[k] !== "\n") k++;
            out += src.slice(i, k);
            i = k;
            continue;
          }
        }
      }
      if (word === "as") {
        const precededByValue = /[A-Za-z0-9_$)\]}]/.test(prevCh);
        let j = end;
        while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
        if (precededByValue && canStartAsType(src, j)) {
          const typeEnd = skipAsTypeExpr(src, j);
          if (typeEnd > j) {
            out = out.trimEnd();
            i = typeEnd;
            continue;
          }
        }
      }
      out += word;
      i = end;
      continue;
    }
    out += src[i];
    i++;
  }
  return out;
}

function stripVarTypeAnnotations(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (isIdentStart(src[i])) {
      let end = i + 1;
      while (end < src.length && isIdentChar(src[end])) end++;
      const word = src.slice(i, end);
      const prevChar = i > 0 ? src[i - 1] : "";
      if (
        (word === "const" || word === "let" || word === "var") &&
        prevChar !== "." &&
        !isIdentChar(prevChar)
      ) {
        let j = end;
        while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
        if (j > end && isIdentStart(src[j])) {
          let nameEnd = j + 1;
          while (nameEnd < src.length && isIdentChar(src[nameEnd])) nameEnd++;
          const name = src.slice(j, nameEnd);
          let ws = nameEnd;
          while (ws < src.length && (src[ws] === " " || src[ws] === "\t")) ws++;
          if (src[ws] === ":" && src[ws + 1] !== ":") {
            let depth = 0;
            let k = ws + 1;
            let stop = -1;
            while (k < src.length) {
              const c = src[k];
              if (c === "(" || c === "[" || c === "{" || c === "<") {
                depth++;
              } else if (c === ")" || c === "]" || c === "}" || c === ">") {
                if (c !== ">" || src[k - 1] !== "=") depth = Math.max(0, depth - 1);
              } else if (depth === 0) {
                if (c === "=" && src[k + 1] !== "=" && src[k + 1] !== ">") {
                  stop = k;
                  break;
                }
                if (c === ";" || c === ",") {
                  stop = k;
                  break;
                }
              }
              k++;
            }
            if (stop !== -1) {
              out += `${word} ${name}${src[stop] === "=" ? " " : ""}`;
              i = stop;
              continue;
            }
          }
        }
      }
      out += word;
      i = end;
      continue;
    }
    out += src[i];
    i++;
  }
  return out;
}

export function stripTypeAnnotationsInJs(src: string): string {
  let out = stripBalancedCallGenerics(src);
  out = stripVarTypeAnnotations(out);
  out = stripAsAssertions(out);
  return out;
}

function stripParamTypes(params: string): string {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < params.length; i++) {
    const ch = params[i];
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth++;
    else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") {
      if (ch !== ">" || params[i - 1] !== "=") depth = Math.max(0, depth - 1);
    } else if (ch === "," && depth === 0) {
      parts.push(params.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(params.slice(start));

  return parts
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return "";
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        let d = 0;
        let close = -1;
        for (let i = 0; i < trimmed.length; i++) {
          const c = trimmed[i];
          if (c === "{" || c === "[") d++;
          else if (c === "}" || c === "]") {
            d--;
            if (d === 0) {
              close = i;
              break;
            }
          }
        }
        if (close !== -1) {
          const rest = trimmed.slice(close + 1);
          if (rest.trim().startsWith(":")) {
            const eqIdx = findTopLevelEquals(rest);
            return trimmed.slice(0, close + 1) + (eqIdx !== -1 ? " " + rest.slice(eqIdx) : "");
          }
        }
        return trimmed;
      }
      let d = 0;
      let colon = -1;
      let eq = -1;
      for (let i = 0; i < trimmed.length; i++) {
        const c = trimmed[i];
        if (c === "(" || c === "[" || c === "{" || c === "<") d++;
        else if (c === ")" || c === "]" || c === "}" || c === ">") {
          if (c !== ">" || trimmed[i - 1] !== "=") d = Math.max(0, d - 1);
        } else if (d === 0) {
          if (c === ":" && colon === -1 && eq === -1) colon = i;
          else if (c === "=" && trimmed[i + 1] !== ">" && eq === -1) {
            eq = i;
            break;
          }
        }
      }
      if (colon !== -1) {
        const lhs = trimmed.slice(0, colon).trim().replace(/\?$/, "");
        return eq !== -1 ? `${lhs} ${trimmed.slice(eq)}` : lhs;
      }
      return trimmed.replace(/^([A-Za-z_$][A-Za-z0-9_$]*)\?$/, "$1");
    })
    .join(", ");
}

function canPrecedeArrowParams(prevNonWs: string): boolean {
  return !prevNonWs || "=([{,;?:!&|+-*/%^~>".includes(prevNonWs);
}

export function stripFunctionAndArrowAnnotations(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    if (src[i] === "(") {
      const close = readBalanced(src, i, "(", ")");
      if (close !== -1) {
        const beforeTrim = out.trimEnd();
        const isFnHeader = /\bfunction(?:\s*\*)?(?:\s+[A-Za-z_$][A-Za-z0-9_$]*)?$/.test(beforeTrim);
        let after = close + 1;
        while (after < src.length && /\s/.test(src[after])) after++;

        if (isFnHeader) {
          const inner = src.slice(i + 1, close);
          const cleaned = inner.includes(":") || inner.includes("?") ? stripParamTypes(inner) : inner;
          out += `(${cleaned})`;
          if (src[after] === ":") {
            let typeStart = after + 1;
            while (typeStart < src.length && /\s/.test(src[typeStart])) typeStart++;
            const braceIdx = skipTypeExpr(src, typeStart, "brace");
            if (braceIdx !== -1) {
              out += " ";
              i = braceIdx;
              continue;
            }
          }
          i = close + 1;
          continue;
        }

        const prevChar = beforeTrim.slice(-1);
        const isAsyncPrefix = /\basync$/.test(beforeTrim);
        if (canPrecedeArrowParams(prevChar) || isAsyncPrefix) {
          let arrowPos = -1;
          let retEnd = -1;
          if (src[after] === "=" && src[after + 1] === ">") {
            arrowPos = after;
          } else if (src[after] === ":") {
            let typeStart = after + 1;
            while (typeStart < src.length && /\s/.test(src[typeStart])) typeStart++;
            const foundArrow = skipTypeExpr(src, typeStart, "arrow");
            if (foundArrow !== -1) {
              arrowPos = foundArrow;
              retEnd = foundArrow;
            }
          }
          if (arrowPos !== -1) {
            const inner = src.slice(i + 1, close);
            const cleaned = inner.includes(":") || inner.includes("?") ? stripParamTypes(inner) : inner;
            out += `(${cleaned})`;
            if (retEnd !== -1) {
              out += " ";
              i = retEnd;
            } else {
              i = close + 1;
            }
            continue;
          }
        }
      }
    }
    out += src[i];
    i++;
  }
  return out;
}
