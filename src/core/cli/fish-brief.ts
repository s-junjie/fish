import "../plugins/install-host-bridge";
import fs from "node:fs";
import path from "node:path";
import { readDocument } from "./doc-source";
import { normalizeDesignDocument } from "../dsl/normalize";
import { getActivePage } from "../dsl/document-ops";
import { formatCanvasSizeLabel } from "../geometry/page-bounds";
import { buildSceneBrief, reconDocument, type BriefOutlineNode, type Recon } from "../../plugins/_shared/agent-core/brief";

export { reconDocument };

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

function formatOutline(nodes: BriefOutlineNode[], indent = "    "): string[] {
  const lines: string[] = [];
  for (const n of nodes) {
    const label = n.name ? ` "${n.name}"` : "";
    const kids = n.childCount ? ` (${n.childCount} child${n.childCount === 1 ? "" : "ren"})` : "";
    lines.push(`${indent}${n.id} [${n.type}]${label} ${n.x},${n.y} ${n.width}×${n.height}${kids}`);
    if (n.children?.length) lines.push(...formatOutline(n.children, `${indent}  `));
  }
  return lines;
}

export function brief(file: string | null, opts: { json: boolean; outline?: boolean; depth?: number }): number {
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
  const outlineDepth = opts.depth && Number.isFinite(opts.depth) ? Math.max(1, Math.min(6, Math.floor(opts.depth))) : 2;
  const outline = opts.outline ? buildSceneBrief(document, { maxDepth: outlineDepth }).outline : undefined;
  const context: ProjectContext = {
    intent: findContextFile(src.file, INTENT_FILE),
    material: readMaterial(path.dirname(path.resolve(src.file)))
  };

  if (opts.json) {
    console.log(JSON.stringify({ file: src.file, recon: r, ...(outline ? { outline } : {}), ...context }, null, 2));
    return 0;
  }

  console.log(`${src.file}\n  v${document.version} · ${formatCanvasSizeLabel(getActivePage(document).canvas ?? document.canvas)} · ${r.elements} elements · ${r.pages} page(s)`);
  console.log("\n  already here — reuse before rebuilding");
  const line = (label: string, body: string) =>
    console.log(`    ${label.padEnd(15)}${body}`);
  line("components", r.components.length ? r.components.map((c) => `${c.name || c.id} (${c.uses})`).join(", ") : "none");
  for (const s of r.sets) {
    line("  in set", `${s.name || s.id} (${s.uses}) — ${s.variants} variants${s.properties.length ? ` (${s.properties.join(", ")})` : ""}`);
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

  if (outline) {
    console.log(`\n  outline (depth ${outlineDepth})`);
    if (outline.length === 0) console.log("    (empty page)");
    else for (const row of formatOutline(outline)) console.log(row);
  }

  console.log(contextReport(context, "doc"));
  return 0;
}
