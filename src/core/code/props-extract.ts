import type { CodePropDef } from "../dsl/types";
import { CODE_CHOICE_MAX } from "./types";

export const BUILTIN_CODE_IMPORTS = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "fish:react",
  "figma:react"
]);

export function extractBareImports(source: string): string[] {
  const found = new Set<string>();
  const re = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const spec = m[1].trim();
    if (!spec) continue;
    if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("http://") || spec.startsWith("https://")) continue;
    if (BUILTIN_CODE_IMPORTS.has(spec)) continue;
    found.add(spec);
  }
  return [...found];
}

export function extractUrlImports(source: string): string[] {
  const found = new Set<string>();
  const re = /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["'](https?:\/\/[^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const spec = m[1].trim();
    if (spec) found.add(spec);
  }
  return [...found];
}

export function extractExternalHtmlResources(source: string): string[] {
  const hosts = new Set<string>();
  const re = /<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    try {
      const host = new URL(m[1]).host;
      if (host) hosts.add(host);
    } catch {
    }
  }
  return [...hosts];
}

export function extractHtmlProps(source: string): CodePropDef[] {
  const m = /<script\b[^>]*\bdata-fish-props\b[^>]*>([\s\S]*?)<\/script>/i.exec(source);
  if (!m) return [];
  try {
    const raw = JSON.parse(m[1].trim());
    if (!Array.isArray(raw)) return [];
    const out: CodePropDef[] = [];
    for (const item of raw) {
      const def = coercePropDef(item);
      if (def) out.push(def);
    }
    return out;
  } catch {
    return [];
  }
}

export function extractHtmlTitle(source: string): string | undefined {
  const m = /<title[^>]*>([^<]+)<\/title>/i.exec(source);
  const title = m?.[1]?.trim();
  return title || undefined;
}

function coercePropDef(raw: unknown, fallbackName?: string): CodePropDef | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : fallbackName ?? "";
  if (!name || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return null;
  const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : undefined;
  const kind = (obj.kind ?? obj.type) as string | undefined;
  const rawDefault = "default" in obj ? obj.default : obj.defaultValue;

  if (kind === "string") {
    return {
      name,
      ...(label ? { label } : {}),
      kind: "string",
      default: typeof rawDefault === "string" ? rawDefault : String(rawDefault ?? ""),
      ...(obj.multiline === true ? { multiline: true } : {})
    };
  }
  if (kind === "number") {
    const num = typeof rawDefault === "number" ? rawDefault : Number(rawDefault);
    if (!Number.isFinite(num)) return null;
    const min = typeof obj.min === "number" && Number.isFinite(obj.min) ? obj.min : undefined;
    const max = typeof obj.max === "number" && Number.isFinite(obj.max) ? obj.max : undefined;
    const step = typeof obj.step === "number" && Number.isFinite(obj.step) && obj.step > 0 ? obj.step : undefined;
    return {
      name,
      ...(label ? { label } : {}),
      kind: "number",
      default: num,
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      ...(step !== undefined ? { step } : {})
    };
  }
  if (kind === "boolean") {
    if (typeof rawDefault !== "boolean") return null;
    return { name, ...(label ? { label } : {}), kind: "boolean", default: rawDefault };
  }
  if (kind === "color") {
    const def = typeof rawDefault === "string" && rawDefault.trim() ? rawDefault.trim() : "#E8A33D";
    return { name, ...(label ? { label } : {}), kind: "color", default: def };
  }
  if (kind === "choice" || kind === "enum") {
    const opts = Array.isArray(obj.options)
      ? obj.options.filter((o): o is string => typeof o === "string" && o.length > 0).slice(0, CODE_CHOICE_MAX)
      : [];
    if (opts.length === 0) return null;
    const def = typeof rawDefault === "string" && opts.includes(rawDefault) ? rawDefault : opts[0];
    return { name, ...(label ? { label } : {}), kind: "choice", options: opts, default: def };
  }
  return null;
}

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseObjectLiteral(raw: string): Record<string, unknown> | null {
  const src = raw.trim();
  if (!src.startsWith("{") || !src.endsWith("}")) return null;
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      let val = "";
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\" && j + 1 < src.length) {
          const next = src[j + 1];
          if (next === "'") val += "'";
          else if (next === '"') val += '"';
          else if (next === "\\") val += "\\";
          else if (next === "n") val += "\n";
          else if (next === "r") val += "\r";
          else if (next === "t") val += "\t";
          else val += next;
          j += 2;
          continue;
        }
        val += src[j];
        j++;
      }
      out += JSON.stringify(val);
      i = j < src.length ? j + 1 : j;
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
    if (/[A-Za-z_$]/.test(ch)) {
      const prev = out.trimEnd().slice(-1);
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j++;
      const word = src.slice(i, j);
      let ws = j;
      while (ws < src.length && /\s/.test(src[ws])) ws++;
      if ((prev === "{" || prev === ",") && src[ws] === ":") {
        out += JSON.stringify(word);
        i = j;
        continue;
      }
      out += word;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  try {
    const parsed = JSON.parse(out.replace(/,\s*([}\]])/g, "$1"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function extractDefineProperties(source: string): CodePropDef[] {
  const patterns = [
    /\bdefineProperties\s*\(\s*[^,]+,\s*\{/g,
    /(?:export\s+)?(?:const|let|var)\s+defineProperties(?:\s*:[^=]+)?\s*=\s*\{/g,
    /[A-Za-z_$][A-Za-z0-9_$]*\.defineProperties\s*=\s*\{/g
  ];
  for (const re of patterns) {
    const match = re.exec(source);
    if (!match) continue;
    const openIdx = match.index + match[0].length - 1;
    const closeIdx = findMatchingBrace(source, openIdx);
    if (closeIdx === -1) continue;
    const body = source.slice(openIdx, closeIdx + 1);
    const parsed = parseObjectLiteral(body);
    if (!parsed) continue;
    const out: CodePropDef[] = [];
    for (const [key, val] of Object.entries(parsed)) {
      const def = coercePropDef(val, key);
      if (def) out.push(def);
    }
    if (out.length > 0) return out;
  }
  return [];
}
