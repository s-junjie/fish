import fs from "node:fs";
import path from "node:path";
import { readDocument } from "./doc-source";
import { normalizeDesignDocument } from "../dsl/normalize";
import { parseLenientJson } from "../dsl/lenient-json";
import { countElements, flattenElements } from "../geometry/tree-ops";
import { declaresFallback, splitFontStack } from "../font-stack";
import { getActivePage } from "../dsl/document-ops";
import type { TextElement } from "../dsl/types";
import type { DesignDocument, DesignElement, ComponentOverride } from "../dsl/types";


type Recon = {
  components: { id: string; name: string }[];
  sets: { id: string; name: string; variants: number; properties: string[] }[];
  styles: { id: string; name: string; styleType: string; bound: number }[];
  styleGaps: { paint: number; text: number; stroke: number; effect: number };
  tokenBound: { paint: number; text: number; stroke: number; effect: number };
  tokens: { color: string[]; number: string[] };
  assets: { id: string; name: string }[];
  fonts: { family: string; weight?: number | string; src: boolean; fallback: boolean }[];
  pages: number;
  elements: number;
};

export function reconDocument(doc: DesignDocument): Recon {
  const components: Recon["components"] = [];
  const sets: Recon["sets"] = [];
  const seen = new Set<string>();
  const styleUse = new Map<string, number>();
  const styleGaps: Recon["styleGaps"] = { paint: 0, text: 0, stroke: 0, effect: 0 };
  const tokenBound: Recon["tokenBound"] = { paint: 0, text: 0, stroke: 0, effect: 0 };
  const bound = (styleId: unknown) => {
    if (typeof styleId === "string" && styleId) styleUse.set(styleId, (styleUse.get(styleId) ?? 0) + 1);
  };
  const paints = (v: unknown): boolean => Array.isArray(v) && v.length > 0;
  const namesColorToken = (p: unknown): boolean => {
    if (!p || typeof p !== "object") return false;
    const paint = p as { tokenId?: unknown; stops?: unknown };
    if (typeof paint.tokenId === "string" && paint.tokenId) return true;
    return Array.isArray(paint.stops) && paint.stops.some(namesColorToken);
  };
  const hasBindings = (v: unknown): boolean =>
    Boolean(v) && typeof v === "object" && Object.keys(v as object).length > 0;

  const walk = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      const any = el as unknown as Record<string, unknown>;
      const id = String(any.id ?? "");
      if (id && !seen.has(id)) {
        seen.add(id);
        if (any.type === "component") {
          components.push({ id, name: String(any.name ?? "") });
        } else if (any.type === "componentSet") {
          const kids = (any.children ?? []) as Record<string, unknown>[];
          const props = new Set<string>();
          for (const k of kids) {
            for (const p of Object.keys((k.variantProperties ?? {}) as Record<string, unknown>)) {
              props.add(p);
            }
          }
          sets.push({ id, name: String(any.name ?? ""), variants: kids.length, properties: [...props] });
        }
      }
      bound(any.fillStyleId);
      bound(any.strokeStyleId);
      bound(any.effectStyleId);
      if (any.type === "text") {
        bound(any.textStyleId);
        if (!any.textStyleId) {
          if (hasBindings(any.tokenBindings)) tokenBound.text += 1;
          else styleGaps.text += 1;
        }
      } else if (!any.fillStyleId && paints(any.fills)) {
        if ((any.fills as unknown[]).some(namesColorToken)) tokenBound.paint += 1;
        else styleGaps.paint += 1;
      }
      if (!any.strokeStyleId && paints(any.strokes)) {
        const rows = any.strokes as { tokenId?: unknown; paint?: unknown }[];
        if (rows.some((s) => (typeof s?.tokenId === "string" && s.tokenId) || namesColorToken(s?.paint))) {
          tokenBound.stroke += 1;
        } else {
          styleGaps.stroke += 1;
        }
      }
      if (!any.effectStyleId && paints(any.effects)) {
        const rows = any.effects as { tokenId?: unknown; tokenBindings?: unknown }[];
        if (rows.some((e) => (typeof e?.tokenId === "string" && e.tokenId) || hasBindings(e?.tokenBindings))) {
          tokenBound.effect += 1;
        } else {
          styleGaps.effect += 1;
        }
      }
      for (const o of (any.overrides as ComponentOverride[] | undefined) ?? []) {
        if (o.property.endsWith("StyleId") && typeof o.value === "string") bound(o.value);
      }
      walk((any.children as DesignElement[] | undefined) ?? undefined);
    }
  };

  for (const p of doc.pages ?? []) walk(p.children);

  const styles: Recon["styles"] = (doc.styles ?? []).map((s) => ({
    id: s.id,
    name: String(s.name ?? ""),
    styleType: s.styleType,
    bound: styleUse.get(s.id) ?? 0
  }));
  const tokens: Recon["tokens"] = { color: [], number: [] };
  for (const t of doc.tokens ?? []) (t.type === "color" ? tokens.color : tokens.number).push(t.name);

  const fallbackFamilies = familiesWithFallback(doc);

  return {
    components,
    sets,
    styles,
    styleGaps,
    tokenBound,
    tokens,
    assets: (doc.assets ?? []).map((a) => ({ id: a.id, name: a.name })),
    fonts: (doc.fonts ?? []).map((f) => ({
      family: f.family,
      ...(f.weight !== undefined ? { weight: f.weight } : {}),
      src: Boolean(f.src),
      fallback: declaresFallback(f.family) || splitFontStack(f.family).some((n) => fallbackFamilies.has(n.toLowerCase()))
    })),
    pages: doc.pages?.length || 1,
    elements: countElements(doc)
  };
}

function familiesWithFallback(doc: DesignDocument): Set<string> {
  const out = new Set<string>();
  const roots = doc.pages?.length ? doc.pages.flatMap((page) => page.children ?? []) : getActivePage(doc).children ?? [];
  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    const stacks = [text.style?.fontFamily, ...(text.spans ?? []).map((span) => span?.style?.fontFamily)];
    for (const stack of stacks) {
      if (!declaresFallback(stack)) continue;
      for (const name of splitFontStack(stack)) out.add(name.toLowerCase());
    }
  }
  return out;
}

const INTENT_FILE = ["intent.md", "INTENT.md"] as const;

const MATERIAL_EXT = new Set([
  ".svg", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif",
  ".pdf", ".ai", ".eps", ".fig", ".sketch", ".psd",
  ".ttf", ".otf", ".woff", ".woff2"
]);
const MATERIAL_LIMIT = 12;

type Material = { name: string; bytes: number };
type ProjectContext = { intent: string | null; material: Material[] };

function findIn(dir: string, names: readonly string[]): string | null {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const name of names) {
    if (entries.includes(name)) return path.join(dir, name);
  }
  return null;
}

function findContextFile(docFile: string, names: readonly string[]): string | null {
  const beside = path.dirname(path.resolve(docFile));
  return findIn(beside, names) ?? (beside === process.cwd() ? null : findIn(process.cwd(), names));
}

const SKIP_MATERIAL_DIRS = new Set(["node_modules", "dist", "dist-plugins", "build", "coverage"]);

function readMaterial(dir: string, prefix = "", depth = 0, maxDepth = 2): Material[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Material[] = [];
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isFile() && MATERIAL_EXT.has(path.extname(e.name).toLowerCase())) {
      out.push({ name: rel, bytes: fs.statSync(path.join(dir, e.name)).size });
    } else if (e.isDirectory() && depth < maxDepth && !e.name.startsWith(".") && !SKIP_MATERIAL_DIRS.has(e.name)) {
      out.push(...readMaterial(path.join(dir, e.name), rel, depth + 1, maxDepth));
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function projectContext(dir: string): ProjectContext {
  return {
    intent: findIn(dir, INTENT_FILE),
    material: readMaterial(dir)
  };
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function contextReport(ctx: ProjectContext, mode: "new" | "doc"): string {
  const row = (label: string, body: string) => `    ${label.padEnd(15)}${body}`;
  const material = ctx.material.length
    ? ctx.material.slice(0, MATERIAL_LIMIT).map((m) => `${m.name} (${sizeLabel(m.bytes)})`).join(", ") +
      (ctx.material.length > MATERIAL_LIMIT ? `, +${ctx.material.length - MATERIAL_LIMIT} more` : "") +
      "\n" + " ".repeat(19) + "found here, not opened — ask before using"
    : mode === "new"
      ? "none here — ask the user, then search (`references/assets.md`)"
      : "none beside the document";

  const lines =
    mode === "new"
      ? [
          "",
          "  no document yet — the intent goes beside it before the first element",
          row("intent", ctx.intent ?? "none — write intent.md: goal, audience, format, material, bets"),
          row("material here", material),
          "",
          "  next            write intent.md, then: ./fish compose design.json --out design.fish.html"
        ]
      : [
          "",
          "  project context — beside the document, not inside it",
          row("intent", ctx.intent ?? "none — optional; tokens and styles live in the document"),
          row("material here", material)
        ];
  return lines.join("\n");
}

export function brief(file: string | null, opts: { json: boolean }): number {
  if (!file) {
    const ctx = projectContext(process.cwd());
    if (opts.json) {
      console.log(JSON.stringify({ file: null, cwd: process.cwd(), ...ctx }, null, 2));
      return 0;
    }
    console.log(contextReport(ctx, "new"));
    return 0;
  }

  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const { src, value } = read;

  const { document } = normalizeDesignDocument(value);
  const r = reconDocument(document);
  const context: ProjectContext = {
    intent: findContextFile(src.file, INTENT_FILE),
    material: readMaterial(path.dirname(path.resolve(src.file)))
  };

  if (opts.json) {
    console.log(JSON.stringify({ file: src.file, recon: r, ...context }, null, 2));
    return 0;
  }

  console.log(`${src.file}\n  v${document.version} · canvas ${document.canvas?.width}×${document.canvas?.height} · ${r.elements} elements · ${r.pages} page(s)`);
  console.log("\n  already here — reuse before rebuilding");
  const line = (label: string, body: string) =>
    console.log(`    ${label.padEnd(15)}${body}`);
  line("components", r.components.length ? r.components.map((c) => c.name || c.id).join(", ") : "none");
  for (const s of r.sets) {
    line("  in set", `${s.name || s.id} — ${s.variants} variants${s.properties.length ? ` (${s.properties.join(", ")})` : ""}`);
  }
  for (const kind of ["paint", "text", "effect", "stroke"]) {
    const entries = r.styles.filter((s) => s.styleType === kind);
    const gap = r.styleGaps[kind as keyof Recon["styleGaps"]];
    const token = r.tokenBound[kind as keyof Recon["tokenBound"]];
    if (!entries.length && !gap && !token) continue;
    const named = entries.map((s) => `${s.name || s.id} (${s.bound})`).join(", ");
    line(
      `${kind} styles`,
      [
        named || "none",
        gap ? `${gap} with literals` : "",
        token ? `${token} token-bound` : ""
      ].filter(Boolean).join(" — ")
    );
  }
  if (r.tokens.color.length) line("color tokens", r.tokens.color.join(", "));
  if (r.tokens.number.length) line("number tokens", r.tokens.number.join(", "));
  line("assets", r.assets.length ? r.assets.map((a) => a.name || a.id).join(", ") : "none");
  line(
    "fonts",
    r.fonts.length
      ? (() => {
          const grouped = new Map<string, { family: string; weights: string[]; src: boolean; fallback: boolean }>();
          for (const f of r.fonts) {
            const key = `${f.family}\0${f.src}\0${f.fallback}`;
            const entry = grouped.get(key) ?? { family: f.family, weights: [], src: f.src, fallback: f.fallback };
            if (f.weight !== undefined) entry.weights.push(String(f.weight));
            grouped.set(key, entry);
          }
          return [...grouped.values()]
            .map((g) => {
              const label = g.weights.length > 0 ? `${g.family} ${g.weights.join("/")}` : g.family;
              return g.src
                ? label
                : g.fallback
                  ? `${label} (no src, generic fallback declared — the substitute is the design)`
                  : `${label} (no src, no fallback — a machine without it re-wraps silently)`;
            })
            .join(", ");
        })()
      : "none"
  );

  console.log(contextReport(context, "doc"));
  return 0;
}
