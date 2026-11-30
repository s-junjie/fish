function skipStringLiteral(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    i += 1;
    if (ch === '"') return i;
  }
  return i;
}

function nextNonIgnorableIndex(text: string, start: number): number {
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || /\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      if (i < text.length) i += 2;
      continue;
    }
    return i;
  }
  return i;
}

export function relaxJson(text: string): string {
  const parts: string[] = [];
  let last = 0;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      i = skipStringLiteral(text, i);
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      parts.push(text.slice(last, i));
      const start = i;
      i += 2;
      while (i < text.length && text[i] !== "\n") i += 1;
      parts.push(" ".repeat(i - start));
      last = i;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      parts.push(text.slice(last, i));
      const start = i;
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      if (i < text.length) i += 2;
      parts.push(text.slice(start, i).replace(/[^\n]/g, " "));
      last = i;
      continue;
    }
    if (ch === ",") {
      const next = nextNonIgnorableIndex(text, i + 1);
      if (text[next] === "}" || text[next] === "]") {
        parts.push(text.slice(last, i), " ");
        i += 1;
        last = i;
        continue;
      }
    }
    i += 1;
  }

  if (parts.length === 0) return text;
  parts.push(text.slice(last));
  return parts.join("");
}

export function parseLenientJson<T = unknown>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    const relaxed = relaxJson(text);
    if (relaxed === text) throw err;
    return JSON.parse(relaxed) as T;
  }
}
