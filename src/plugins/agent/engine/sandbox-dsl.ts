import type { DesignDocument } from "../../../core/dsl/types";
import { deepEqual, findElementById, getActivePage } from "../../_host";
import type { CompiledBlock } from "../../_shared/agent-core/flat-dsl";
import { applyOps } from "../../_shared/agent-core/ops/apply-ops";
import { collectTouchedIds, sandboxValidateCandidate } from "./sandbox-commit";
import { applyKnownRenames } from "./op-renames";

export interface DslBlockResult {
  blockId: string;
  line: number;
  ok: boolean;
  skipped?: boolean;
  ids?: string[];
  property?: string;
  error?: string;
  hint?: string;
  reason?: string;
  warnings?: string[];
  notes?: string[];
}

export interface SandboxDslResult {
  ok: boolean;
  doc: DesignDocument;
  appliedIds: Set<string>;
  results: DslBlockResult[];
  appliedCount: number;
  failedCount: number;
  skippedCount: number;
  warningsCount: number;
  warnings: string[];
}

export interface SandboxDslOptions {
  resolvePageId?: (page: string) => string | undefined;
}

function withActivePage(doc: DesignDocument, pageId: string | undefined): DesignDocument {
  if (!pageId || doc.activePageId === pageId) return doc;
  const exists = (doc.pages ?? []).some((p) => p.id === pageId);
  return exists ? { ...doc, activePageId: pageId } : doc;
}

export function resolveDslPageId(doc: DesignDocument, pageRef: string | undefined): string | undefined {
  if (!pageRef) return undefined;
  const pages = doc.pages ?? [];
  const byId = pages.find((p) => p.id === pageRef);
  if (byId) return byId.id;
  const exact = pages.find((p) => p.name === pageRef);
  if (exact) return exact.id;
  const ci = pages.find((p) => p.name.toLowerCase() === pageRef.toLowerCase());
  return ci?.id;
}

export function sandboxApplyDslBlocks(
  doc: DesignDocument,
  blocks: readonly CompiledBlock[],
  opts?: SandboxDslOptions
): SandboxDslResult {
  let fallbackActivePageId = doc.activePageId;
  let workingDoc = doc;
  const appliedIds = new Set<string>();
  const failedCreatedIds = new Set<string>();
  const results: DslBlockResult[] = [];
  const allWarnings: string[] = [];
  let warningsCount = 0;
  const resolvePage = opts?.resolvePageId ?? ((ref: string) => resolveDslPageId(workingDoc, ref));

  for (const block of blocks) {
    const blockedBy = block.dependsOnIds.find((dep) => failedCreatedIds.has(dep));
    if (blockedBy) {
      for (const cid of block.createsIds) failedCreatedIds.add(cid);
      results.push({
        blockId: block.blockId,
        line: block.line,
        ok: false,
        skipped: true,
        reason: `depends on failed #${blockedBy}`
      });
      continue;
    }

    const scopedPageId = block.page ? resolvePage(block.page) : fallbackActivePageId;
    if (block.page && !scopedPageId) {
      for (const cid of block.createsIds) failedCreatedIds.add(cid);
      const available = (workingDoc.pages ?? [])
        .slice(0, 6)
        .map((p) => `${p.name ?? p.id} (${p.id})`)
        .join(", ");
      results.push({
        blockId: block.blockId,
        line: block.line,
        ok: false,
        error: `no page matching "${block.page}"`,
        hint: `@page only targets an existing page; available: ${available || "none"}. Omit @page to use the current page.`
      });
      continue;
    }

    const beforeBlock = withActivePage(workingDoc, scopedPageId);
    const renamedOps = applyKnownRenames(block.ops);
    const renameNotes = [
      ...new Set(
        renamedOps.renamed.map((r) =>
          r.from === "align" || r.from === "justify"
            ? `"${r.from}" folded into "${r.to}"`
            : `renamed "${r.from}" to "${r.to}"`
        )
      )
    ];
    const applied = applyOps(beforeBlock, renamedOps.ops);
    const failedOutcome = applied.outcomes.find((o) => !o.ok);
    if (failedOutcome) {
      for (const cid of block.createsIds) failedCreatedIds.add(cid);
      const hintMatch = /\(did you mean\s+([^?]+)\?\)|Hint:\s*(.+)$/i.exec(failedOutcome.detail);
      const missingPatch =
        block.kind === "patch" ? /^no element with id "([^"]+)"$/.exec(failedOutcome.detail) : null;
      const strayMarginAuto = /margin: "auto"/.test(failedOutcome.detail);
      const rawDetail = (failedOutcome.detail ?? "").trim();
      const opPrefix = `${failedOutcome.op}:`;
      const cleanedDetail = rawDetail.toLowerCase().startsWith(opPrefix.toLowerCase())
        ? rawDetail.slice(opPrefix.length).trim()
        : rawDetail;
      const formattedError = cleanedDetail
        ? `${failedOutcome.op}: ${cleanedDetail}`
        : `${failedOutcome.op}: failed with no detail (block #${block.blockId})`;
      results.push({
        blockId: block.blockId,
        line: block.line,
        ok: false,
        error: formattedError,
        ...(missingPatch
          ? {
              hint: `A bare #id { ... } block only patches existing elements; to create #${missingPatch[1]} add its type, e.g. #${missingPatch[1]} frame "Name" { ... } (or text/icon/rect/...)`
            }
          : strayMarginAuto
            ? {
                hint:
                  "margin:auto on one side is unsupported; use justify-content on the flex container or a spacer, and parent the node at creation time via in #parent or parent: #parent;"
              }
            : hintMatch
              ? { hint: (hintMatch[1] ?? hintMatch[2] ?? "").trim() }
              : {})
      });
      continue;
    }

    const touched = collectTouchedIds(block.ops, applied.outcomes);
    const validated = sandboxValidateCandidate(beforeBlock, applied.doc, touched);
    if (!validated.ok) {
      for (const cid of block.createsIds) failedCreatedIds.add(cid);
      const firstFail = validated.failures[0];
      const duplicateId = firstFail ? /^id "([^"]+)" is already used/.exec(firstFail.message) : null;
      results.push({
        blockId: block.blockId,
        line: block.line,
        ok: false,
        ...(firstFail?.property ? { property: firstFail.property } : {}),
        error: firstFail?.message ?? validated.errors[0]?.message ?? "validation failed",
        ...(firstFail?.suggestion
          ? { hint: `did you mean ${firstFail.suggestion}?` }
          : duplicateId
            ? { hint: `#${duplicateId[1]} already exists; use bare #${duplicateId[1]} { ... } to patch, or @replace #${duplicateId[1]} <type> { ... } to replace` }
            : validated.errors[0]?.hint
              ? { hint: validated.errors[0].hint }
              : {})
      });
      continue;
    }

    const blockWarnings: string[] = [];
    const blockNotes: string[] = [...renameNotes];
    for (const o of applied.outcomes) {
      if (
        /matched master default|cannot take children|could not move|already match \(unchanged\)/i.test(o.detail)
      ) {
        blockWarnings.push(`${o.id ? `#${o.id}` : `#${block.blockId}`}: ${o.detail}`);
      }
      if (o.notes && o.notes.length > 0) {
        for (const note of o.notes) {
          if (/ignored non-overridable/i.test(note)) {
            blockWarnings.push(`${o.id ? `#${o.id}` : `#${block.blockId}`}: ${note}`);
          } else {
            blockNotes.push(note);
          }
        }
      }
    }
    if (block.kind === "patch" && blockWarnings.length === 0) {
      const targetPageId = scopedPageId ?? beforeBlock.activePageId;
      const beforePage = (beforeBlock.pages ?? []).find((p) => p.id === targetPageId) ?? getActivePage(beforeBlock);
      const afterPage = (validated.doc.pages ?? []).find((p) => p.id === targetPageId) ?? getActivePage(validated.doc);
      const beforeKids = beforePage.children;
      const afterKids = afterPage.children;
      const outcomeReportedChange = applied.outcomes.some(
        (o) =>
          o.ok &&
          !/matched master default|:\s*no change\s*$/i.test(o.detail) &&
          /^override on "/i.test(o.detail)
      );
      const unchanged =
        touched.size > 0 &&
        !outcomeReportedChange &&
        deepEqual(beforeKids, afterKids) &&
        [...touched].every((id) => {
          const prev = findElementById(beforeKids, id);
          const next = findElementById(afterKids, id);
          return prev !== undefined && next !== undefined && deepEqual(prev, next);
        });
      if (unchanged) {
        blockWarnings.push(`#${block.blockId}: patch made no change (values already matched)`);
      }
    }
    if (blockWarnings.length > 0) allWarnings.push(...blockWarnings);

    if (!(validated.doc.pages ?? []).some((p) => p.id === fallbackActivePageId)) {
      fallbackActivePageId = validated.doc.activePageId;
    }
    workingDoc = withActivePage(validated.doc, fallbackActivePageId);
    warningsCount += validated.warningsCount;
    const ids = [...new Set([...block.createsIds, ...touched])];
    for (const id of ids) appliedIds.add(id);
    results.push({
      blockId: block.blockId,
      line: block.line,
      ok: true,
      ids,
      ...(blockWarnings.length > 0 ? { warnings: blockWarnings } : {}),
      ...(blockNotes.length > 0 ? { notes: blockNotes } : {})
    });
  }

  const appliedCount = results.filter((r) => r.ok).length;
  const failedCount = results.filter((r) => !r.ok && !r.skipped).length;
  const skippedCount = results.filter((r) => r.skipped).length;
  return {
    ok: failedCount === 0 && skippedCount === 0,
    doc: workingDoc,
    appliedIds,
    results,
    appliedCount,
    failedCount,
    skippedCount,
    warningsCount,
    warnings: allWarnings
  };
}
