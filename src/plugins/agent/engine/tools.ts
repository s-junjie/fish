import type { CheckReport } from "../../../core/check-report-core";
import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import { flattenElements, measureElement, normalizeRuntimeDocument, resolvePageExportBounds, runCheckWith, withActivePage } from "../../_host";
import { buildSceneBrief } from "../../_shared/agent-core/brief";
import { inspectElement, type Inspection } from "../../_shared/agent-core/inspect";
import {
  projectQueryHits,
  queryNodes,
  queryNodesGrouped,
  type NodeQueryFilter,
  type QueryField,
  type QueryGroupBy
} from "../../_shared/agent-core/query";
import { lookupSchema } from "../../_shared/agent-core/schema-lookup";
import { formatJsonErrorContext, parseLenientToolJson } from "../transport/tool-json";
import { resolveHtmlAssetsInOps } from "./asset-resolver";
import {
  extractFishDslFences,
  FLAT_DSL_GRAMMAR,
  printElementsToFlatDsl,
  type DeclaredParentMap
} from "../../_shared/agent-core/flat-dsl";
import { findElementById, getActivePage } from "../../_host";
import { executeCommentsTool } from "./comment-tool";
import { runFlatDslBatches } from "./dsl-exec";
import { DSL_GUIDE_TOPICS, readDslGuideSection } from "./dsl-guide";
import { applyBrowserInsertHtmlOp, hasRealDomLayout } from "./html-import-bridge";
import { buildLayoutWarnings } from "./layout-receipt";
import { resolvePageScope } from "./page-scope";
import { annotatePreviewDataUrl, collectPreviewAnnotationBoxes } from "./preview-annotate";
import {
  collectTouchedIds,
  sandboxApplyOps,
  sandboxValidateCandidate,
  summarizeCheckReport,
  summarizeNewCheckReport,
  type SandboxApplyResult,
  type SandboxFailure
} from "./sandbox-commit";
import { salvageTruncatedDslFromRaw } from "./stream-dsl-arg";
import { applyKnownRenames } from "./op-renames";
import type { OpOutcome } from "../../_shared/agent-core/ops/apply-ops";
import { AGENT_TOOLS } from "./tool-schemas";

export { AGENT_TOOLS } from "./tool-schemas";

const AGENT_TOOL_NAMES = new Set(AGENT_TOOLS.map((tool) => tool.name));

export async function waitForDomRender(timeoutMs = 200): Promise<void> {
  if (typeof requestAnimationFrame !== "function") return;
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });
}

function compactOutcomes(outcomes: OpOutcome[]): Array<Record<string, unknown>> {
  return outcomes.map((o) => ({
    op: o.op,
    ...(o.id ? { id: o.id } : {}),
    ...(o.ids && o.ids.length > 1 ? { ids: o.ids } : {})
  }));
}

function failureTargetLabel(failure: SandboxFailure): string {
  return [
    failure.opIndex !== undefined ? `op[${failure.opIndex}]` : "",
    failure.op ? `(${failure.op})` : "",
    failure.elementId ? `on "${failure.elementId}"` : ""
  ]
    .filter(Boolean)
    .join(" ");
}

function applyOpsFailureHint(failures: readonly SandboxFailure[]): string {
  const first = failures[0];
  if (!first) return "Nothing was applied. Fix the batch and retry.";
  const target = failureTargetLabel(first) || "the batch";
  let action = "";
  if (first.suggestion && first.property && first.suggestion !== first.property) {
    action = `use "${first.suggestion}" instead of "${first.property}"`;
  } else if (first.suggestion) {
    action = `did you mean "${first.suggestion}"?`;
  } else {
    action = first.message.slice(0, 140);
  }
  const more = failures.length > 1 ? ` (+${failures.length - 1} more in failed[])` : "";
  return `Nothing was applied (rolled back). Fix ${target}: ${action}.${more}`;
}

function rejectedBatchOutput(
  res: Pick<SandboxApplyResult, "failures" | "lossyRepairs" | "errors">,
  extra: Record<string, unknown> = {},
  error = "Sandbox rejected the batch"
): string {
  return toolError(error, applyOpsFailureHint(res.failures), {
    sandboxRejected: true,
    rolledBack: true,
    applied: 0,
    outcomes: [],
    failed: res.failures,
    lossyRepairs: res.lossyRepairs,
    errors: res.errors,
    ...extra
  });
}

export interface ToolExecContext {
  host: PluginHostContext;
  selectedIds: ReadonlySet<string>;
  beforeDoc?: DesignDocument;
  getTouchedIds?: () => ReadonlySet<string>;
  recordTouchedIds?: (ids: Iterable<string>) => void;
  pendingParents?: DeclaredParentMap;
  getDoc: () => DesignDocument;
  setDoc: (next: DesignDocument) => void;
  tx: PluginTransactionHandle;
  markDirty: () => void;
  onImageCaptured?: (dataUrl: string, annotated?: boolean) => void;
  guardToolCall?: (name: string, args: Record<string, unknown>) => string | null;
  recordToolCall?: (name: string, args: Record<string, unknown>) => void;
  signal?: AbortSignal;
}

function sanitizeInlinePayload(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (value.startsWith("data:")) return "[data-uri omitted]";
    if ((key === "d" || key === "html" || key === "src" || key === "uri") && value.length > 240) {
      return `${value.slice(0, 120)}… (${value.length} chars)`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeInlinePayload(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "network" && v && typeof v === "object") {
        out[k] = "[vector-network omitted]";
        continue;
      }
      out[k] = sanitizeInlinePayload(v, k);
    }
    return out;
  }
  return value;
}

function compactChildForAgent(c: Record<string, unknown>, depth: number): Record<string, unknown> {
  if (depth <= 1) {
    return {
      id: c.id,
      name: c.name ?? "",
      type: c.type,
      ...(c.width !== undefined ? { width: c.width } : {}),
      ...(c.height !== undefined ? { height: c.height } : {})
    };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(c)) {
    if (k === "children" && Array.isArray(v)) {
      out.children = (v as Array<Record<string, unknown>>).slice(0, 24).map((child) => compactChildForAgent(child, depth - 1));
      if (v.length > 24) out.childrenTruncated = v.length - 24;
      continue;
    }
    out[k] = sanitizeInlinePayload(v, k);
  }
  return out;
}

function compactInspectionForAgent(found: Inspection, depth = 1): Inspection {
  if (!found.css) return found;
  const maxChildren = depth > 1 ? 24 : 32;
  const cssCopy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(found.css)) {
    if (k === "children" && Array.isArray(v)) {
      cssCopy.children = (v as Array<Record<string, unknown>>)
        .slice(0, maxChildren)
        .map((c) => compactChildForAgent(c, depth));
      if (v.length > maxChildren) cssCopy.childrenTruncated = v.length - maxChildren;
      continue;
    }
    cssCopy[k] = sanitizeInlinePayload(v, k);
  }
  return { ...found, css: cssCopy };
}

export function parseOpsArray(raw: unknown): { ok: true; ops: unknown[] } | { ok: false; error: string; hint: string } {
  let value = raw;
  if (typeof value === "string") {
    const parsed = parseLenientToolJson(value);
    if (!parsed.ok) {
      return {
        ok: false,
        error: `apply_ops received \`ops\` as an invalid JSON string (${parsed.error}).`,
        hint: "Pass `ops` as a JSON array of op objects (or split nested ops into smaller batches), checking the highlighted `>>>...<<<` bracket/token."
      };
    }
    value = parsed.value;
  }
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      error: `apply_ops requires a non-empty \`ops: [...]\` array (received ${Array.isArray(value) ? "empty array" : typeof raw}).`,
      hint: "Pass `ops` as a JSON array of operation objects, each with an `op` key."
    };
  }
  return { ok: true, ops: value };
}

export function toolError(error: string, hint: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ok: false, error, hint, ...extra });
}

function readPageParam(args: Record<string, unknown>): string | undefined {
  return typeof args.pageId === "string" && args.pageId.trim() ? args.pageId.trim() : undefined;
}

function filterReportToPageIds(report: CheckReport, pageIds: ReadonlySet<string>): CheckReport {
  const findings = report.findings.filter((f) => Boolean(f.elementId && pageIds.has(f.elementId)));
  const counts = { ...report.counts };
  counts.error = findings.filter((f) => f.level === "error").length;
  counts.warning = findings.filter((f) => f.level === "warning").length;
  counts.info = findings.filter((f) => f.level === "info").length;
  return { ...report, ok: counts.error === 0, counts, findings };
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  exec: ToolExecContext
): Promise<{ output: string; ok: boolean; mutating?: boolean }> {
  if (AGENT_TOOL_NAMES.has(name)) {
    const blocked = exec.guardToolCall?.(name, args);
    if (blocked) return { ok: false, output: blocked };
  }
  const res = await runAgentTool(name, args, exec);
  if (res.ok && AGENT_TOOL_NAMES.has(name)) exec.recordToolCall?.(name, args);
  return res;
}

async function runAgentTool(
  name: string,
  args: Record<string, unknown>,
  exec: ToolExecContext
): Promise<{ output: string; ok: boolean; mutating?: boolean }> {
  const doc = exec.getDoc();
  const pageParam = readPageParam(args);

  switch (name) {
    case "get_brief": {
      const maxDepth = typeof args.maxDepth === "number" ? args.maxDepth : 2;
      const scope = resolvePageScope(doc, pageParam);
      if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
      const brief = buildSceneBrief(doc, {
        selectedIds: exec.selectedIds,
        comments: exec.host.comments?.getDocument(),
        maxDepth,
        ...(scope.page ? { pageId: scope.page.id } : {})
      });
      return { ok: true, output: JSON.stringify(brief) };
    }

    case "inspect_node": {
      const rawIds = Array.isArray(args.ids)
        ? args.ids.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).map((x) => x.trim()).slice(0, 6)
        : [];
      const singleId = typeof args.id === "string" ? args.id.trim() : "";
      if (!singleId && rawIds.length === 0) {
        return { ok: false, output: toolError("inspect_node requires `id` or `ids`", "Pass one element `id` or up to 6 `ids`; use query_nodes to find ids first.") };
      }
      const scope = resolvePageScope(doc, pageParam);
      if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
      const depth = typeof args.depth === "number" && Number.isFinite(args.depth)
        ? Math.max(1, Math.min(4, Math.floor(args.depth)))
        : 1;
      const formatOne = (targetId: string) => {
        const found = inspectElement(doc, targetId, {
          allSlots: Boolean(args.allSlots),
          ...(pageParam ? { pageId: scope.page.id } : {})
        });
        if (!found) return null;
        if (args.format === "json") {
          return compactInspectionForAgent(found, depth);
        }
        let targetEl = findElementById(getActivePage(scope.scoped).children, targetId);
        if (!targetEl && !pageParam) {
          for (const p of doc.pages ?? []) {
            targetEl = findElementById(p.children ?? [], targetId);
            if (targetEl) break;
          }
        }
        const dsl = targetEl
          ? printElementsToFlatDsl([targetEl], doc, { maxDepth: depth })
          : "";
        return {
          id: found.id,
          name: found.name,
          type: found.type,
          page: found.page,
          box: found.box,
          ...(found.flow ? { flow: found.flow } : {}),
          dsl,
          ...(found.instance ? { instance: found.instance } : {})
        };
      };
      if (rawIds.length > 0 && !singleId) {
        const nodes: unknown[] = [];
        const missing: string[] = [];
        for (const tid of rawIds) {
          const item = formatOne(tid);
          if (item) nodes.push(item);
          else missing.push(tid);
        }
        if (nodes.length === 0) {
          return {
            ok: false,
            output: toolError(
              `No elements found for ids: ${missing.join(", ")}`,
              pageParam
                ? `None of those ids exist on page "${scope.page.name ?? scope.page.id}"; use query_nodes with pageId to locate them.`
                : "Use query_nodes to locate valid element ids first."
            )
          };
        }
        return {
          ok: true,
          output: JSON.stringify({ count: nodes.length, nodes, ...(missing.length > 0 ? { missing } : {}) })
        };
      }
      const item = formatOne(singleId);
      if (!item) {
        return {
          ok: false,
          output: toolError(
            `No element with id "${singleId}"`,
            pageParam
              ? `No element "${singleId}" on page "${scope.page.name ?? scope.page.id}"; use query_nodes with pageId to locate it.`
              : "Use query_nodes to locate a valid element id first."
          )
        };
      }
      return { ok: true, output: JSON.stringify(item) };
    }

    case "query_nodes": {
      const scope = resolvePageScope(doc, pageParam);
      if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
      const rawGroupBy = typeof args.groupBy === "string" && args.groupBy.trim() ? args.groupBy.trim() : undefined;
      const VALID_GROUPS: ReadonlySet<string> = new Set(["type", "fill", "stroke", "fontSize", "parentId"]);
      if (rawGroupBy && !VALID_GROUPS.has(rawGroupBy)) {
        return {
          ok: false,
          output: toolError(
            `Unknown groupBy "${rawGroupBy}"`,
            "Pass groupBy as one of: type, fill, stroke, fontSize, parentId."
          )
        };
      }
      const VALID_FIELDS: ReadonlySet<string> = new Set(["id", "name", "type", "parentId", "box", "text", "fill", "stroke"]);
      const fields = Array.isArray(args.fields)
        ? args.fields.filter((f): f is QueryField => typeof f === "string" && VALID_FIELDS.has(f))
        : undefined;
      const filter: NodeQueryFilter = {
        ...(args as NodeQueryFilter),
        ...(pageParam ? { pageId: scope.page.id } : {}),
        ...(fields && fields.length > 0 ? { fields } : {})
      };
      if (rawGroupBy) {
        const grouped = queryNodesGrouped(doc, { ...filter, groupBy: rawGroupBy as QueryGroupBy });
        return { ok: true, output: JSON.stringify(grouped) };
      }
      const hits = queryNodes(doc, filter);
      const nodes = fields && fields.length > 0 ? projectQueryHits(hits, fields) : hits;
      return { ok: true, output: JSON.stringify({ count: hits.length, nodes }) };
    }

    case "edit_canvas": {
      let rawDsl = typeof args.dsl === "string" ? args.dsl : "";
      let effectivePageParam = pageParam;
      let truncated = false;
      if (typeof args._raw === "string") {
        const recovered = parseLenientToolJson(args._raw);
        if (
          recovered.ok &&
          recovered.value &&
          typeof recovered.value === "object" &&
          !Array.isArray(recovered.value)
        ) {
          const obj = recovered.value as { dsl?: unknown; pageId?: unknown };
          rawDsl = typeof obj.dsl === "string" ? obj.dsl : "";
          if (!effectivePageParam && typeof obj.pageId === "string" && obj.pageId.trim()) {
            effectivePageParam = obj.pageId.trim();
          }
        } else {
          const salvaged = salvageTruncatedDslFromRaw(args._raw);
          if (!salvaged) {
            const detail = formatJsonErrorContext(args._raw, String(args._parseError ?? "truncated or malformed JSON"));
            return {
              ok: false,
              mutating: true,
              output: toolError(
                `edit_canvas arguments could not be parsed (${detail}).`,
                "Emit a compact `edit_canvas` call with valid JSON and a non-empty `dsl` string; split large layouts into smaller sections.",
                { truncatedOrMalformedJson: true }
              )
            };
          }
          rawDsl = salvaged.dsl;
          if (!effectivePageParam && salvaged.pageId) effectivePageParam = salvaged.pageId;
          truncated = salvaged.truncated;
        }
      }
      if (effectivePageParam) {
        const scope = resolvePageScope(doc, effectivePageParam);
        if (!scope.ok) {
          return {
            ok: false,
            mutating: true,
            output: toolError(scope.error, scope.hint, { pages: scope.pages })
          };
        }
        effectivePageParam = scope.page.id;
      }
      if (!rawDsl.trim()) {
        return {
          ok: false,
          mutating: true,
          output: toolError(
            "edit_canvas requires a non-empty `dsl` string",
            "Pass Flat DSL statements in `dsl` without markdown ```fish fences (use single quotes to avoid JSON escaping)."
          )
        };
      }
      const fenced = extractFishDslFences(rawDsl);
      const batches =
        fenced.length > 0
          ? fenced.map((f) => ({ code: f.code, page: f.page ?? effectivePageParam }))
          : [{ code: rawDsl, page: effectivePageParam }];
      const run = await runFlatDslBatches(doc, batches, { pendingParents: exec.pendingParents });
      if (run.appliedCount > 0) {
        exec.setDoc(run.doc);
        exec.tx.preview(run.doc);
        exec.markDirty();
        exec.recordTouchedIds?.(run.appliedIds);
      }
      const truncHint = truncated
        ? "Output was truncated; earlier complete blocks were applied — continue with the remaining blocks."
        : "";
      const layoutWarnings = run.appliedCount > 0 ? buildLayoutWarnings(run.doc, run.appliedIds) : [];
      const warnings = run.warnings.slice(0, 8);
      if (!run.hadFailures) {
        return {
          ok: true,
          mutating: true,
          output: JSON.stringify({
            ok: true,
            appliedCount: run.appliedCount,
            failedCount: 0,
            skippedCount: 0,
            appliedIds: [...run.appliedIds],
            visualChanged: run.visualChanged,
            ...(warnings.length > 0 ? { warnings } : {}),
            ...(layoutWarnings.length > 0 ? { layoutWarnings } : {}),
            ...(truncated ? { truncated: true, hint: truncHint } : {})
          })
        };
      }
      const idPreview =
        run.committedIds.length > 0
          ? ` (${run.committedIds.slice(0, 12).map((id) => (id.startsWith(":") || id.startsWith("page:") ? id : `#${id}`)).join(", ")}${run.committedIds.length > 12 ? `, +${run.committedIds.length - 12} more` : ""})`
          : "";
      const baseHint = run.keptLines
        ? `Already committed and kept (do NOT re-emit): ${run.keptLines}${idPreview}. Fix and send only ${run.failedLines ?? "the failed lines"} in the next edit_canvas call.`
        : `Nothing was applied. Fix ${run.failedLines ?? "the errors below"} and retry edit_canvas.`;
      const errorMsg =
        run.appliedCount > 0
          ? `Flat DSL partially applied: ${run.appliedCount} applied, ${run.failedCount} failed, ${run.skippedCount} skipped.`
          : `Flat DSL failed: ${run.failedCount} failed, ${run.skippedCount} skipped.`;
      return {
        ok: false,
        mutating: true,
        output: JSON.stringify({
          ok: false,
          error: errorMsg,
          hint: truncHint ? `${baseHint} ${truncHint}` : baseHint,
          appliedCount: run.appliedCount,
          failedCount: run.failedCount,
          skippedCount: run.skippedCount,
          visualChanged: run.visualChanged,
          ...(run.appliedIds.size > 0 ? { appliedIds: [...run.appliedIds] } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(layoutWarnings.length > 0 ? { layoutWarnings } : {}),
          ...(run.keptLines ? { keptLines: run.keptLines } : {}),
          ...(run.failedLines ? { failedLines: run.failedLines } : {}),
          ...(truncated ? { truncated: true } : {}),
          failed: run.failed
        })
      };
    }

    case "apply_ops": {
      let effectiveOps: unknown = args.ops;
      if (typeof args._raw === "string") {
        const recovered = parseLenientToolJson(args._raw);
        if (
          recovered.ok &&
          recovered.value &&
          typeof recovered.value === "object" &&
          !Array.isArray(recovered.value) &&
          "ops" in recovered.value
        ) {
          effectiveOps = (recovered.value as { ops: unknown }).ops;
        } else {
          const detail = formatJsonErrorContext(args._raw, String(args._parseError ?? "truncated or malformed JSON"));
          return {
            ok: false,
            mutating: true,
            output: toolError(
              `Tool arguments JSON could not be parsed (${detail}). Emit valid JSON with \`ops: [...]\`; split large HTML into smaller sections if needed.`,
              "Keep each apply_ops call compact, split large HTML/batches into smaller ops, and fix any highlighted `>>>...<<<` bracket mismatch.",
              { truncatedOrMalformedJson: true }
            )
          };
        }
      }
      const parsedOps = parseOpsArray(effectiveOps);
      if (!parsedOps.ok) {
        return {
          ok: false,
          mutating: true,
          output: toolError(parsedOps.error, parsedOps.hint)
        };
      }
      const pageScope = resolvePageScope(doc, pageParam);
      if (!pageScope.ok) {
        return { ok: false, mutating: true, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
      }
      const baseDoc = pageScope.scoped;
      const renamedOps = applyKnownRenames(parsedOps.ops);
      const assetResolved = await resolveHtmlAssetsInOps(baseDoc, renamedOps.ops);
      const hasHtmlOp = assetResolved.ops.some(
        (op) => Boolean(op) && typeof op === "object" && (op as Record<string, unknown>).op === "insert-html"
      );

      if (hasHtmlOp && hasRealDomLayout()) {
        let workingDoc = assetResolved.doc;
        const allOutcomes: OpOutcome[] = [];
        let pendingBatch: unknown[] = [];

        const flushBatch = (): { ok: true } | { ok: false; output: string } => {
          if (pendingBatch.length === 0) return { ok: true };
          const batchRes = sandboxApplyOps(workingDoc, pendingBatch);
          pendingBatch = [];
          allOutcomes.push(...batchRes.outcomes);
          if (!batchRes.ok) {
            return {
              ok: false,
              output: rejectedBatchOutput(batchRes, { outcomes: allOutcomes })
            };
          }
          workingDoc = batchRes.doc;
          return { ok: true };
        };

        for (let idx = 0; idx < assetResolved.ops.length; idx += 1) {
          const op = assetResolved.ops[idx];
          if (op && typeof op === "object" && (op as Record<string, unknown>).op === "insert-html") {
            const flushed = flushBatch();
            if (!flushed.ok) return { ok: false, mutating: true, output: flushed.output };
            const htmlRes = await applyBrowserInsertHtmlOp(workingDoc, op as Record<string, unknown>, idx, exec.signal);
            allOutcomes.push(htmlRes.outcome);
            if (!htmlRes.ok) {
              return {
                ok: false,
                mutating: true,
                output: toolError(htmlRes.outcome.detail || "insert-html failed", "Simplify the HTML or split it into smaller sections and retry.", {
                  sandboxRejected: true,
                  outcomes: allOutcomes,
                  errors: [{ ...(htmlRes.outcome.id ? { elementId: htmlRes.outcome.id } : {}), message: htmlRes.outcome.detail }]
                })
              };
            }
            const htmlTouched = new Set<string>(htmlRes.outcome.id ? [htmlRes.outcome.id] : []);
            const validatedHtml = sandboxValidateCandidate(workingDoc, htmlRes.doc, htmlTouched);
            if (!validatedHtml.ok) {
              return {
                ok: false,
                mutating: true,
                output: rejectedBatchOutput(validatedHtml, { outcomes: allOutcomes }, "Sandbox rejected the HTML result")
              };
            }
            workingDoc = validatedHtml.doc;
          } else {
            pendingBatch.push(op);
          }
        }

        const tail = flushBatch();
        if (!tail.ok) return { ok: false, mutating: true, output: tail.output };

        const restored = pageScope.restore(workingDoc);
        exec.setDoc(restored);
        exec.tx.preview(restored);
        exec.markDirty();
        const batchTouched = collectTouchedIds(assetResolved.ops, allOutcomes);
        exec.recordTouchedIds?.(batchTouched);
        return {
          ok: true,
          mutating: true,
          output: JSON.stringify({
            ok: true,
            applied: allOutcomes.length,
            outcomes: compactOutcomes(allOutcomes),
            ...(renamedOps.renamed.length > 0 ? { renamed: renamedOps.renamed } : {}),
            ...(assetResolved.resolvedIcons > 0 || assetResolved.resolvedPhotos > 0 || (assetResolved.resolvedVideos ?? 0) > 0
              ? {
                  assetsResolved: {
                    icons: assetResolved.resolvedIcons,
                    photos: assetResolved.resolvedPhotos,
                    ...(assetResolved.embeddedPhotos > 0 ? { embeddedPhotos: assetResolved.embeddedPhotos } : {}),
                    ...(assetResolved.remotePhotos > 0 ? { remotePhotos: assetResolved.remotePhotos } : {}),
                    ...(assetResolved.resolvedVideos ? { videos: assetResolved.resolvedVideos } : {})
                  }
                }
              : {}),
            ...(assetResolved.unresolved.length > 0 ? { unresolvedAssets: assetResolved.unresolved } : {})
          })
        };
      }

      const res = sandboxApplyOps(assetResolved.doc, assetResolved.ops);
      if (!res.ok) {
        return {
          ok: false,
          mutating: true,
          output: rejectedBatchOutput(res)
        };
      }
      const restored = pageScope.restore(res.doc);
      exec.setDoc(restored);
      exec.tx.preview(restored);
      exec.markDirty();
      const batchTouched = collectTouchedIds(assetResolved.ops, res.outcomes);
      exec.recordTouchedIds?.(batchTouched);
      return {
        ok: true,
        mutating: true,
        output: JSON.stringify({
          ok: true,
          applied: res.outcomes.length,
          outcomes: compactOutcomes(res.outcomes),
          ...(renamedOps.renamed.length > 0 ? { renamed: renamedOps.renamed } : {}),
          warningsCount: res.warningsCount,
          ...(assetResolved.resolvedIcons > 0 || assetResolved.resolvedPhotos > 0 || (assetResolved.resolvedVideos ?? 0) > 0
            ? {
                assetsResolved: {
                  icons: assetResolved.resolvedIcons,
                  photos: assetResolved.resolvedPhotos,
                  ...(assetResolved.embeddedPhotos > 0 ? { embeddedPhotos: assetResolved.embeddedPhotos } : {}),
                  ...(assetResolved.remotePhotos > 0 ? { remotePhotos: assetResolved.remotePhotos } : {}),
                  ...(assetResolved.resolvedVideos ? { videos: assetResolved.resolvedVideos } : {})
                }
              }
            : {}),
          ...(assetResolved.unresolved.length > 0 ? { unresolvedAssets: assetResolved.unresolved } : {})
        })
      };
    }

    case "check_design": {
      const pageScope = resolvePageScope(doc, pageParam);
      if (!pageScope.ok) return { ok: false, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
      const targetPage = pageScope.page;
      const isActivePage = targetPage.id === doc.activePageId;
      let report: CheckReport;
      let inkSkipped: string | undefined;
      if (isActivePage) {
        if (!exec.host.checkLive) {
          return { ok: false, output: toolError("checkLive is unavailable in this host", "Skip check_design and finish with the available tools.") };
        }
        await waitForDomRender();
        report = await exec.host.checkLive({
          strict: Boolean(args.strict),
          geometry: args.geometry !== false,
          ink: args.ink !== false,
          ...(args.strictAssets ? { strictAssets: true } : {})
        });
      } else {
        const scoped = withActivePage(doc, targetPage.id);
        report = runCheckWith(
          scoped,
          {
            strict: Boolean(args.strict),
            geometry: args.geometry !== false,
            ...(args.strictAssets ? { strictAssets: true } : {})
          },
          normalizeRuntimeDocument
        ).report;
        inkSkipped = "inactive-page";
      }
      const pageIds = new Set(flattenElements(targetPage.children ?? []).map((el) => el.id));
      const scopedReport = pageParam ? filterReportToPageIds(report, pageIds) : report;
      const extra = inkSkipped ? { inkSkipped } : {};
      if (args.scope === "all") {
        return { ok: scopedReport.ok, output: JSON.stringify({ ...summarizeCheckReport(scopedReport), ...extra }) };
      }
      const explicitTargets = Array.isArray(args.targetIds)
        ? new Set(args.targetIds.filter((id): id is string => typeof id === "string" && id.length > 0))
        : null;
      const activeScope =
        explicitTargets && explicitTargets.size > 0
          ? explicitTargets
          : exec.getTouchedIds && exec.getTouchedIds().size > 0
            ? exec.getTouchedIds()
            : exec.selectedIds.size > 0
              ? exec.selectedIds
              : null;
      if (activeScope) {
        const scoped = summarizeNewCheckReport(exec.beforeDoc ?? doc, scopedReport, activeScope, doc);
        return { ok: scoped.ok, output: JSON.stringify({ ...scoped, ...extra }) };
      }
      return { ok: scopedReport.ok, output: JSON.stringify({ ...summarizeCheckReport(scopedReport), ...extra }) };
    }

    case "capture_preview": {
      if (!exec.host.exportCanvasPng) {
        return { ok: false, output: toolError("exportCanvasPng is unavailable in this host", "Skip capture_preview; review through check_design results instead.") };
      }
      const pageScope = resolvePageScope(doc, pageParam);
      if (!pageScope.ok) return { ok: false, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
      await waitForDomRender();
      const elementId = typeof args.elementId === "string" && args.elementId.trim() ? args.elementId.trim() : undefined;
      let exportPage = pageScope.page;
      if (elementId) {
        if (pageParam) {
          const onPage = flattenElements(exportPage.children ?? []).some((el) => el.id === elementId);
          if (!onPage) {
            return {
              ok: false,
              output: toolError(
                `No element with id "${elementId}" on page "${exportPage.name ?? exportPage.id}"`,
                "Pass the pageId that contains this element, or omit pageId to locate it."
              )
            };
          }
        } else {
          const owner = (doc.pages ?? []).find((p) =>
            flattenElements(p.children ?? []).some((el) => el.id === elementId)
          );
          if (owner) exportPage = owner;
        }
      }
      const parseCropRect = (raw: unknown): { x: number; y: number; width: number; height: number; label?: string } | null => {
        if (!raw || typeof raw !== "object") return null;
        const r = raw as Record<string, unknown>;
        if (
          typeof r.x !== "number" || !Number.isFinite(r.x) ||
          typeof r.y !== "number" || !Number.isFinite(r.y) ||
          typeof r.width !== "number" || !Number.isFinite(r.width) || r.width <= 0 ||
          typeof r.height !== "number" || !Number.isFinite(r.height) || r.height <= 0
        ) {
          return null;
        }
        const label = typeof r.label === "string" && r.label.trim() ? r.label.trim() : undefined;
        return { x: r.x, y: r.y, width: r.width, height: r.height, ...(label ? { label } : {}) };
      };
      const wantAnnotations = Boolean(args.annotations);
      const annotationDepth =
        typeof args.annotationDepth === "number" && Number.isFinite(args.annotationDepth)
          ? Math.max(1, Math.min(4, Math.floor(args.annotationDepth)))
          : 1;
      const maybeAnnotate = async (
        rawImg: string,
        targetPage: typeof exportPage,
        targetBounds: { x: number; y: number; width: number; height: number },
        targetScale: number,
        targetElId?: string
      ) => {
        if (!wantAnnotations) return { dataUrl: rawImg, applied: false, count: 0 };
        const boxes = collectPreviewAnnotationBoxes(doc, targetPage, targetBounds, targetElId, annotationDepth);
        if (boxes.length === 0) return { dataUrl: rawImg, applied: false, count: 0 };
        const res = await annotatePreviewDataUrl(rawImg, boxes, targetBounds, targetScale);
        return { dataUrl: res.dataUrl, applied: res.applied, count: boxes.length };
      };
      if (args.elementIds !== undefined && !elementId) {
        if (!Array.isArray(args.elementIds) || args.elementIds.length === 0) {
          return {
            ok: false,
            output: toolError("Invalid elementIds array", "Pass elementIds as a non-empty array of up to 6 element IDs.")
          };
        }
        const ids = args.elementIds
          .filter((x): x is string => typeof x === "string" && Boolean(x.trim()))
          .map((x) => x.trim())
          .slice(0, 6);
        const results: Array<{ elementId: string; bytes: number; annotated?: number; annotationsApplied?: boolean }> = [];
        const missing: string[] = [];
        for (const eid of ids) {
          let elPage = exportPage;
          if (pageParam) {
            const onPage = flattenElements(elPage.children ?? []).some((el) => el.id === eid);
            if (!onPage) { missing.push(eid); continue; }
          } else {
            const owner = (doc.pages ?? []).find((p) => flattenElements(p.children ?? []).some((el) => el.id === eid));
            if (owner) elPage = owner;
          }
          const measured = measureElement(doc, eid);
          if (!measured) { missing.push(eid); continue; }
          const elBounds = { x: measured.x, y: measured.y, width: measured.width, height: measured.height };
          const elAutoScale = Math.min(1, Math.max(0.5, Math.round((1280 / Math.max(1, elBounds.width, elBounds.height)) * 100) / 100));
          const elScale = typeof args.scale === "number" && args.scale > 0 ? args.scale : elAutoScale;
          const rawImg = await exec.host.exportCanvasPng({ bounds: elBounds, pageId: elPage.id, scale: elScale });
          if (!rawImg) continue;
          const ann = await maybeAnnotate(rawImg, elPage, elBounds, elScale, eid);
          exec.onImageCaptured?.(ann.dataUrl, ann.applied);
          results.push({
            elementId: eid,
            bytes: ann.dataUrl.length,
            ...(wantAnnotations ? (ann.applied ? { annotated: ann.count } : { annotationsApplied: false }) : {})
          });
        }
        if (results.length === 0) {
          return {
            ok: false,
            output: toolError(
              missing.length > 0 ? `No elements found for elementIds: ${missing.join(", ")}` : "Canvas preview produced no images",
              "Use query_nodes to find valid element ids, or omit elementIds to capture the page."
            )
          };
        }
        return {
          ok: true,
          output: JSON.stringify({
            ok: true,
            captured: true,
            count: results.length,
            elements: results,
            ...(missing.length > 0 ? { missing } : {})
          })
        };
      }
      const measuredElement = elementId ? measureElement(doc, elementId) : null;
      if (elementId && !measuredElement) {
        return {
          ok: false,
          output: toolError(`No element with id "${elementId}"`, "Use query_nodes to find a valid element id, or omit elementId to capture the page.")
        };
      }
      if (args.crops !== undefined) {
        if (!Array.isArray(args.crops) || args.crops.length === 0) {
          return {
            ok: false,
            output: toolError("Invalid crops array", "Pass crops as a non-empty array of up to 6 { x, y, width, height, label? } objects.")
          };
        }
        const parsedCrops: Array<{ x: number; y: number; width: number; height: number; label?: string }> = [];
        for (const item of args.crops.slice(0, 6)) {
          const rect = parseCropRect(item);
          if (!rect) {
            return {
              ok: false,
              output: toolError("Invalid crop rectangle inside crops", "Each entry needs finite x, y and positive width/height.")
            };
          }
          parsedCrops.push(rect);
        }
        const results: Array<{ label?: string; bytes: number; crop: { x: number; y: number; width: number; height: number }; annotated?: number; annotationsApplied?: boolean }> = [];
        for (const c of parsedCrops) {
          const cropBounds = measuredElement
            ? { x: measuredElement.x + c.x, y: measuredElement.y + c.y, width: c.width, height: c.height }
            : { x: c.x, y: c.y, width: c.width, height: c.height };
          const cropAutoScale = Math.min(2, Math.max(0.5, Math.round((1280 / Math.max(1, cropBounds.width, cropBounds.height)) * 100) / 100));
          const cropScale = typeof args.scale === "number" && args.scale > 0 ? args.scale : cropAutoScale;
          const rawImg = await exec.host.exportCanvasPng({ bounds: cropBounds, pageId: exportPage.id, scale: cropScale });
          if (!rawImg) continue;
          const ann = await maybeAnnotate(rawImg, exportPage, cropBounds, cropScale, elementId);
          exec.onImageCaptured?.(ann.dataUrl, ann.applied);
          results.push({
            ...(c.label ? { label: c.label } : {}),
            bytes: ann.dataUrl.length,
            crop: { x: c.x, y: c.y, width: c.width, height: c.height },
            ...(wantAnnotations ? (ann.applied ? { annotated: ann.count } : { annotationsApplied: false }) : {})
          });
        }
        if (results.length === 0) {
          return { ok: false, output: toolError("Canvas preview produced no images", "Retry once; if it still fails, continue without a visual preview.") };
        }
        return {
          ok: true,
          output: JSON.stringify({ ok: true, captured: true, cropped: true, count: results.length, crops: results })
        };
      }
      let crop: { x: number; y: number; width: number; height: number } | undefined;
      if (args.crop !== undefined) {
        const parsed = parseCropRect(args.crop);
        if (!parsed) {
          return {
            ok: false,
            output: toolError(
              "Invalid crop rectangle",
              "Pass crop as { x, y, width, height } with finite numbers and positive width/height."
            )
          };
        }
        crop = { x: parsed.x, y: parsed.y, width: parsed.width, height: parsed.height };
      }
      let bounds: { x: number; y: number; width: number; height: number };
      let autoScale: number;
      if (measuredElement) {
        bounds = crop
          ? { x: measuredElement.x + crop.x, y: measuredElement.y + crop.y, width: crop.width, height: crop.height }
          : { x: measuredElement.x, y: measuredElement.y, width: measuredElement.width, height: measuredElement.height };
        autoScale = crop
          ? Math.min(2, Math.max(0.5, Math.round((1280 / Math.max(1, bounds.width, bounds.height)) * 100) / 100))
          : Math.min(1, Math.max(0.5, Math.round((1280 / Math.max(1, bounds.width, bounds.height)) * 100) / 100));
      } else {
        bounds = crop ?? resolvePageExportBounds(doc, exportPage);
        autoScale = crop
          ? Math.min(2, Math.max(0.5, Math.round((1280 / Math.max(1, bounds.width, bounds.height)) * 100) / 100))
          : Math.min(1, Math.max(0.1, Math.round((1440 / Math.max(1, bounds.width, bounds.height)) * 100) / 100));
      }
      const effectiveScale = typeof args.scale === "number" && args.scale > 0 ? args.scale : autoScale;
      const rawDataUrl = await exec.host.exportCanvasPng({
        bounds,
        pageId: exportPage.id,
        scale: effectiveScale
      });
      if (!rawDataUrl) {
        return { ok: false, output: toolError("Canvas preview produced no image", "Retry once; if it still fails, continue without a visual preview.") };
      }
      const ann = await maybeAnnotate(rawDataUrl, exportPage, bounds, effectiveScale, elementId);
      exec.onImageCaptured?.(ann.dataUrl, ann.applied);
      return {
        ok: true,
        output: JSON.stringify({
          ok: true,
          captured: true,
          bytes: ann.dataUrl.length,
          ...(crop ? { cropped: true } : {}),
          ...(wantAnnotations
            ? ann.applied
              ? { annotated: ann.count }
              : { annotationsApplied: false }
            : {})
        })
      };
    }

    case "manage_comments": {
      return executeCommentsTool(doc, exec.host.comments, args);
    }

    case "schema_lookup": {
      const topic = typeof args.topic === "string" ? args.topic.trim() : "";
      if (topic) {
        const sec = readDslGuideSection(topic);
        if (!sec) {
          return {
            ok: false,
            output: toolError(
              `Unknown topic "${topic}". Available: ${DSL_GUIDE_TOPICS.join(", ")}`,
              "Pass one of the available topics, or use `query`/`queries` instead."
            )
          };
        }
        return {
          ok: true,
          output: JSON.stringify(sec.topic === "syntax" ? { ...sec, grammar: FLAT_DSL_GRAMMAR } : sec)
        };
      }
      const limit = typeof args.limit === "number" ? args.limit : 16;
      if (Array.isArray(args.queries) && args.queries.length > 0) {
        const batch = args.queries
          .filter((q): q is string => typeof q === "string" && Boolean(q.trim()))
          .slice(0, 8)
          .map((q) => ({ query: q, result: lookupSchema(q, Math.min(limit, 12)) }));
        return { ok: true, output: JSON.stringify({ results: batch }) };
      }
      const query = typeof args.query === "string" ? args.query : "";
      return { ok: true, output: JSON.stringify(lookupSchema(query, limit)) };
    }

    default:
      return { ok: false, output: toolError(`Unknown tool "${name}"`, "Use one of the published tools: get_brief, inspect_node, query_nodes, manage_comments, edit_canvas, check_design, capture_preview, schema_lookup.") };
  }
}
