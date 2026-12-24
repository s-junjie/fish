export type TokenKind = "ident" | "string" | "symbol" | "eof";

export interface DslToken {
  kind: TokenKind;
  value: string;
  line: number;
  start: number;
  end: number;
}

export function stripDslComments(input: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < input.length) {
    const ch = input[i];
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < input.length) {
        out += input[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        if (input[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

export function skipWhitespace(text: string, pos: number): number {
  let i = pos;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

export function readQuotedString(text: string, pos: number): { value: string; end: number } | null {
  const quote = text[pos];
  if (quote !== '"' && quote !== "'") return null;
  let i = pos + 1;
  let value = "";
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === "n") value += "\n";
      else if (next === "r") value += "\r";
      else if (next === "t") value += "\t";
      else value += next;
      i += 2;
      continue;
    }
    if (ch === quote) return { value, end: i + 1 };
    value += ch;
    i += 1;
  }
  return null;
}

export function readSelectorId(text: string, pos: number, allowAtAlias = false): { id: string; end: number } | null {
  const lead = text[pos];
  if (lead !== "#" && !(allowAtAlias && lead === "@")) return null;
  const next = text[pos + 1];
  if (next === '"' || next === "'") {
    const q = readQuotedString(text, pos + 1);
    return q ? { id: q.value, end: q.end } : null;
  }
  let i = pos + 1;
  while (i < text.length && /[A-Za-z0-9_$:-]/.test(text[i])) i += 1;
  if (i === pos + 1) return null;
  return { id: text.slice(pos + 1, i), end: i };
}

export function splitCommaListOutsideQuotes(input: string): string[] {
  const out: string[] = [];
  let buf = "";
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      buf += ch;
      if (ch === "\\" && i + 1 < input.length) {
        buf += input[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")" && depth > 0) depth -= 1;
    if (ch === "," && depth === 0) {
      const part = buf.trim();
      if (part) out.push(part);
      buf = "";
      continue;
    }
    buf += ch;
  }
  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

export function scanBlockBody(text: string, openBracePos: number): { body: string; end: number; closed: boolean } {
  let i = openBracePos + 1;
  let depth = 1;
  let quote: string | null = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { body: text.slice(openBracePos + 1, i), end: i + 1, closed: true };
      }
    }
    i += 1;
  }
  return { body: text.slice(openBracePos + 1), end: text.length, closed: false };
}

export function splitDeclarations(body: string, baseLine: number): Array<{ text: string; line: number }> {
  const out: Array<{ text: string; line: number }> = [];
  let buf = "";
  let quote: string | null = null;
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let line = baseLine;
  let declLine = baseLine;

  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) out.push({ text: trimmed, line: declLine });
    buf = "";
  };

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      if (buf.length === 0) declLine = line;
      buf += ch;
      if (ch === "\\" && i + 1 < body.length) {
        if (body[i + 1] === "\n") line += 1;
        buf += body[i + 1];
        i += 1;
        continue;
      }
      if (ch === "\n") line += 1;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (buf.trim().length === 0) declLine = line;
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "(") {
      if (buf.trim().length === 0) declLine = line;
      parenDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth -= 1;
      buf += ch;
      continue;
    }
    if (ch === "{" || ch === "[") {
      if (buf.trim().length === 0) declLine = line;
      if (ch === "{") braceDepth += 1;
      else bracketDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (ch === "}" && braceDepth > 0) braceDepth -= 1;
      if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
      buf += ch;
      if (ch === "}" && braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
        const trimmedStart = buf.trimStart();
        const openIdx = trimmedStart.indexOf("{");
        if (trimmedStart.startsWith("override ") && openIdx > 0 && !trimmedStart.slice(0, openIdx).includes(":")) {
          flush();
        }
      }
      continue;
    }
    if (ch === ";" && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
      flush();
      continue;
    }
    if (ch === "\n") {
      if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) {
        if (buf.trimEnd().endsWith(":")) {
          let nextIdx = i + 1;
          while (nextIdx < body.length && /\s/.test(body[nextIdx])) nextIdx += 1;
          if (body[nextIdx] === "[" || body[nextIdx] === "{") {
            line += 1;
            buf += " ";
            continue;
          }
        }
        flush();
        line += 1;
        declLine = line;
        continue;
      }
      line += 1;
      buf += braceDepth > 0 && parenDepth === 0 && bracketDepth === 0 ? "\n" : " ";
      continue;
    }
    if (buf.trim().length === 0 && !/\s/.test(ch)) declLine = line;
    buf += ch;
  }
  flush();
  return out;
}

export function unquote(raw: string): string {
  const t = raw.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    const parsed = readQuotedString(t, 0);
    if (parsed && parsed.end === t.length) return parsed.value;
  }
  return t;
}

export function parseSelectorToken(raw: string): string | null {
  const t = raw.trim();
  const parsed = readSelectorId(t, 0, true);
  return parsed && parsed.end === t.length ? parsed.id : null;
}

export function splitSelectorPseudo(raw: string): { id: string; pseudoState?: "hover" | "pressed" } | null {
  const t = raw.trim();
  if (!t) return null;
  const lead = t[0];
  if (lead !== "#" && lead !== "@") return null;
  const next = t[1];
  if (next === '"' || next === "'") {
    const q = readQuotedString(t, 1);
    if (!q) return null;
    const suffix = t.slice(q.end).toLowerCase();
    if (suffix === "") return { id: q.value };
    if (suffix === ":hover") return { id: q.value, pseudoState: "hover" };
    if (suffix === ":active") return { id: q.value, pseudoState: "pressed" };
    return null;
  }
  const parsed = readSelectorId(t, 0, true);
  if (!parsed || parsed.end !== t.length) return null;
  const lower = parsed.id.toLowerCase();
  if (lower.endsWith(":hover") && parsed.id.length > ":hover".length) {
    return { id: parsed.id.slice(0, -":hover".length), pseudoState: "hover" };
  }
  if (lower.endsWith(":active") && parsed.id.length > ":active".length) {
    return { id: parsed.id.slice(0, -":active".length), pseudoState: "pressed" };
  }
  return { id: parsed.id };
}

