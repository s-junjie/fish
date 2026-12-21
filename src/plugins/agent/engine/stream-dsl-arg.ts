export interface StreamingDslArg {
  dsl: string;
  pageId?: string;
  closed: boolean;
}

export interface SalvagedDslArg {
  dsl: string;
  pageId?: string;
  truncated: boolean;
}

export interface RawDslScanResult {
  count: number;
  lastCompleteEnd: number;
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function readJsonStringPartial(
  input: string,
  startQuoteIdx: number
): { value: string; closed: boolean; endIdx: number } {
  let out = "";
  let i = startQuoteIdx + 1;
  while (i < input.length) {
    const ch = input[i];
    if (ch === '"') {
      return { value: out, closed: true, endIdx: i + 1 };
    }
    if (ch === "\\") {
      if (i + 1 >= input.length) {
        return { value: out, closed: false, endIdx: i };
      }
      const esc = input[i + 1];
      if (esc === "u") {
        if (i + 6 > input.length) {
          return { value: out, closed: false, endIdx: i };
        }
        const hex = input.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          return { value: out, closed: false, endIdx: i };
        }
        out += String.fromCharCode(Number.parseInt(hex, 16));
        i += 6;
        continue;
      }
      switch (esc) {
        case '"': out += '"'; break;
        case "\\": out += "\\"; break;
        case "/": out += "/"; break;
        case "b": out += "\b"; break;
        case "f": out += "\f"; break;
        case "n": out += "\n"; break;
        case "r": out += "\r"; break;
        case "t": out += "\t"; break;
        default: out += esc; break;
      }
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return { value: out, closed: false, endIdx: input.length };
}

function skipWs(input: string, i: number): number {
  while (i < input.length && isWhitespace(input[i])) i += 1;
  return i;
}

function skipJsonValue(input: string, start: number): number {
  let i = skipWs(input, start);
  if (i >= input.length) return input.length;
  const ch = input[i];
  if (ch === '"') return readJsonStringPartial(input, i).endIdx;
  if (ch === "{" || ch === "[") {
    let depth = 0;
    while (i < input.length) {
      const c = input[i];
      if (c === '"') {
        const str = readJsonStringPartial(input, i);
        i = str.endIdx;
        if (!str.closed) return input.length;
        continue;
      }
      if (c === "{" || c === "[") depth += 1;
      else if (c === "}" || c === "]") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    return input.length;
  }
  while (i < input.length && input[i] !== "," && input[i] !== "}" && input[i] !== "]" && !isWhitespace(input[i])) {
    i += 1;
  }
  return i;
}

export function extractStreamingDslArg(argsBuffer: string): StreamingDslArg | null {
  if (!argsBuffer) return null;
  let i = skipWs(argsBuffer, 0);
  if (i >= argsBuffer.length || argsBuffer[i] !== "{") return null;
  i += 1;

  let dsl: string | undefined;
  let dslClosed = false;
  let pageId: string | undefined;

  while (i < argsBuffer.length) {
    i = skipWs(argsBuffer, i);
    if (i >= argsBuffer.length || argsBuffer[i] === "}") break;
    if (argsBuffer[i] === ",") {
      i += 1;
      continue;
    }
    if (argsBuffer[i] !== '"') break;
    const key = readJsonStringPartial(argsBuffer, i);
    if (!key.closed) break;
    i = skipWs(argsBuffer, key.endIdx);
    if (i >= argsBuffer.length || argsBuffer[i] !== ":") break;
    i = skipWs(argsBuffer, i + 1);
    if (i >= argsBuffer.length) break;

    if (key.value === "dsl" && argsBuffer[i] === '"') {
      const val = readJsonStringPartial(argsBuffer, i);
      dsl = val.value;
      dslClosed = val.closed;
      i = val.endIdx;
      if (!val.closed) break;
      continue;
    }
    if (key.value === "pageId" && argsBuffer[i] === '"') {
      const val = readJsonStringPartial(argsBuffer, i);
      if (val.closed && val.value.trim()) pageId = val.value.trim();
      i = val.endIdx;
      if (!val.closed) break;
      continue;
    }
    i = skipJsonValue(argsBuffer, i);
  }

  if (dsl === undefined) return null;
  return {
    dsl,
    ...(pageId ? { pageId } : {}),
    closed: dslClosed
  };
}

export function scanRawDslBlocks(source: string): RawDslScanResult {
  let braceDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  let count = 0;
  let lastCompleteEnd = 0;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = i + 1 < source.length ? source[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{") {
      braceDepth += 1;
    } else if (ch === "}") {
      if (braceDepth > 0) braceDepth -= 1;
      if (braceDepth === 0 && bracketDepth === 0) {
        count += 1;
        lastCompleteEnd = i + 1;
      }
    } else if (ch === "[" && braceDepth === 0) {
      bracketDepth += 1;
    } else if (ch === "]" && braceDepth === 0) {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === ";" && braceDepth === 0 && bracketDepth === 0) {
      count += 1;
      lastCompleteEnd = i + 1;
    }
  }

  return { count, lastCompleteEnd };
}

export function salvageTruncatedDslFromRaw(rawArgs: string): SalvagedDslArg | null {
  const extracted = extractStreamingDslArg(rawArgs);
  if (!extracted || !extracted.dsl.trim()) return null;
  if (extracted.closed) {
    return {
      dsl: extracted.dsl,
      ...(extracted.pageId ? { pageId: extracted.pageId } : {}),
      truncated: false
    };
  }
  const { lastCompleteEnd } = scanRawDslBlocks(extracted.dsl);
  if (lastCompleteEnd <= 0) return null;
  const salvaged = extracted.dsl.slice(0, lastCompleteEnd).trim();
  if (!salvaged) return null;
  return {
    dsl: salvaged,
    ...(extracted.pageId ? { pageId: extracted.pageId } : {}),
    truncated: true
  };
}
