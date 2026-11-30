import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { findBrowser, getChromeFlags, runBrowser } from "./browser";
import { normalizeDesignDocument } from "../dsl/normalize";
import { syncDocumentBindings } from "../interactions/style-ops";
import { validateDocument } from "../validate";
import { geometryReport } from "../geometry-report";
import { checkVerdict } from "../check-verdict";
import { findPage, getActivePage, withActivePage } from "../dsl/document-ops";
import { laidOutAllPages, laidOutDocument, type LayoutFinding } from "../layout-report";
import type { GeometryFinding } from "../geometry-report";
import { fontDiagnostics } from "../font-diagnostics";
import { adjustDiagnostics } from "../adjust-diagnostics";
import { danglingAssetRefs, unusedAssetIds } from "../dsl/asset-usage";
import { dataUriBytes, formatBytes } from "./image-embed";
import { countElements } from "../geometry/tree-ops";
import type { DesignDocument } from "../dsl/types";
import type { CompileDiagnostic } from "../compile";
import { auditRuleDrift, inkGateLevel } from "../audit/text-ink";
import type { InkFinding } from "../audit/text-ink";
import { readDocument } from "./doc-source";
import type { Source } from "./doc-source";


function assetDiagnostics(
  doc: DesignDocument,
  strict: boolean
): { level: "info" | "error"; message: string; elementId?: string }[] {
  const assets = doc.assets ?? [];
  const out: { level: "info" | "error"; message: string; elementId?: string }[] = [];

  for (const ref of danglingAssetRefs(doc)) {
    const what =
      ref.property === "posterAssetId"
        ? "a video poster"
        : ref.elementId
          ? "a paint on this element"
          : "a paint outside the element tree";
    out.push({
      level: "error",
      message:
        `${what} references asset "${ref.assetId}", which doc.assets[] does not declare — ` +
        `nothing is painted there. Import the bytes (fish assets import <file> <doc>) or clear the reference`,
      ...(ref.elementId ? { elementId: ref.elementId } : {})
    });
  }

  const remote = assets.filter((a) => a.uri && !a.uri.startsWith("data:"));
  if (remote.length > 0) {
    out.push({
      level: strict ? "error" : "info",
      message:
        `${remote.length} of ${assets.length} asset(s) are remote URLs (${remote.map((a) => a.id).join(", ")}) — ` +
        "the file will not render them offline. Embed them with `fish assets embed <doc> --all`"
    });
  }

  const unused = unusedAssetIds(doc);
  if (unused.length > 0) {
    const bytes = assets.filter((a) => unused.includes(a.id)).reduce((sum, a) => sum + (a.uri ? (dataUriBytes(a.uri) ?? 0) : 0), 0);
    out.push({
      level: "info",
      message:
        `${unused.length} asset(s) in doc.assets[] are painted nowhere (${unused.map((id) => `"${id}"`).join(", ")}) — ` +
        `${formatBytes(bytes)} of the file. \`fish assets prune <doc>\` drops them`
    });
  }
  return out;
}

type InkAudit = {
  findings: InkFinding[];
  checked: number;
  skipped: Array<{ elementId: string; reason: string }>;
  zoom: number;
  tolerance?: { x: number; y: number };
  fontsReady?: boolean;
  rules?: string[];
};

function auditInk(src: Source, tolerance?: number, pageId?: string): InkAudit | string {
  if (!src.html) {
    return "a bare .json has no shell for a browser to open — compose it into a .fish.html first";
  }
  const browser = findBrowser();
  if (!browser) {
    return "no Chrome / Chromium / Edge found on this machine; set FISH_BROWSER or install one";
  }

  const abs = path.resolve(src.file);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-audit-"));
  try {
    const pageQuery = pageId ? `&page=${encodeURIComponent(pageId)}` : "";
    const toleranceQuery = tolerance !== undefined ? `&auditTolerance=${tolerance}` : "";
    const dom = runBrowser(
      browser,
      [
        ...getChromeFlags(tmpDir),
        "--virtual-time-budget=10000",
        "--window-size=1440,900",
        "--dump-dom",
        `${pathToFileURL(abs).href}?view=canvas&report=1&audit=1${pageQuery}${toleranceQuery}`
      ],
      { step: "text ink audit", maxBuffer: 20 * 1024 * 1024 }
    );

    const match = /<script\s+id=["']fish-report["'][^>]*>([\s\S]*?)<\/script>/i.exec(dom);
    if (!match) return "the page published no report — this shell has no ?report channel";

    let report: Record<string, unknown>;
    try {
      report = JSON.parse(match[1]);
    } catch (err) {
      return `the page's report is not valid JSON — ${err instanceof Error ? err.message : String(err)}`;
    }
    if (report.ok === false) return `the page refused to render — ${report.error ?? "no reason given"}`;
    if (!report.audit) return "this shell predates the ink audit — rebuild the document from this kit's blank.fish.html";

    const audit = report.audit as Partial<InkAudit> & { error?: string };
    if (audit.error) return audit.error;
    return {
      findings: audit.findings ?? [],
      checked: audit.checked ?? 0,
      skipped: audit.skipped ?? [],
      zoom: audit.zoom ?? 1,
      tolerance: audit.tolerance,
      fontsReady: audit.fontsReady,
      rules: audit.rules
    };
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

interface PageCheckRecord {
  id: string;
  name: string;
  canvas: DesignDocument["canvas"];
  elements: number;
  layout: LayoutFinding[];
  geometry: GeometryFinding[];
  ink: InkAudit | string | null;
}

function mergeInkAudits(records: PageCheckRecord[]): InkAudit | string {
  const findings: InkFinding[] = [];
  const skipped: Array<{ elementId: string; reason: string }> = [];
  let checked = 0;
  let fontsReady: boolean | undefined;
  let zoom = 1;
  let tolerance: { x: number; y: number } | undefined;
  let rules: string[] | undefined;

  for (const record of records) {
    if (typeof record.ink === "string") {
      return `page "${record.name}" (${record.id}): ${record.ink}`;
    }
    if (!record.ink) {
      return `page "${record.name}" (${record.id}): the audit did not run`;
    }
    checked += record.ink.checked;
    zoom = record.ink.zoom;
    tolerance ??= record.ink.tolerance;
    rules ??= record.ink.rules;
    if (record.ink.fontsReady === false) fontsReady = false;
    else if (fontsReady === undefined && record.ink.fontsReady === true) fontsReady = true;
    skipped.push(...record.ink.skipped);
    findings.push(...record.ink.findings);
  }
  return { findings, checked, skipped, zoom, tolerance, fontsReady, rules };
}

export function check(
  file: string,
  opts: {
    json: boolean;
    strict: boolean;
    geometry: boolean;
    strictAssets: boolean;
    audit: boolean;
    auditTolerance?: number;
    page?: string;
    skipPage?: string;
    allPages?: boolean;
  }
): number {
  if (opts.page && opts.allPages) {
    const msg = "choose either --page or --all-pages, not both";
    if (opts.json) console.log(JSON.stringify({ ok: false, file, error: msg }, null, 2));
    else console.error(msg);
    return 2;
  }

  const read = readDocument(file);
  if ("error" in read) {
    if (opts.json && read.parseError) {
      console.log(JSON.stringify({ ok: false, file, parseError: read.parseError }, null, 2));
    } else {
      console.error(read.error);
    }
    return read.code;
  }
  const { src, value } = read;

  const { document: normalized, repairs } = normalizeDesignDocument(value);
  const synced = syncDocumentBindings(normalized);

  let targetPage: { id: string; name: string; canvas: DesignDocument["canvas"] } | null = null;
  if (opts.page) {
    const found = findPage(synced, opts.page);
    if (!found) {
      const msg = `no page matching "${opts.page}" in ${src.file}`;
      if (opts.json) console.log(JSON.stringify({ ok: false, file: src.file, error: msg }, null, 2));
      else console.error(msg);
      return 2;
    }
    targetPage = { id: found.id, name: found.name, canvas: found.canvas };
  }

  const skippedPages: Array<{ id: string; name: string }> = [];
  for (const query of (opts.skipPage ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const found = findPage(synced, query);
    if (!found) {
      const msg = `no page matching "${query}" to skip in ${src.file}`;
      if (opts.json) console.log(JSON.stringify({ ok: false, file: src.file, error: msg }, null, 2));
      else console.error(msg);
      return 2;
    }
    if (targetPage && found.id === targetPage.id) {
      const msg = `page "${found.name}" (${found.id}) is both the --page target and skipped by --skip-page; choose one`;
      if (opts.json) console.log(JSON.stringify({ ok: false, file: src.file, error: msg }, null, 2));
      else console.error(msg);
      return 2;
    }
    if (!skippedPages.some((p) => p.id === found.id)) skippedPages.push({ id: found.id, name: found.name });
  }
  const skipIds = new Set(skippedPages.map((p) => p.id));

  const preparedAll = opts.allPages ? laidOutAllPages(synced, value) : null;
  const preparedSingle = preparedAll
    ? null
    : laidOutDocument(targetPage ? withActivePage(synced, targetPage.id) : synced, value);
  const document = (preparedAll ?? preparedSingle)!.document;
  const laidOutPageId = targetPage?.id ?? getActivePage(document).id;
  let layoutFindings = preparedAll
    ? []
    : skipIds.has(laidOutPageId)
      ? []
      : preparedSingle!.findings;
  const diagnostics = validateDocument(document, { skipVisualPages: skipIds });
  const assetFindings = assetDiagnostics(document, opts.strictAssets);
  const docDir = path.dirname(path.resolve(src.file));
  const fontFindings = fontDiagnostics(document, opts.strictAssets, (fontSrc) => {
    const resolved = path.isAbsolute(fontSrc) ? fontSrc : path.resolve(docDir, fontSrc);
    return fs.existsSync(resolved);
  });
  const adjustFindings = adjustDiagnostics(document);

  let pageRecords: PageCheckRecord[] | null = null;
  let geometry: GeometryFinding[];
  let ink: InkAudit | string | null;
  if (preparedAll) {
    const docPages = document.pages && document.pages.length > 0 ? document.pages : [getActivePage(document)];
    pageRecords = docPages
      .filter((page) => !skipIds.has(page.id))
      .map((page) => {
        const pageDoc = withActivePage(document, page.id);
        return {
          id: page.id,
          name: page.name,
          canvas: page.canvas ?? document.canvas,
          elements: countElements(pageDoc),
          layout: preparedAll.findingsByPage.get(page.id) ?? [],
          geometry: opts.geometry ? geometryReport(pageDoc) : [],
          ink: opts.audit ? auditInk(src, opts.auditTolerance, page.id) : null
        };
      });
    layoutFindings = pageRecords.flatMap((record) => record.layout);
    geometry = pageRecords.flatMap((record) => record.geometry);
    ink = opts.audit ? mergeInkAudits(pageRecords) : null;
  } else {
    const graded = !skipIds.has(laidOutPageId);
    geometry = opts.geometry && graded ? geometryReport(document) : [];
    ink = opts.audit && graded ? auditInk(src, opts.auditTolerance, targetPage?.id) : null;
  }

  const inkFindings = (ink && typeof ink !== "string" ? ink.findings : []).map((finding) => ({
    level: inkGateLevel(finding),
    message: finding.message,
    elementId: finding.elementId
  }));
  const all: CompileDiagnostic[] = [...diagnostics, ...layoutFindings, ...geometry, ...assetFindings, ...fontFindings, ...adjustFindings, ...inkFindings];
  const errors = all.filter((d) => d.level === "error");
  const warnings = all.filter((d) => d.level === "warning");
  const { ok, lossy, failReason } = checkVerdict(repairs, errors.length, warnings.length, opts.strict);

  const canvas = targetPage?.canvas ?? document.canvas;
  const elementCount = pageRecords
    ? pageRecords.reduce((sum, record) => sum + record.elements, 0)
    : countElements(document);

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok,
          file: src.file,
          version: document.version,
          ...(targetPage ? { page: { id: targetPage.id, name: targetPage.name } } : {}),
          canvas,
          elements: elementCount,
          ...(skippedPages.length > 0 ? { skippedPages } : {}),
          repairs,
          lossyRepairs: lossy,
          diagnostics,
          ...(layoutFindings.length > 0 ? { layout: layoutFindings } : {}),
          ...(opts.geometry ? { geometry } : {}),
          ...(opts.audit ? { ink: inkJson(ink) } : {}),
          ...(pageRecords
            ? {
                pages: pageRecords.map((record) => ({
                  id: record.id,
                  name: record.name,
                  canvas: record.canvas,
                  elements: record.elements,
                  ...(record.layout.length > 0 ? { layout: record.layout } : {}),
                  ...(opts.geometry ? { geometry: record.geometry } : {}),
                  ...(opts.audit ? { ink: inkJson(record.ink) } : {})
                }))
              }
            : {}),
          ...(assetFindings.length > 0 ? { assetFindings } : {}),
          ...(fontFindings.length > 0 ? { fontFindings } : {}),
          ...(adjustFindings.length > 0 ? { adjustFindings } : {})
        },
        null,
        2
      )
    );
    return ok ? 0 : 1;
  }

  const skippedNote =
    skippedPages.length > 0 ? ` · skipping ${skippedPages.map((p) => `${p.id} "${p.name}"`).join(", ")}` : "";
  const headerScope = pageRecords
    ? skippedPages.length > 0
      ? `${pageRecords.length + skippedPages.length} pages: ${pageRecords.length} graded, ${skippedPages.length} skipped (${skippedPages.map((p) => p.name || p.id).join(", ")})`
      : `${pageRecords.length} page(s)${pageRecords.length > 0 ? ` (${pageRecords.map((r) => r.id).join(", ")})` : ""}`
    : `${targetPage ? `page "${targetPage.name}" (${targetPage.id}) · ` : ""}canvas ${canvas?.width}×${canvas?.height}${skippedNote}`;
  console.log(`${src.file}\n  v${document.version} · ${headerScope} · ${elementCount} elements`);
  if (skippedPages.length > 0) {
    console.log(
      `  skipped: ${skippedPages.map((p) => `${p.id} "${p.name}"`).join(", ")} — structural checks only (--skip-page)`
    );
  }
  console.log(`  repairs: ${repairs.length}${lossy !== repairs.length ? ` (${lossy} lossy)` : ""}`);
  for (const r of repairs) console.log(`    [${r.kind}]${r.severity === "info" ? " (info)" : ""} ${r.path} — ${r.message}`);
  console.log(`  findings: ${errors.length} error(s), ${warnings.length} warning(s)`);
  for (const d of all) {
    console.log(
      `    [${d.level}]${d.elementId ? ` ${d.elementId}:` : ""} ${d.message}${d.hint ? ` — fix: ${d.hint}` : ""}`
    );
  }
  if (opts.geometry) {
    const scope = pageRecords ? ` across ${pageRecords.length} page(s)` : "";
    console.log(
      geometry.length === 0
        ? `  geometry: nothing outside its box, nothing left empty${scope} (--geometry)`
        : `  geometry: ${geometry.length} measurement(s)${scope} — these are numbers, not verdicts (--geometry)`
    );
  }
  if (opts.audit) {
    console.log(inkSummary(ink));
  }
  console.log(ok ? "  ok" : `  FAIL${failReason}`);
  return ok ? 0 : 1;
}

function inkJson(ink: InkAudit | string | null): Record<string, unknown> {
  if (typeof ink === "string") return { ok: false, error: ink };
  if (!ink) return { ok: false, error: "the audit did not run" };
  const drift = auditRuleDrift(ink.rules);
  return { ok: !ink.findings.some((f) => f.level === "error"), ...ink, ...(drift ? { ruleDrift: drift } : {}) };
}

function inkSummary(ink: InkAudit | string | null): string {
  if (typeof ink === "string") return `  ink audit: NOT RUN — ${ink}`;
  if (!ink) return "  ink audit: NOT RUN";
  const skipped = ink.skipped.length === 0 ? "" : ` (${ink.skipped.length} skipped)`;
  const grade = ink.tolerance ? ` ±${Math.round(ink.tolerance.x * 10) / 10}px` : "";
  const lines = [
    `  ink audit: ${ink.checked} text box(es) measured at ${ink.zoom}×${grade} — ${ink.findings.length} finding(s)${skipped}`
  ];
  if (ink.fontsReady === false) {
    lines.push("    [note] the webfonts did not settle before measuring — vertical findings may be font-loading noise");
  }
  const drift = auditRuleDrift(ink.rules);
  if (drift) lines.push(`    [note] ${drift}`);
  for (const s of ink.skipped) lines.push(`    [skipped] ${s.elementId}: ${s.reason}`);
  return lines.join("\n");
}
