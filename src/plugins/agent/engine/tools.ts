import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import { flattenElements, measureElement, resolvePageExportBounds } from "../../_host";
import { buildSceneBrief } from "../../_shared/agent-core/brief";
import { inspectElement, type Inspection } from "../../_shared/agent-core/inspect";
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
import { runCheckDesignTool } from "./check-design-tool";
import { executeCommentsTool } from "./comment-tool";
import { runQueryNodesTool } from "./query-nodes-tool";
import { runFlatDslBatches } from "./dsl-exec";
import { DSL_GUIDE_TOPICS, readDslGuideSection } from "./dsl-guide";
import { buildLayoutWarnings } from "./layout-receipt";
import { resolvePageScope } from "./page-scope";
import { buildScopedPageNotice, rememberedToolPageId, rememberToolPage } from "./page-memory";
import { annotatePreviewDataUrl, collectPreviewAnnotationBoxes } from "./preview-annotate";
import {
  collectTouchedIds,
  resolveDslPageId,
  sandboxApplyOps,
  type SandboxApplyResult,
  type SandboxFailure
} from "./sandbox-commit";
import { salvageTruncatedDslFromRaw } from "./stream-dsl-arg";
import { toolError } from "./tool-error";
import { waitForDomRender } from "./wait-dom-render";
import { applyKnownRenames } from "./op-renames";
import type { OpOutcome } from "../../_shared/agent-core/ops/apply-ops";
import { AGENT_TOOLS } from "./tool-schemas";

export { AGENT_TOOLS } from "./tool-schemas";
export { toolError };
export { waitForDomRender };

const AGENT_TOOL_NAMES = new Set(AGENT_TOOLS.map((tool) => tool.name));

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
  turnImages?: readonly string[];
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
  extraToolHandler?: (
    name: string,
    args: Record<string, unknown>,
    ctx: ToolExecContext
  ) => Promise<{ ok: boolean; output: string; detail?: string }> | null;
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

function compactChildForAgent(c: Record<string, unknown>, depth: number, full = false): Record<string, unknown> {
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
      const list = v as Array<Record<string, unknown>>;
      out.children = (full ? list : list.slice(0, 24)).map((child) => compactChildForAgent(child, depth - 1, full));
      if (!full && v.length > 24) out.childrenTruncated = v.length - 24;
      continue;
    }
    out[k] = sanitizeInlinePayload(v, k);
  }
  return out;
}

function compactInspectionForAgent(found: Inspection, depth = 1, full = false): Inspection {
  if (!found.css) return found;
  const maxChildren = full ? Number.POSITIVE_INFINITY : depth > 1 ? 24 : 32;
  const cssCopy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(found.css)) {
    if (k === "children" && Array.isArray(v)) {
      cssCopy.children = (v as Array<Record<string, unknown>>)
        .slice(0, full ? v.length : maxChildren)
        .map((c) => compactChildForAgent(c, depth, full));
      if (!full && v.length > maxChildren) cssCopy.childrenTruncated = v.length - maxChildren;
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

function readPageParam(args: Record<string, unknown>): string | undefined {
  return typeof args.pageId === "string" && args.pageId.trim() ? args.pageId.trim() : undefined;
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  exec: ToolExecContext
): Promise<{ output: string; ok: boolean; mutating?: boolean }> {
  if (AGENT_TOOL_NAMES.has(name) || name === "spawn_subagents") {
    const blocked = exec.guardToolCall?.(name, args);
    if (blocked) return { ok: false, output: blocked };
  }
  if (exec.extraToolHandler) {
    const handled = await exec.extraToolHandler(name, args, exec);
    if (handled) return { ok: handled.ok, output: handled.output };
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
      const scope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
      if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
      const scopedPageNotice = buildScopedPageNotice(doc, pageParam, scope.page.id);
      const brief = buildSceneBrief(doc, {
        selectedIds: exec.selectedIds,
        comments: exec.host.comments?.getDocument(),
        viewport: exec.host.getViewport?.() ?? null,
        maxDepth,
        ...(scope.page ? { pageId: scope.page.id } : {})
      });
      return { ok: true, output: JSON.stringify({ ...brief, ...(scopedPageNotice ? { scopedPageNotice } : {}) }) };
    }

    case "inspect_node": {
      const allRawIds = Array.isArray(args.ids)
        ? args.ids.filter((x): x is string => typeof x === "string" && Boolean(x.trim())).map((x) => x.trim())
        : [];
      const rawIds = allRawIds.slice(0, 6);
      const truncatedIds = allRawIds.length > 6 ? allRawIds.slice(6) : [];
      const singleId = typeof args.id === "string" ? args.id.trim() : "";
      if (!singleId && rawIds.length === 0) {
        return { ok: false, output: toolError("inspect_node requires `id` or `ids`", "Pass one element `id` or up to 6 `ids`; use query_nodes to find ids first.") };
      }
      const scope = resolvePageScope(doc, pageParam);
      if (!scope.ok) return { ok: false, output: toolError(scope.error, scope.hint, { pages: scope.pages }) };
      const full = args.full === true;
      const depth = full
        ? 64
        : typeof args.depth === "number" && Number.isFinite(args.depth)
          ? Math.max(1, Math.min(8, Math.floor(args.depth)))
          : 1;
      const includeInk = Boolean(args.includeInk);
      const formatOne = async (targetId: string) => {
        const found = inspectElement(doc, targetId, {
          allSlots: Boolean(args.allSlots),
          ...(pageParam ? { pageId: scope.page.id } : {})
        });
        if (!found) return null;
        let inkField: Record<string, unknown> = {};
        if (includeInk && found.type === "text") {
          const activePageId = doc.activePageId;
          const activePage = (doc.pages ?? []).find((p) => p.id === activePageId);
          const onActivePage = Boolean(activePage && findElementById(activePage.children ?? [], targetId));
          if (!onActivePage) {
            inkField = { inkSkipped: "inactive-page" };
          } else if (!exec.host.measureTextInk) {
            inkField = { inkSkipped: "unavailable" };
          } else {
            const measuredInk = await exec.host.measureTextInk(targetId);
            inkField = measuredInk ? { ink: measuredInk } : { inkSkipped: "not-rendered" };
          }
        }
        const buildOverrideTemplate = (): string | undefined => {
          if (!args.allSlots) return undefined;
          const slots = found.type === "instance" ? found.instance?.slots : found.type === "component" ? found.master?.slots : undefined;
          if (!slots || slots.length === 0) return undefined;
          const sampleFor = (slotType: string): string => {
            if (slotType === "text") return 'content: "..."; color: ...;';
            if (slotType === "instance") return 'componentId: "...";';
            if (slotType === "path") return "fills: ...; strokes: ...;";
            return "background: ...; opacity: ...;";
          };
          const lines = slots.slice(0, 16).map((s) => `  override "${s.id}" { ${sampleFor(s.type)} }`);
          const header = found.type === "instance" ? `#${found.id} {` : `@instance #inst_1 of #${found.id} {`;
          return `${header}\n${lines.join("\n")}\n}`;
        };
        const overrideTemplate = buildOverrideTemplate();
        if (args.format === "json") {
          return {
            ...compactInspectionForAgent(found, depth, full),
            ...inkField,
            ...(overrideTemplate ? { overrideTemplate } : {})
          };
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
          ...inkField,
          ...(found.flow ? { flow: found.flow } : {}),
          dsl,
          ...(found.instance ? { instance: found.instance } : {}),
          ...(found.master ? { master: found.master } : {}),
          ...(overrideTemplate ? { overrideTemplate } : {})
        };
      };
      const INSPECT_BUDGET = 14_500;
      if (rawIds.length > 0 && !singleId) {
        const nodes: unknown[] = [];
        const missing: string[] = [];
        const deferredIds: string[] = [];
        let usedChars = 180;
        for (let i = 0; i < rawIds.length; i += 1) {
          const tid = rawIds[i];
          const item = await formatOne(tid);
          if (!item) { missing.push(tid); continue; }
          const len = JSON.stringify(item).length + 2;
          if (nodes.length > 0 && usedChars + len > INSPECT_BUDGET) {
            deferredIds.push(...rawIds.slice(i));
            break;
          }
          nodes.push(item);
          usedChars += len;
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
        const allDeferred = [...deferredIds, ...truncatedIds];
        return {
          ok: true,
          output: JSON.stringify({
            count: nodes.length,
            nodes,
            ...(missing.length > 0 ? { missing } : {}),
            ...(allDeferred.length > 0
              ? {
                  ...(truncatedIds.length > 0 ? { truncatedIds } : {}),
                  deferredIds: allDeferred,
                  hint: `Call inspect_node again for the remaining ${allDeferred.length} id(s) or reduce depth.`
                }
              : {})
          })
        };
      }
      const item = await formatOne(singleId);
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
      const serialized = JSON.stringify(item);
      if (serialized.length > INSPECT_BUDGET && depth > 1) {
        const shallowFound = inspectElement(doc, singleId, { ...(pageParam ? { pageId: scope.page.id } : {}) });
        let targetEl = findElementById(getActivePage(scope.scoped).children, singleId);
        if (!targetEl && !pageParam) {
          for (const p of doc.pages ?? []) { targetEl = findElementById(p.children ?? [], singleId); if (targetEl) break; }
        }
        const childIds = Array.isArray((targetEl as { children?: Array<{ id: string }> } | undefined)?.children)
          ? ((targetEl as { children?: Array<{ id: string }> }).children ?? []).map((c) => c.id)
          : [];
        const shallowItem = args.format === "json" && shallowFound
          ? compactInspectionForAgent(shallowFound, 1, false)
          : {
              ...(item as Record<string, unknown>),
              dsl: targetEl ? printElementsToFlatDsl([targetEl], doc, { maxDepth: 1 }) : ""
            };
        return {
          ok: true,
          output: JSON.stringify({
            ...shallowItem,
            truncated: true,
            ...(childIds.length > 0 ? { deferredIds: childIds.slice(0, 24) } : {}),
            hint: "Subtree exceeded output budget; showing depth=1. Inspect specific child ids from deferredIds."
          })
        };
      }
      return { ok: true, output: serialized };
    }

    case "query_nodes": {
      return runQueryNodesTool(args, exec, doc, pageParam);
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
      if (!effectivePageParam) {
        const rememberedPageId = rememberedToolPageId(exec.host, doc);
        if (rememberedPageId) effectivePageParam = rememberedPageId;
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
      const dryRun = args.dryRun === true;
      const atomic = args.atomic === true;
      const pendingParents = exec.pendingParents;
      const pendingSnapshot =
        (dryRun || atomic) && pendingParents
          ? new Map([...pendingParents].map(([k, v]) => [k, new Map(v)] as const))
          : undefined;
      const run = await runFlatDslBatches(doc, batches, { pendingParents, turnImages: exec.turnImages });
      const rolledBack = dryRun || (atomic && run.hadFailures);
      if (rolledBack && pendingParents && pendingSnapshot) {
        pendingParents.clear();
        for (const [key, value] of pendingSnapshot) pendingParents.set(key, new Map(value));
      }
      if (!rolledBack && run.appliedCount > 0) {
        exec.setDoc(run.doc);
        exec.tx.preview(run.doc);
        exec.markDirty();
        exec.recordTouchedIds?.(run.appliedIds);
      }
      const finalPageId =
        run.pageId ?? (effectivePageParam ? resolveDslPageId(run.doc, effectivePageParam) : undefined);
      const finalPage = finalPageId ? (run.doc.pages ?? []).find((page) => page.id === finalPageId) : undefined;
      if (finalPage && !rolledBack && (Boolean(pageParam) || run.explicitPageSwitch)) {
        rememberToolPage(exec.host, finalPage.id, run.doc);
      }
      const scopedPageNotice = buildScopedPageNotice(run.doc, pageParam, finalPage?.id);
      const pageInfo = finalPage
        ? { page: { id: finalPage.id, name: finalPage.name ?? finalPage.id }, ...(scopedPageNotice ? { scopedPageNotice } : {}) }
        : {};
      const truncHint = truncated
        ? "Output was truncated; earlier complete blocks were applied — continue with the remaining blocks."
        : "";
      const layoutWarnings = run.appliedCount > 0 ? buildLayoutWarnings(run.doc, run.appliedIds) : [];
      const warnings = run.warnings.slice(0, 8);
      const adapted = run.adapted;
      const dryInfo = dryRun
        ? { dryRun: true, wouldApplyCount: run.appliedCount, wouldApplyIds: [...run.appliedIds] }
        : {};
      if (!run.hadFailures) {
        return {
          ok: true,
          mutating: !dryRun,
          output: JSON.stringify({
            ok: true,
            ...(dryRun ? dryInfo : { appliedCount: run.appliedCount, appliedIds: [...run.appliedIds] }),
            failedCount: 0,
            skippedCount: 0,
            visualChanged: dryRun ? false : run.visualChanged,
            ...pageInfo,
            ...(adapted.length > 0 ? { adapted } : {}),
            ...(warnings.length > 0 ? { warnings } : {}),
            ...(layoutWarnings.length > 0 ? { layoutWarnings } : {}),
            ...(truncated ? { truncated: true, hint: truncHint } : {})
          })
        };
      }
      const idPreview =
        run.committedIds.length > 0
          ? ` (${run.committedIds.slice(0, 6).map((id) => (id.startsWith(":") || id.startsWith("page:") ? id : `#${id}`)).join(", ")}${run.committedIds.length > 6 ? `, +${run.committedIds.length - 6} more` : ""})`
          : "";
      const keptSummary =
        run.keptLines && (run.appliedCount > 8 || run.keptLines.length > 60)
          ? `${run.appliedCount} blocks`
          : `${run.keptLines ?? ""}${idPreview}`;
      const baseHint = rolledBack
        ? `${dryRun ? "Dry run — nothing was applied." : "Atomic batch rolled back — nothing was applied."} Fix ${run.failedLines ?? "the errors below"} and retry edit_canvas.`
        : run.keptLines
          ? `Fix and send only ${run.failedLines ?? "the failed lines"} in the next edit_canvas call. Already committed and kept (do NOT re-emit): ${keptSummary}.`
          : `Nothing was applied. Fix ${run.failedLines ?? "the errors below"} and retry edit_canvas.`;
      const errorMsg = rolledBack
        ? `Flat DSL ${dryRun ? "dry run" : "atomic batch"} failed: ${run.failedCount} failed, ${run.skippedCount} skipped; nothing was applied.`
        : run.appliedCount > 0
          ? `Flat DSL partially applied: ${run.appliedCount} applied, ${run.failedCount} failed, ${run.skippedCount} skipped.`
          : `Flat DSL failed: ${run.failedCount} failed, ${run.skippedCount} skipped.`;
      return {
        ok: false,
        mutating: !rolledBack,
        output: JSON.stringify({
          ok: false,
          error: errorMsg,
          hint: truncHint ? `${baseHint} ${truncHint}` : baseHint,
          ...(rolledBack ? { rolledBack: true } : {}),
          ...(dryRun ? dryInfo : rolledBack ? { appliedCount: 0, wouldApplyCount: run.appliedCount } : { appliedCount: run.appliedCount }),
          failedCount: run.failedCount,
          skippedCount: run.skippedCount,
          visualChanged: rolledBack ? false : run.visualChanged,
          ...pageInfo,
          ...(!rolledBack && run.appliedIds.size > 0 ? { appliedIds: [...run.appliedIds] } : {}),
          ...(adapted.length > 0 ? { adapted } : {}),
          ...(warnings.length > 0 ? { warnings } : {}),
          ...(layoutWarnings.length > 0 ? { layoutWarnings } : {}),
          ...(!rolledBack && run.keptLines ? { keptLines: run.keptLines } : {}),
          ...(run.failedLines ? { failedLines: run.failedLines } : {}),
          ...(truncated && !dryRun && !atomic ? { truncated: true } : {}),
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
      const pageScope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
      if (!pageScope.ok) {
        return { ok: false, mutating: true, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
      }
      const baseDoc = pageScope.scoped;
      const renamedOps = applyKnownRenames(parsedOps.ops);
      const assetResolved = await resolveHtmlAssetsInOps(baseDoc, renamedOps.ops, { turnImages: exec.turnImages });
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
      rememberToolPage(exec.host, pageScope.page.id, restored);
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
      return runCheckDesignTool(args, exec, doc, pageParam);
    }

    case "capture_preview": {
      if (!exec.host.exportCanvasPng) {
        return { ok: false, output: toolError("exportCanvasPng is unavailable in this host", "Skip capture_preview; review through check_design results instead.") };
      }
      const pageScope = resolvePageScope(doc, pageParam);
      if (!pageScope.ok) return { ok: false, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
      await waitForDomRender();
      const elementId = typeof args.elementId === "string" && args.elementId.trim() ? args.elementId.trim() : undefined;
      const rememberedPageId = !pageParam && !elementId ? rememberedToolPageId(exec.host, doc) : undefined;
      const rememberedPage = rememberedPageId ? (doc.pages ?? []).find((page) => page.id === rememberedPageId) : undefined;
      let exportPage = rememberedPage ?? pageScope.page;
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
      const PREVIEW_MAX_EDGE_PX = 2048;
      const resolvePreviewScale = (
        targetBounds: { width: number; height: number },
        targetEdge: number,
        maxAutoScale: number
      ): number => {
        const longest = Math.max(1, targetBounds.width, targetBounds.height);
        const maxAllowedScale = PREVIEW_MAX_EDGE_PX / longest;
        const raw =
          typeof args.scale === "number" && Number.isFinite(args.scale) && args.scale > 0
            ? args.scale
            : Math.min(maxAutoScale, Math.max(0.1, Math.round((targetEdge / longest) * 100) / 100));
        return Math.min(raw, maxAllowedScale);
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
        const results: Array<{ elementId: string; bytes: number; mimeType?: string; bounds: { width: number; height: number }; annotated?: number; annotationsApplied?: boolean }> = [];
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
          const elScale = resolvePreviewScale(elBounds, 1280, 1);
          const rawImg = await exec.host.exportCanvasPng({ bounds: elBounds, pageId: elPage.id, scale: elScale, mimeType: "image/webp", quality: 0.85 });
          if (!rawImg) continue;
          const ann = await maybeAnnotate(rawImg, elPage, elBounds, elScale, eid);
          exec.onImageCaptured?.(ann.dataUrl, ann.applied);
          const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
          results.push({
            elementId: eid,
            bytes: ann.dataUrl.length,
            mimeType,
            bounds: { width: Math.round(elBounds.width * 100) / 100, height: Math.round(elBounds.height * 100) / 100 },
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
        const results: Array<{ label?: string; bytes: number; mimeType?: string; crop: { x: number; y: number; width: number; height: number }; annotated?: number; annotationsApplied?: boolean }> = [];
        for (const c of parsedCrops) {
          const cropBounds = measuredElement
            ? { x: measuredElement.x + c.x, y: measuredElement.y + c.y, width: c.width, height: c.height }
            : { x: c.x, y: c.y, width: c.width, height: c.height };
          const cropScale = resolvePreviewScale(cropBounds, 1280, 2);
          const rawImg = await exec.host.exportCanvasPng({ bounds: cropBounds, pageId: exportPage.id, scale: cropScale, mimeType: "image/webp", quality: 0.85 });
          if (!rawImg) continue;
          const ann = await maybeAnnotate(rawImg, exportPage, cropBounds, cropScale, elementId);
          exec.onImageCaptured?.(ann.dataUrl, ann.applied);
          const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
          results.push({
            ...(c.label ? { label: c.label } : {}),
            bytes: ann.dataUrl.length,
            mimeType,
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
      const bounds = measuredElement
        ? crop
          ? { x: measuredElement.x + crop.x, y: measuredElement.y + crop.y, width: crop.width, height: crop.height }
          : { x: measuredElement.x, y: measuredElement.y, width: measuredElement.width, height: measuredElement.height }
        : (crop ?? resolvePageExportBounds(doc, exportPage));
      const effectiveScale = resolvePreviewScale(bounds, measuredElement || crop ? 1280 : 1440, crop ? 2 : 1);
      const rawDataUrl = await exec.host.exportCanvasPng({
        bounds,
        pageId: exportPage.id,
        scale: effectiveScale,
        mimeType: "image/webp",
        quality: 0.85
      });
      if (!rawDataUrl) {
        return { ok: false, output: toolError("Canvas preview produced no image", "Retry once; if it still fails, continue without a visual preview.") };
      }
      const ann = await maybeAnnotate(rawDataUrl, exportPage, bounds, effectiveScale, elementId);
      exec.onImageCaptured?.(ann.dataUrl, ann.applied);
      const mimeType = /^data:([^;,]+)/i.exec(ann.dataUrl)?.[1] ?? "image/png";
      return {
        ok: true,
        output: JSON.stringify({
          ok: true,
          captured: true,
          bytes: ann.dataUrl.length,
          mimeType,
          bounds: { width: Math.round(bounds.width * 100) / 100, height: Math.round(bounds.height * 100) / 100 },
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
        const clean = args.queries.filter((q): q is string => typeof q === "string" && Boolean(q.trim())).slice(0, 8);
        const batch: Array<{ query: string; result: unknown }> = [];
        const deferredQueries: string[] = [];
        let used = 80;
        for (let i = 0; i < clean.length; i += 1) {
          const entry = { query: clean[i], result: lookupSchema(clean[i], Math.min(limit, 12)) };
          const len = JSON.stringify(entry).length + 2;
          if (batch.length > 0 && used + len > 22_000) {
            deferredQueries.push(...clean.slice(i));
            break;
          }
          batch.push(entry);
          used += len;
        }
        return {
          ok: true,
          output: JSON.stringify({
            results: batch,
            ...(deferredQueries.length > 0 ? { deferredQueries, hint: "Query remaining terms in a follow-up schema_lookup call." } : {})
          })
        };
      }
      const query = typeof args.query === "string" ? args.query : "";
      return { ok: true, output: JSON.stringify(lookupSchema(query, limit)) };
    }

    default:
      return { ok: false, output: toolError(`Unknown tool "${name}"`, "Use one of the published tools: get_brief, inspect_node, query_nodes, manage_comments, edit_canvas, check_design, capture_preview, schema_lookup.") };
  }
}
