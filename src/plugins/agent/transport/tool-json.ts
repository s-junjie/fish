import { parseLenientJson } from "../../_host";

function stripMarkdownJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const m = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  return m ? m[1].trim() : trimmed;
}

function isBracketValid(text: string): boolean {
  try {
    parseLenientJson(text);
    return true;
  } catch {
    return false;
  }
}

function repairWithStackEdits(text: string, maxEdits = 2): string | null {
  const tryEdits = (src: string, editsLeft: number): string | null => {
    const stack: Array<"{" | "["> = [];
    let inString = false;
    let escape = false;
    for (let i = 0; i < src.length; i += 1) {
      const ch = src[i];
      if (inString) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{" || ch === "[") {
        stack.push(ch);
        continue;
      }
      if (ch === "}" || ch === "]") {
        const expected = ch === "}" ? "{" : "[";
        if (stack.length > 0 && stack[stack.length - 1] === expected) {
          stack.pop();
          continue;
        }
        if (editsLeft <= 0) return null;
        const needed = stack.length > 0 ? (stack[stack.length - 1] === "{" ? "}" : "]") : null;
        if (needed && i + 1 < src.length && src[i + 1] === needed) {
          const swapped = `${src.slice(0, i)}${needed}${ch}${src.slice(i + 2)}`;
          if (isBracketValid(swapped)) return swapped;
          const deeper = tryEdits(swapped, editsLeft - 1);
          if (deeper) return deeper;
        }
        if (needed) {
          const inserted = `${src.slice(0, i)}${needed}${src.slice(i)}`;
          if (isBracketValid(inserted)) return inserted;
          const deeper = tryEdits(inserted, editsLeft - 1);
          if (deeper) return deeper;
        }
        return null;
      }
      if (editsLeft > 0 && ch === "," && stack.length > 0) {
        const nextNonWs = src.slice(i + 1).search(/\S/);
        const after = nextNonWs >= 0 ? src[i + 1 + nextNonWs] : "";
        if (after === "}" || after === "]") {
          const expected = after === "}" ? "{" : "[";
          if (stack[stack.length - 1] !== expected) {
            const closer = stack[stack.length - 1] === "{" ? "}" : "]";
            const fixed = `${src.slice(0, i)}${closer}${src.slice(i)}`;
            if (isBracketValid(fixed)) return fixed;
          }
        }
      }
    }
    if (!inString && stack.length > 0 && stack.length <= editsLeft) {
      let suffix = "";
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        suffix += stack[i] === "{" ? "}" : "]";
      }
      const fixed = `${src}${suffix}`;
      if (isBracketValid(fixed)) return fixed;
    }
    return null;
  };
  return tryEdits(text, maxEdits);
}

function repairJsonBrackets(text: string): string | null {
  const stackEdits = repairWithStackEdits(text, 2);
  if (stackEdits) return stackEdits;

  const stack: Array<"{" | "["> = [];
  let inString = false;
  let escape = false;
  const skip = new Set<number>();

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch);
      continue;
    }
    if (ch === "}" || ch === "]") {
      const expected = ch === "}" ? "{" : "[";
      if (stack.length > 0 && stack[stack.length - 1] === expected) {
        stack.pop();
        continue;
      }
      skip.add(i);
    }
  }

  if (inString || stack.length > 0 || skip.size === 0 || skip.size > 3) return null;

  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    if (!skip.has(i)) out += text[i];
  }
  return out;
}

export function formatJsonErrorContext(raw: string, message: string): string {
  const posMatch = /\bposition\s+(\d+)\b/i.exec(message);
  if (!posMatch) return message;
  const pos = Number(posMatch[1]);
  if (!Number.isFinite(pos) || pos < 0 || pos > raw.length) return message;
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, " ");
  const before = clean(raw.slice(Math.max(0, pos - 48), pos));
  const at = pos < raw.length ? clean(raw[pos]) : "EOF";
  const after = clean(raw.slice(pos + 1, Math.min(raw.length, pos + 49)));
  return `${message} near "...${before}>>>${at}<<<${after}..."`;
}

export function parseLenientToolJson(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const text = stripMarkdownJsonFence(raw);
  try {
    return { ok: true, value: parseLenientJson(text) };
  } catch (firstErr) {
    const repaired = repairJsonBrackets(text);
    if (repaired) {
      try {
        return { ok: true, value: parseLenientJson(repaired) };
      } catch {
      }
    }
    const msg = firstErr instanceof Error ? firstErr.message : "Invalid JSON";
    return { ok: false, error: formatJsonErrorContext(text, msg) };
  }
}
