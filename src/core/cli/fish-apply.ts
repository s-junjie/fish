import "../plugins/install-host-bridge";
import fs from "node:fs";
import { injectDocumentBlock, readDocument, reportRepairs, REPAIRED_HINT, type Source } from "./doc-source";
import { parseLenientJson } from "../dsl/lenient-json";
import { normalizeDesignDocument } from "../dsl/normalize";
import type { NormalizationRepair } from "../dsl/normalize/shared";
import { syncDocumentBindings } from "../interactions/style-ops";
import { laidOutDocument } from "../layout-report";
import { filterFindingsAgainstBaseline, runCheckWith, type CheckReport } from "../check-report-core";
import { applyOps } from "../../plugins/_shared/agent-core/ops/apply-ops";
import { hasDeclarativeAssetOps, resolveDeclarativeAssetOps } from "../../plugins/_shared/agent-core/asset-ops";
import { compileFlatDsl, FLAT_DSL_AT_RULES, type CompiledBlock, type DslDiagnostic } from "../../plugins/_shared/agent-core/flat-dsl";
import { embedImageUri } from "./image-embed";
import { compactDocumentJson, documentJson } from "../document-json";
import type { DesignDocument } from "../dsl/types";

export interface ApplyOptions {
  json: boolean;
  out?: string;
  compact?: boolean;
  check?: boolean;
  strict?: boolean;
  strictAssets?: boolean;
  embed?: boolean;
  dsl?: boolean;
  partial?: boolean;
}

export interface InlineCheckSummary {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  findings: Array<{
    level: string;
    source: string;
    elementId?: string;
    message: string;
    code?: string;
    hint?: string;
  }>;
}

function summarizeReport(report: CheckReport): InlineCheckSummary {
  return {
    ok: report.ok,
    errorCount: report.counts.error,
    warningCount: report.counts.warning,
    findings: report.findings.slice(0, 20).map((f) => ({
      level: f.level,
      source: f.source,
      ...(f.elementId ? { elementId: f.elementId } : {}),
      message: f.message,
      ...(f.code ? { code: f.code } : {}),
      ...(f.hint ? { hint: f.hint } : {})
    }))
  };
}

function collectOpTouchedIds(opsInput: unknown, outcomes: readonly { id?: string }[]): Set<string> {
  const touched = new Set<string>();
  for (const o of outcomes) {
    if (o.id) touched.add(o.id);
  }
  const list = Array.isArray(opsInput)
    ? opsInput
    : opsInput && typeof opsInput === "object" && Array.isArray((opsInput as { ops?: unknown }).ops)
      ? (opsInput as { ops: unknown[] }).ops
      : [];
  for (const op of list) {
    if (!op || typeof op !== "object") continue;
    const rec = op as Record<string, unknown>;
    if (typeof rec.targetId === "string" && rec.targetId) touched.add(rec.targetId);
    if (typeof rec.parentId === "string" && rec.parentId) touched.add(rec.parentId);
    if (typeof rec.id === "string" && rec.id) touched.add(rec.id);
    if (rec.element && typeof rec.element === "object") {
      const elId = (rec.element as Record<string, unknown>).id;
      if (typeof elId === "string" && elId) touched.add(elId);
    }
    if (Array.isArray(rec.targetIds)) {
      for (const id of rec.targetIds) {
        if (typeof id === "string" && id) touched.add(id);
      }
    }
  }
  return touched;
}

export function applyLoadedDocument(
  src: Source,
  normalized: DesignDocument,
  inputRepairs: NormalizationRepair[],
  ops: unknown,
  opts: ApplyOptions,
  extraJson: Record<string, unknown> = {}
): number {
  const result = applyOps(normalized, ops);
  const repairs: NormalizationRepair[] = [];
  const serialized = opts.compact
    ? compactDocumentJson(result.doc, (repair) => repairs.push(repair))
    : documentJson(result.doc, (repair) => repairs.push(repair));
  const json = serialized.replace(/<\//g, "\\u003c/");
  const target = opts.out ?? src.file;
  const wantsJson = target.toLowerCase().endsWith(".json");
  const next = src.html && !wantsJson ? injectDocumentBlock(src.source, json) : json;

  const failed = result.outcomes.filter((o) => !o.ok);
  const inputLossy = reportRepairs(inputRepairs, src.file, REPAIRED_HINT, { info: false });
  const outputLossy = reportRepairs(repairs, target, "Fix the op and apply it again.", { info: false });
  const lossy = inputLossy + outputLossy;

  let checkSummary: InlineCheckSummary | undefined;
  if (opts.check && failed.length === 0 && lossy === 0) {
    const beforeLaid = laidOutDocument(syncDocumentBindings(normalized), null).document;
    const afterLaid = laidOutDocument(syncDocumentBindings(result.doc), null).document;
    const beforeReport = runCheckWith(beforeLaid, { geometry: true, fonts: false }).report;
    const afterReport = runCheckWith(afterLaid, {
      geometry: true,
      strict: opts.strict,
      strictAssets: opts.strictAssets
    }).report;
    const filtered = filterFindingsAgainstBaseline(beforeReport, afterReport, {
      touchedIds: collectOpTouchedIds(ops, result.outcomes),
      strict: opts.strict
    });
    checkSummary = summarizeReport(filtered);
  }

  const ok = failed.length === 0 && lossy === 0 && (!checkSummary || checkSummary.ok);
  if (ok) fs.writeFileSync(target, next);

  if (!opts.json) {
    console.log(`${target}${ok ? "" : " (not written)"}`);
    for (const o of result.outcomes) {
      console.log(`  ${o.ok ? "ok  " : "FAIL"} ${o.op}${o.id ? ` ${o.id}` : ""} — ${o.detail}`);
    }
    if (checkSummary) {
      console.log(`  check: ${checkSummary.errorCount} error(s), ${checkSummary.warningCount} warning(s)`);
      for (const f of checkSummary.findings) {
        console.log(`    [${f.level}]${f.elementId ? ` ${f.elementId}:` : ""} ${f.message}${f.hint ? ` — fix: ${f.hint}` : ""}`);
      }
    }
  }

  const allRepairs = [...inputRepairs, ...repairs];
  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok,
          written: ok,
          file: target,
          outcomes: result.outcomes,
          ...(allRepairs.length > 0 ? { repairs: allRepairs } : {}),
          ...(checkSummary ? { check: checkSummary } : {}),
          ...extraJson
        },
        null,
        2
      )
    );
  }
  return ok ? 0 : 1;
}

const FLAT_DSL_START_RE = new RegExp(
  `^(?://[^\\n]*\\n\\s*|/\\*[\\s\\S]*?\\*/\\s*)*(?::root\\b|@(?:${FLAT_DSL_AT_RULES.join("|")})\\b|#)`,
  "i"
);

function looksLikeFlatDsl(opsArg: string, raw: string, forceDsl?: boolean): boolean {
  if (forceDsl) return true;
  if (opsArg.toLowerCase().endsWith(".fish")) return true;
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return false;
  return FLAT_DSL_START_RE.test(trimmed);
}

function readRawOpsArg(opsArg: string): string {
  if (opsArg === "-") return fs.readFileSync(0, "utf8");
  const trimmed = opsArg.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) return opsArg;
  if (looksLikeFlatDsl(opsArg, opsArg) && !fs.existsSync(opsArg)) return opsArg;
  return fs.readFileSync(opsArg, "utf8");
}

function resolvePageIdByRef(doc: DesignDocument, ref: string | undefined): string | undefined {
  if (!ref) return doc.activePageId;
  const pages = doc.pages ?? [];
  return (
    pages.find((p) => p.id === ref)?.id ??
    pages.find((p) => p.name === ref)?.id ??
    pages.find((p) => p.name.toLowerCase() === ref.toLowerCase())?.id
  );
}

function applyDslBlocksToDoc(
  src: Source,
  normalized: DesignDocument,
  inputRepairs: NormalizationRepair[],
  blocks: readonly CompiledBlock[],
  diagnostics: readonly DslDiagnostic[],
  opts: ApplyOptions,
  extraJson: Record<string, unknown> = {}
): number {
  const target = opts.out ?? src.file;
  const wantsJson = target.toLowerCase().endsWith(".json");
  const originalActive = normalized.activePageId;
  const hasParseErrors = diagnostics.some((d) => d.severity === "error");

  if (!opts.partial && hasParseErrors) {
    if (opts.json) {
      console.log(JSON.stringify({ ok: false, written: false, file: target, diagnostics, ...extraJson }, null, 2));
    } else {
      console.error(`${target} (not written)`);
      for (const d of diagnostics) {
        console.error(`  line ${d.line}${d.blockId ? ` #${d.blockId}` : ""}: ${d.message}${d.hint ? ` — ${d.hint}` : ""}`);
      }
    }
    return 1;
  }

  let workingDoc = normalized;
  const outcomes: Array<{ blockId: string; line: number; ok: boolean; skipped?: boolean; detail: string; hint?: string }> = [];
  const failedIds = new Set<string>();
  const touched = new Set<string>();

  for (const block of blocks) {
    const blockedBy = block.dependsOnIds.find((dep) => failedIds.has(dep));
    if (blockedBy) {
      for (const cid of block.createsIds) failedIds.add(cid);
      outcomes.push({ blockId: block.blockId, line: block.line, ok: false, skipped: true, detail: `skipped: depends on failed #${blockedBy}` });
      continue;
    }
    const pageId = resolvePageIdByRef(workingDoc, block.page);
    if (block.page && !pageId) {
      for (const cid of block.createsIds) failedIds.add(cid);
      outcomes.push({ blockId: block.blockId, line: block.line, ok: false, detail: `no page matching "${block.page}"` });
      if (!opts.partial) break;
      continue;
    }
    const beforeBlock = pageId && pageId !== workingDoc.activePageId ? { ...workingDoc, activePageId: pageId } : workingDoc;
    const res = applyOps(beforeBlock, block.ops);
    const bad = res.outcomes.find((o) => !o.ok);
    if (bad) {
      for (const cid of block.createsIds) failedIds.add(cid);
      outcomes.push({ blockId: block.blockId, line: block.line, ok: false, detail: `${bad.op}: ${bad.detail}` });
      if (!opts.partial) break;
      continue;
    }
    workingDoc = res.doc.activePageId !== originalActive ? { ...res.doc, activePageId: originalActive } : res.doc;
    for (const id of block.createsIds) touched.add(id);
    for (const o of res.outcomes) if (o.id) touched.add(o.id);
    outcomes.push({ blockId: block.blockId, line: block.line, ok: true, detail: res.outcomes.map((o) => o.detail).join("; ") });
  }

  const failedCount = outcomes.filter((o) => !o.ok && !o.skipped).length + diagnostics.filter((d) => d.severity === "error").length;
  const skippedCount = outcomes.filter((o) => o.skipped).length;
  const appliedCount = outcomes.filter((o) => o.ok).length;
  const opsOk = failedCount === 0 && skippedCount === 0;

  const repairs: NormalizationRepair[] = [];
  const shouldSerialize = opts.partial ? appliedCount > 0 : opsOk;
  let json = "";
  let lossy = 0;
  let checkSummary: InlineCheckSummary | undefined;

  if (shouldSerialize) {
    const serialized = opts.compact
      ? compactDocumentJson(workingDoc, (r) => repairs.push(r))
      : documentJson(workingDoc, (r) => repairs.push(r));
    json = serialized.replace(/<\//g, "\\u003c/");
    const inputLossy = reportRepairs(inputRepairs, src.file, REPAIRED_HINT, { info: false });
    const outputLossy = reportRepairs(repairs, target, "Fix the DSL and apply it again.", { info: false });
    lossy = inputLossy + outputLossy;

    if (opts.check && lossy === 0 && (opts.partial ? appliedCount > 0 : opsOk)) {
      const beforeLaid = laidOutDocument(syncDocumentBindings(normalized), null).document;
      const afterLaid = laidOutDocument(syncDocumentBindings(workingDoc), null).document;
      const beforeReport = runCheckWith(beforeLaid, { geometry: true, fonts: false }).report;
      const afterReport = runCheckWith(afterLaid, {
        geometry: true,
        strict: opts.strict,
        strictAssets: opts.strictAssets
      }).report;
      const filtered = filterFindingsAgainstBaseline(beforeReport, afterReport, {
        touchedIds: touched,
        strict: opts.strict
      });
      checkSummary = summarizeReport(filtered);
    }
  }

  const gateOk = lossy === 0 && (!checkSummary || checkSummary.ok);
  const allOk = opsOk && gateOk;
  const shouldWrite = opts.partial ? appliedCount > 0 && gateOk : allOk;

  if (shouldWrite) {
    const next = src.html && !wantsJson ? injectDocumentBlock(src.source, json) : json;
    fs.writeFileSync(target, next);
  }

  if (opts.json) {
    console.log(
      JSON.stringify(
        {
          ok: allOk,
          written: shouldWrite,
          file: target,
          appliedCount,
          failedCount,
          skippedCount,
          diagnostics,
          outcomes,
          ...(inputRepairs.length + repairs.length > 0 ? { repairs: [...inputRepairs, ...repairs] } : {}),
          ...(checkSummary ? { check: checkSummary } : {}),
          ...extraJson
        },
        null,
        2
      )
    );
  } else {
    console.log(`${target}${shouldWrite ? "" : " (not written)"}`);
    for (const d of diagnostics) {
      console.log(`  FAIL line ${d.line}${d.blockId ? ` #${d.blockId}` : ""} — ${d.message}${d.hint ? ` (${d.hint})` : ""}`);
    }
    for (const o of outcomes) {
      console.log(`  ${o.ok ? "ok  " : o.skipped ? "SKIP" : "FAIL"} #${o.blockId} (line ${o.line}) — ${o.detail}`);
    }
    if (checkSummary) {
      console.log(`  check: ${checkSummary.errorCount} error(s), ${checkSummary.warningCount} warning(s)`);
      for (const f of checkSummary.findings) {
        console.log(`    [${f.level}]${f.elementId ? ` ${f.elementId}:` : ""} ${f.message}${f.hint ? ` — fix: ${f.hint}` : ""}`);
      }
    }
  }
  return allOk ? 0 : 1;
}

export function parseOpsInput(opsArg: string): { ok: true; ops: unknown } | { ok: false; error: string } {
  try {
    const raw = readRawOpsArg(opsArg);
    return { ok: true, ops: parseLenientJson(raw) };
  } catch (err) {
    return { ok: false, error: `ops: not valid JSON — ${err instanceof Error ? err.message : err}` };
  }
}

export function apply(opsArg: string, file: string, opts: ApplyOptions): number {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  const parsed = parseOpsInput(opsArg);
  if (!parsed.ok) {
    console.error(parsed.error);
    return 1;
  }
  const normalizeReport = normalizeDesignDocument(read.value);
  return applyLoadedDocument(read.src, normalizeReport.document, normalizeReport.repairs, parsed.ops, opts);
}

export async function applyAsync(opsArg: string, file: string, opts: ApplyOptions): Promise<number> {
  const read = readDocument(file);
  if ("error" in read) {
    console.error(read.error);
    return read.code;
  }
  let rawText: string;
  try {
    rawText = readRawOpsArg(opsArg);
  } catch (err) {
    console.error(`ops: could not read "${opsArg}" — ${err instanceof Error ? err.message : err}`);
    return 1;
  }
  const normalizeReport = normalizeDesignDocument(read.value);

  if (looksLikeFlatDsl(opsArg, rawText, opts.dsl)) {
    const compiled = compileFlatDsl(rawText);
    let workingDoc = normalizeReport.document;
    const resolvedBlocks: CompiledBlock[] = [];
    for (const block of compiled.blocks) {
      if (!hasDeclarativeAssetOps(block.ops)) {
        resolvedBlocks.push(block);
        continue;
      }
      const resolved = await resolveDeclarativeAssetOps(workingDoc, block.ops, {
        embed: Boolean(opts.embed),
        resolvePhotoUrl: async (url, { embed }) => {
          if (!embed) return { uri: url, embedded: false };
          try {
            const embedded = await embedImageUri(url, "photo");
            return { uri: embedded.uri, width: embedded.width, height: embedded.height, embedded: true };
          } catch {
            return { uri: url, embedded: false };
          }
        }
      });
      workingDoc = resolved.doc;
      resolvedBlocks.push({ ...block, ops: resolved.ops as Array<Record<string, unknown>> });
    }
    return applyDslBlocksToDoc(read.src, workingDoc, normalizeReport.repairs, resolvedBlocks, compiled.diagnostics, opts);
  }

  let parsedOps: unknown;
  try {
    parsedOps = parseLenientJson(rawText);
  } catch (err) {
    console.error(`ops: not valid JSON — ${err instanceof Error ? err.message : err}`);
    return 1;
  }
  if (!hasDeclarativeAssetOps(parsedOps)) {
    return applyLoadedDocument(read.src, normalizeReport.document, normalizeReport.repairs, parsedOps, opts);
  }

  const rawList = Array.isArray(parsedOps)
    ? parsedOps
    : ((parsedOps as { ops?: unknown[] }).ops ?? []);
  const resolved = await resolveDeclarativeAssetOps(normalizeReport.document, rawList, {
    embed: Boolean(opts.embed),
    resolvePhotoUrl: async (url, { embed }) => {
      if (!embed) return { uri: url, embedded: false };
      try {
        const embedded = await embedImageUri(url, "photo");
        return { uri: embedded.uri, width: embedded.width, height: embedded.height, embedded: true };
      } catch {
        return { uri: url, embedded: false };
      }
    }
  });
  const extra: Record<string, unknown> = {
    ...(resolved.resolvedIcons > 0 || resolved.resolvedPhotos > 0 || resolved.resolvedVideos > 0
      ? {
          assetsResolved: {
            icons: resolved.resolvedIcons,
            photos: resolved.resolvedPhotos,
            ...(resolved.embeddedPhotos > 0 ? { embeddedPhotos: resolved.embeddedPhotos } : {}),
            ...(resolved.remotePhotos > 0 ? { remotePhotos: resolved.remotePhotos } : {}),
            ...(resolved.resolvedVideos > 0 ? { videos: resolved.resolvedVideos } : {})
          }
        }
      : {}),
    ...(resolved.unresolved.length > 0 ? { unresolvedAssets: resolved.unresolved } : {})
  };
  return applyLoadedDocument(read.src, resolved.doc, normalizeReport.repairs, resolved.ops, opts, extra);
}
