import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const EFFECT_CALL = /\b(useEffect|useLayoutEffect|useSignalEffect|effect)\s*\(/g;
export const EFFECT_NAMES = new Set(["useEffect", "useLayoutEffect", "useSignalEffect", "effect"]);

function skipString(source, i) {
  const quote = source[i];
  const n = source.length;
  let j = i + 1;
  while (j < n) {
    if (source[j] === "\\") {
      j += 2;
      continue;
    }
    if (source[j] === quote) return j + 1;
    j += 1;
  }
  return n;
}

function skipRegex(source, i) {
  const n = source.length;
  let inClass = false;
  let j = i + 1;
  while (j < n) {
    const c = source[j];
    if (c === "\n" || c === "\r") return -1;
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) {
      j += 1;
      while (j < n && /[A-Za-z]/.test(source[j])) j += 1;
      return j;
    }
    j += 1;
  }
  return -1;
}

export function stripNonCode(source) {
  const n = source.length;
  let out = "";
  let i = 0;
  let last = "other";
  while (i < n) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i += 1;
      out += " ";
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i = Math.min(n, i + 2);
      out += " ";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const end = skipString(source, i);
      out += '""';
      i = end;
      last = "value";
      continue;
    }
    if (c === "/" && last !== "value") {
      const end = skipRegex(source, i);
      if (end > i) {
        out += '""';
        i = end;
        last = "value";
        continue;
      }
    }
    if (/[A-Za-z0-9_$]/.test(c)) {
      const start = i;
      while (i < n && /[A-Za-z0-9_$]/.test(source[i])) i += 1;
      const word = source.slice(start, i);
      out += word;
      last = word === "return" || word === "throw" || word === "case" ? "other" : "value";
      continue;
    }
    out += c;
    last = /[)\]}]/.test(c) ? "value" : "other";
    i += 1;
  }
  return out;
}

export function scanEffects(source) {
  const code = stripNonCode(source);
  const counts = { useEffect: 0, useLayoutEffect: 0, useSignalEffect: 0, effect: 0 };
  for (const match of code.matchAll(EFFECT_CALL)) {
    const name = match[1];
    if (name === "effect") {
      const before = code.slice(Math.max(0, match.index - 12), match.index);
      if (/[.$\w]/.test(before.slice(-1)) && !/\.$/.test(before)) continue;
    }
    counts[name] += 1;
  }
  const imports = [];
  const importBlock = /\bimport\s*(?:type\s*)?\{([^}]*)\}\s*from\s*""/g;
  for (const match of code.matchAll(importBlock)) {
    const specifiers = match[1].split(",").map((s) => s.trim()).filter(Boolean);
    for (const spec of specifiers) {
      const imported = spec.split(/\s+as\s+/)[0];
      if (EFFECT_NAMES.has(imported)) imports.push(imported);
    }
  }
  return { counts, imports };
}

export const SCANNED_EXTENSIONS = new Set([".ts", ".tsx"]);
export const SKIPPED_DIRS = new Set(["node_modules", "dist", "dist-plugins", "coverage"]);

export function sourceFiles(root, dir = "src") {
  const files = [];
  const walk = (abs, rel) => {
    for (const name of readdirSync(abs)) {
      const childAbs = path.join(abs, name);
      const childRel = `${rel}/${name}`;
      const stat = statSync(childAbs);
      if (stat.isDirectory()) {
        if (SKIPPED_DIRS.has(name)) continue;
        walk(childAbs, childRel);
        continue;
      }
      if (SCANNED_EXTENSIONS.has(path.extname(name))) files.push({ abs: childAbs, rel: childRel });
    }
  };
  walk(path.resolve(root, dir), dir);
  return files.sort((a, b) => a.rel.localeCompare(b.rel));
}

export function scanRepository(root = process.cwd()) {
  const effect = {};
  const layout = {};
  const imports = {};
  for (const { abs, rel } of sourceFiles(root)) {
    const { counts, imports: names } = scanEffects(readFileSync(abs, "utf8"));
    const total = counts.useEffect + counts.useSignalEffect + counts.effect;
    if (total > 0) effect[rel] = total;
    if (counts.useLayoutEffect > 0) layout[rel] = counts.useLayoutEffect;
    if (names.length > 0) imports[rel] = names;
  }
  return { effect, layout, imports };
}

if (process.argv[1] && process.argv[1].endsWith("effect-scan.mjs")) {
  const { effect, layout, imports } = scanRepository();
  const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
  console.log(`effect files: ${Object.keys(effect).length}, calls: ${sum(effect)}`);
  console.log(`layout files: ${Object.keys(layout).length}, calls: ${sum(layout)}`);
  console.log(`import sites: ${Object.keys(imports).length}`);
}
