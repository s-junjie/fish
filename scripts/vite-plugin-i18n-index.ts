import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";
import { en } from "../src/i18n/en";
import { flattenDictionary } from "../src/i18n/flatten";
import { analyzeSource, expandPrefixes } from "./i18n-keys";

const VIRTUAL_ID = "virtual:fish-i18n-table";
const RESOLVED_ID = "\0" + VIRTUAL_ID;
const KEY_SEPARATOR = "\u0001";

const IMPORTS_T = /\bimport\s*\{[^}]*\bt\b[^}]*\}\s*from\s*["'][^"']*i18n["']/;

export interface I18nTable {
  keys: Map<string, number>;
  values: string[];
  slots: Map<string, number>;
}

export interface I18nScan {
  table: I18nTable;
  orphans: string[];
  unknown: string[];
  checked: number;
}

export function encodeKeys(keys: Map<string, number>): string {
  let previous = "";
  let lastSlot = 0;
  return [...keys.entries()]
    .sort((a, b) => a[1] - b[1])
    .map(([key, slot]) => {
      let shared = 0;
      while (shared < key.length && shared < previous.length && key[shared] === previous[shared]) {
        shared++;
      }
      const entry = `${(slot - lastSlot).toString(36)}|${shared.toString(36)}|${key.slice(shared)}`;
      previous = key;
      lastSlot = slot;
      return entry;
    })
    .join(KEY_SEPARATOR);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "i18n" ? [] : sourceFiles(file);
    return /\.(ts|tsx)$/.test(entry.name) ? [file] : [];
  });
}

const scans = new Map<string, Promise<I18nScan>>();

export function scanI18n(sourceDir: string): Promise<I18nScan> {
  const cached = scans.get(sourceDir);
  if (cached) return cached;
  const scan = readSourceTree(sourceDir);
  scans.set(sourceDir, scan);
  return scan;
}

async function readSourceTree(sourceDir: string): Promise<I18nScan> {
  const { keys: allKeys, values: allValues } = flattenDictionary(en as unknown as Record<string, unknown>);
  const valueAt = new Map(allKeys.map((key, index) => [key, allValues[index]]));
  const known = new Set(allKeys);

  const literals = new Set<string>();
  const prefixes = new Set<string>();
  const deferred = new Set<string>();

  const sources = await Promise.all(
    sourceFiles(sourceDir).map(async (file) => ({ file, code: await readFile(file, "utf-8") }))
  );

  let checked = 0;
  const unknown: string[] = [];
  for (const { file, code } of sources) {
    const analysis = analyzeSource(code, (key) => known.has(key));
    checked += analysis.calls.reduce((count, call) => count + call.literals.length, 0);
    for (const key of analysis.unknown) unknown.push(`${path.relative(process.cwd(), file)}: ${key}`);
    const inlinedHere = new Set<number>();
    if (IMPORTS_T.test(code)) {
      for (const call of analysis.calls) {
        if (call.rewriteable) for (const literal of call.literals) inlinedHere.add(literal.start);
      }
    }
    for (const literal of analysis.literals) {
      literals.add(literal.key);
      if (!inlinedHere.has(literal.start)) deferred.add(literal.key);
    }
    for (const prefix of analysis.prefixes) prefixes.add(prefix);
  }

  const runtimeKeys = expandPrefixes(prefixes, known);
  const reachable = new Set([...literals, ...runtimeKeys]);
  const sorted = [...reachable].sort();
  const slots = new Map(sorted.map((key, slot) => [key, slot]));

  const keys = new Map<string, number>();
  for (const key of sorted) {
    if (runtimeKeys.has(key) || deferred.has(key)) keys.set(key, slots.get(key)!);
  }

  return {
    table: { keys, values: sorted.map((key) => valueAt.get(key)!), slots },
    orphans: allKeys.filter((key) => !reachable.has(key)).sort(),
    unknown,
    checked
  };
}

export function i18nIndexPlugin(): Plugin {
  const { keys: allKeys, values: allValues } = flattenDictionary(en as unknown as Record<string, unknown>);
  const sortedAll = [...allKeys].sort();
  const valueAt = new Map(allKeys.map((key, index) => [key, allValues[index]]));
  let rewrite = false;
  let sourceDir = "";
  let shipped: Promise<I18nTable> | null = null;

  function fullTable(): I18nTable {
    const slots = new Map(sortedAll.map((key, slot) => [key, slot]));
    return { keys: slots, values: sortedAll.map((key) => valueAt.get(key)!), slots };
  }

  function shippedTable(): Promise<I18nTable> {
    shipped ??= scanI18n(sourceDir).then((scan) => scan.table);
    return shipped;
  }

  return {
    name: "fish-i18n-index",
    enforce: "pre" as const,
    configResolved(config) {
      rewrite = config.command === "build";
      sourceDir = path.resolve(config.root, "src");
    },
    resolveId(id: string) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    async load(id: string) {
      if (id !== RESOLVED_ID) return null;
      const table = rewrite ? await shippedTable() : fullTable();
      return `export const KEYS = ${JSON.stringify(encodeKeys(table.keys))};\nexport const VALUES = ${JSON.stringify(table.values)};\n`;
    },
    async transform(code: string, id: string) {
      if (!rewrite) return null;
      if (!id.startsWith(sourceDir + path.sep) || id.includes(`${path.sep}i18n${path.sep}`)) return null;
      if (!IMPORTS_T.test(code)) return null;

      const analysis = analyzeSource(code, (key) => valueAt.has(key));
      if (analysis.unknown.length > 0) {
        this.error(`${id}: t("${analysis.unknown[0]}") has no entry in src/i18n/en.ts`);
      }

      const slots = (await shippedTable()).slots;
      const edits: { start: number; end: number; slot: number }[] = [];
      for (const call of analysis.calls) {
        if (!call.rewriteable) continue;
        for (const literal of call.literals) {
          const slot = slots.get(literal.key);
          if (slot === undefined) {
            this.error(`${id}: t("${literal.key}") is missing from the shipped table`);
            continue;
          }
          edits.push({ start: literal.start, end: literal.end, slot });
        }
      }
      if (edits.length === 0) return null;

      edits.sort((a, b) => b.start - a.start);
      let out = code;
      for (const edit of edits) out = out.slice(0, edit.start) + edit.slot + out.slice(edit.end);
      return { code: out, map: null };
    }
  };
}
