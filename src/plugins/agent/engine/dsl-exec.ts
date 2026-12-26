import type { DesignDocument } from "../../../core/dsl/types";
import { findElementById, getActivePage } from "../../_host";
import { diffDocuments } from "../../_shared/agent-core/diff";
import {
  compileFlatDsl,
  type CompiledBlock,
  type DeclaredParentMap,
  type DslDiagnostic
} from "../../_shared/agent-core/flat-dsl";
import { resolveHtmlAssetsInOps } from "./asset-resolver";
import { resolveDslPageId, sandboxApplyDslBlocks, type DslBlockResult } from "./sandbox-dsl";

export interface FlatDslBatchInput {
  code: string;
  page?: string;
}

export interface FlatDslFailureEntry {
  blockId: string;
  line: number;
  skipped?: boolean;
  error?: string;
  reason?: string;
  hint?: string;
}

export interface FlatDslRunOutput {
  doc: DesignDocument;
  appliedIds: Set<string>;
  appliedCount: number;
  failedCount: number;
  skippedCount: number;
  hadFailures: boolean;
  visualChanged: boolean;
  diagnostics: DslDiagnostic[];
  blockResults: DslBlockResult[];
  failed: FlatDslFailureEntry[];
  warnings: string[];
  adapted: string[];
  committedIds: string[];
  pageId?: string;
  explicitPageSwitch?: boolean;
  keptLines?: string;
  failedLines?: string;
  feedbackSummary: string;
  errorSignature?: string;
}

const ASYNC_MEDIA_OPS = new Set(["insert-icon", "insert-photo", "insert-video"]);

export function formatLineRanges(lines: number[]): string {
  const sorted = [...new Set(lines.filter((n) => Number.isFinite(n) && n > 0))].sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  const ranges: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let end = i;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    ranges.push(i === end ? `${sorted[i]}` : `${sorted[i]}–${sorted[end]}`);
    i = end + 1;
  }
  const joined = ranges.length > 1 ? `${ranges.slice(0, -1).join(", ")} and ${ranges[ranges.length - 1]}` : ranges[0];
  return sorted.length === 1 ? `line ${joined}` : `lines ${joined}`;
}

export function groupFeedbackLines(lines: string[]): string[] {
  const groups = new Map<string, { count: number; sample: string }>();
  for (const line of lines) {
    const key = line
      .replace(/#[\w:-]+/g, "#…")
      .replace(/"[^"]*"/g, '"…"')
      .replace(/\(line \d+\)/g, "(line N)");
    const existing = groups.get(key);
    if (existing) existing.count += 1;
    else groups.set(key, { count: 1, sample: line });
  }
  const values = [...groups.values()];
  const out = values
    .slice(0, 24)
    .map((g) => (g.count > 1 ? `${g.sample} (+${g.count - 1} more like this)` : g.sample));
  if (values.length > 24) out.push(`- ... (+${values.length - 24} more groups)`);
  return out;
}

export function buildSeedDeclaredParents(
  doc: DesignDocument,
  pendingParents: DeclaredParentMap | undefined,
  batchPage?: string
): DeclaredParentMap | undefined {
  if (!pendingParents || pendingParents.size === 0) return undefined;
  const seed: DeclaredParentMap = new Map();
  const activeId = doc.activePageId ?? getActivePage(doc).id;
  const batchPageId = resolveDslPageId(doc, batchPage) ?? activeId;
  const pages = doc.pages ?? [];
  for (const [pageId, childMap] of pendingParents.entries()) {
    if (childMap.size === 0) continue;
    seed.set(pageId, new Map(childMap));
    const page = pages.find((p) => p.id === pageId);
    if (page?.name) seed.set(page.name, new Map(childMap));
    if (pageId === batchPageId || pageId === activeId) {
      seed.set("", new Map(childMap));
    }
  }
  return seed.size > 0 ? seed : undefined;
}

function syncPendingParents(
  doc: DesignDocument,
  pendingParents: DeclaredParentMap,
  compiledParents: DeclaredParentMap | undefined,
  batchPage?: string
): void {
  const pages = doc.pages ?? [];
  for (const [pageId, childMap] of [...pendingParents.entries()]) {
    const page = pages.find((p) => p.id === pageId);
    if (!page) {
      pendingParents.delete(pageId);
      continue;
    }
    for (const [childId, binding] of [...childMap.entries()]) {
      if (findElementById(page.children, childId) || !findElementById(page.children, binding.parentId)) {
        childMap.delete(childId);
      }
    }
    if (childMap.size === 0) pendingParents.delete(pageId);
  }
  if (!compiledParents) return;
  const fallbackPageId = resolveDslPageId(doc, batchPage) ?? doc.activePageId ?? getActivePage(doc).id;
  for (const [rawPageKey, childMap] of compiledParents.entries()) {
    const canonicalPageId = resolveDslPageId(doc, rawPageKey || undefined) ?? fallbackPageId;
    const page = pages.find((p) => p.id === canonicalPageId);
    if (!page) continue;
    let bucket = pendingParents.get(canonicalPageId);
    for (const [childId, binding] of childMap.entries()) {
      if (!findElementById(page.children, binding.parentId) || findElementById(page.children, childId)) continue;
      if (!bucket) {
        bucket = new Map();
        pendingParents.set(canonicalPageId, bucket);
      }
      bucket.set(childId, binding);
    }
  }
}

const MAX_ADAPTED_NOTES = 6;

function summarizeAdaptedNotes(raw: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const note of raw) {
    const cleaned = note.trim();
    if (!cleaned) continue;
    counts.set(cleaned, (counts.get(cleaned) ?? 0) + 1);
  }
  return [...counts.entries()]
    .slice(0, MAX_ADAPTED_NOTES)
    .map(([msg, count]) => (count > 1 ? `${msg} (×${count})` : msg));
}

function findUnresolvedDeclaredChildren(
  doc: DesignDocument,
  compiledParents: DeclaredParentMap | undefined,
  seedParents: DeclaredParentMap | undefined,
  batchPage?: string,
  failedOrSkippedIds?: ReadonlySet<string>
): string[] {
  if (!compiledParents || compiledParents.size === 0) return [];
  const unresolved: Array<{ childId: string; parentId: string; pageLabel: string }> = [];
  const pages = doc.pages ?? [];
  const fallbackPageId = resolveDslPageId(doc, batchPage) ?? doc.activePageId ?? getActivePage(doc).id;
  const seen = new Set<string>();
  for (const [rawPageKey, childMap] of compiledParents.entries()) {
    const canonicalPageId = resolveDslPageId(doc, rawPageKey || undefined) ?? fallbackPageId;
    const page = pages.find((p) => p.id === canonicalPageId);
    if (!page) continue;
    const seeded = seedParents?.get(rawPageKey);
    for (const [childId, binding] of childMap.entries()) {
      if (seeded?.has(childId)) continue;
      if (failedOrSkippedIds?.has(childId)) continue;
      if (!findElementById(page.children, binding.parentId)) continue;
      if (findElementById(page.children, childId)) continue;
      const key = `${canonicalPageId}::${binding.parentId}::${childId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unresolved.push({ childId, parentId: binding.parentId, pageLabel: page.name ?? page.id });
    }
  }
  if (unresolved.length === 0) return [];
  if (unresolved.length === 1 && (!failedOrSkippedIds || failedOrSkippedIds.size === 0)) {
    const u = unresolved[0];
    return [
      `unresolved child #${u.childId} referenced by #${u.parentId} on "${u.pageLabel}" (not found in document or this batch — create it with "in #${u.parentId}" or move an existing node with "@move #${u.childId} in #${u.parentId};")`
    ];
  }
  const sample = unresolved
    .slice(0, 8)
    .map((u) => `#${u.childId}`)
    .join(", ");
  const extra = unresolved.length > 8 ? ` (+${unresolved.length - 8} more)` : "";
  const parents = [...new Set(unresolved.map((u) => `#${u.parentId}`))].slice(0, 4).join(", ");
  const cascadeNote =
    failedOrSkippedIds && failedOrSkippedIds.size > 0
      ? " (likely cascaded from failed blocks in this batch)"
      : "";
  return [
    `unresolved children (${unresolved.length}): ${sample}${extra} referenced by ${parents}${cascadeNote} — fix failed blocks or create them with "in <parent>"`
  ];
}

export async function runFlatDslBatches(
  currentDoc: DesignDocument,
  batches: readonly FlatDslBatchInput[],
  opts?: { pendingParents?: DeclaredParentMap; turnImages?: readonly string[] }
): Promise<FlatDslRunOutput> {
  let workingDoc = currentDoc;
  const allAppliedIds = new Set<string>();
  const allDiagnostics: DslDiagnostic[] = [];
  const allBlockResults: DslBlockResult[] = [];
  const allWarnings: string[] = [];
  const allAdaptedRaw: string[] = [];
  let appliedCount = 0;
  let visualChanged = false;
  let failedCount = 0;
  let skippedCount = 0;
  let lastPageId: string | undefined;
  let explicitPageSwitch = false;

  for (const batch of batches) {
    const seedParents = buildSeedDeclaredParents(workingDoc, opts?.pendingParents, batch.page);
    const compiled = compileFlatDsl(batch.code, {
      initialPage: batch.page,
      ...(seedParents ? { declaredParents: seedParents } : {})
    });
    allDiagnostics.push(...compiled.diagnostics);
    for (const d of compiled.diagnostics) {
      if (d.severity === "info" && d.message) allAdaptedRaw.push(d.message);
    }

    const resolvedBlocks: CompiledBlock[] = [];
    for (const block of compiled.blocks) {
      const hasMedia = block.ops.some((op) => typeof op.op === "string" && ASYNC_MEDIA_OPS.has(op.op));
      if (!hasMedia) {
        resolvedBlocks.push(block);
        continue;
      }
      const resolved = await resolveHtmlAssetsInOps(workingDoc, block.ops, { turnImages: opts?.turnImages });
      if (resolved.unresolved.length > 0) {
        for (const item of resolved.unresolved) {
          allWarnings.push(`#${block.blockId}: unresolved asset ${item}`);
        }
      }
      workingDoc = resolved.doc;
      resolvedBlocks.push({
        ...block,
        ops: resolved.ops as Array<Record<string, unknown>>
      });
    }

    const beforeBatch = workingDoc;
    const res = sandboxApplyDslBlocks(workingDoc, resolvedBlocks);
    const batchDiff = diffDocuments(beforeBatch, res.doc);
    const docMetaChanged =
      beforeBatch.tokens !== res.doc.tokens ||
      beforeBatch.styles !== res.doc.styles ||
      beforeBatch.shaders !== res.doc.shaders ||
      beforeBatch.activeTheme !== res.doc.activeTheme ||
      beforeBatch.activeNumberMode !== res.doc.activeNumberMode ||
      (beforeBatch.pages?.length ?? 0) !== (res.doc.pages?.length ?? 0) ||
      (beforeBatch.pages ?? []).some((p, i) => {
        const nextP = res.doc.pages?.[i];
        return !nextP || p.id !== nextP.id || p.name !== nextP.name || p.background !== nextP.background;
      });
    if (
      batchDiff.elements.added.length > 0 ||
      batchDiff.elements.removed.length > 0 ||
      batchDiff.elements.modified.length > 0 ||
      docMetaChanged
    ) {
      visualChanged = true;
    }
    workingDoc = res.doc;
    const hadExplicitDirective = Boolean(compiled.pageScope && compiled.pageScope !== batch.page);
    if (hadExplicitDirective) explicitPageSwitch = true;
    const onlyExtract = compiled.blocks.length > 0 && compiled.blocks.every((b) => b.kind === "extract");
    const scopeRef = hadExplicitDirective ? compiled.pageScope : onlyExtract ? undefined : (compiled.pageScope ?? batch.page);
    if (scopeRef) {
      const scopedPageId = resolveDslPageId(workingDoc, scopeRef);
      if (scopedPageId) lastPageId = scopedPageId;
    }
    const failedOrSkippedIds = new Set<string>();
    for (const d of compiled.diagnostics) {
      if (d.severity === "error" && d.blockId) failedOrSkippedIds.add(d.blockId);
    }
    for (const r of res.results) {
      if (!r.ok && r.blockId) failedOrSkippedIds.add(r.blockId);
    }
    const unresolvedChildren = findUnresolvedDeclaredChildren(
      workingDoc,
      compiled.declaredParents,
      seedParents,
      batch.page,
      failedOrSkippedIds
    );
    if (unresolvedChildren.length > 0) allWarnings.push(...unresolvedChildren);
    if (opts?.pendingParents) {
      syncPendingParents(workingDoc, opts.pendingParents, compiled.declaredParents, batch.page);
    }
    appliedCount += res.appliedCount;
    failedCount += res.failedCount;
    skippedCount += res.skippedCount;
    for (const id of res.appliedIds) allAppliedIds.add(id);
    if (res.warnings.length > 0) allWarnings.push(...res.warnings);
    for (const r of res.results) {
      if (r.notes && r.notes.length > 0) allAdaptedRaw.push(...r.notes);
    }
    allBlockResults.push(...res.results);
  }

  const parseErrors = allDiagnostics.filter((d) => d.severity === "error");
  const totalFailed = failedCount + parseErrors.length;
  const hadFailures = totalFailed > 0 || skippedCount > 0;
  const appliedBlocks = allBlockResults.filter((r) => r.ok);
  const committedIds = [...new Set(appliedBlocks.map((r) => r.blockId))];
  const failed: FlatDslFailureEntry[] = [];
  const feedbackLines: string[] = [];
  const errorLineNumbers: number[] = [];

  for (const diag of parseErrors) {
    const blockId = diag.blockId || "syntax";
    const target = diag.blockId ? `#${diag.blockId}` : "syntax";
    errorLineNumbers.push(diag.line);
    failed.push({
      blockId,
      line: diag.line,
      error: diag.message,
      ...(diag.hint ? { hint: diag.hint } : {})
    });
    feedbackLines.push(`- ${target} (line ${diag.line}): ${diag.message}${diag.hint ? ` [hint: ${diag.hint}]` : ""}`);
  }
  for (const r of allBlockResults) {
    if (r.ok) continue;
    errorLineNumbers.push(r.line);
    if (r.skipped) {
      failed.push({
        blockId: r.blockId,
        line: r.line,
        skipped: true,
        ...(r.reason ? { reason: r.reason } : {})
      });
      feedbackLines.push(`- #${r.blockId} (line ${r.line}): skipped (${r.reason})`);
    } else {
      failed.push({
        blockId: r.blockId,
        line: r.line,
        ...(r.error ? { error: r.error } : {}),
        ...(r.hint ? { hint: r.hint } : {})
      });
      feedbackLines.push(`- #${r.blockId} (line ${r.line}): ${r.error}${r.hint ? ` [hint: ${r.hint}]` : ""}`);
    }
  }

  const keptLines = appliedBlocks.length > 0 ? formatLineRanges(appliedBlocks.map((r) => r.line)) : undefined;
  const failedLines = errorLineNumbers.length > 0 ? formatLineRanges(errorLineNumbers) : undefined;
  const feedbackSummary = hadFailures ? groupFeedbackLines(feedbackLines).join("\n") : "";
  const errorSignature = hadFailures ? `flat_dsl::${feedbackLines[0] ?? `${totalFailed} failed`}` : undefined;

  const adapted = summarizeAdaptedNotes(allAdaptedRaw);
  return {
    doc: workingDoc,
    appliedIds: allAppliedIds,
    appliedCount,
    failedCount: totalFailed,
    skippedCount,
    hadFailures,
    visualChanged,
    diagnostics: allDiagnostics,
    blockResults: allBlockResults,
    failed,
    warnings: allWarnings,
    adapted,
    committedIds,
    ...(lastPageId ? { pageId: lastPageId } : {}),
    ...(explicitPageSwitch ? { explicitPageSwitch: true } : {}),
    ...(keptLines ? { keptLines } : {}),
    ...(failedLines ? { failedLines } : {}),
    feedbackSummary,
    ...(errorSignature ? { errorSignature } : {})
  };
}
