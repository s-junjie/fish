import type { CheckReport } from "../../../core/check-report-core";
import type { DesignDocument } from "../../../core/dsl/types";
import {
  instanceSizeResolver,
  normalizeRuntimeDocument,
  relayoutDocumentTree,
  runCheckWith,
  syncDocumentBindings
} from "../../_host";
import { applyOps, type OpOutcome } from "../../_shared/agent-core/ops/apply-ops";

export interface SandboxFailure {
  opIndex?: number;
  op?: string;
  elementId?: string;
  elementName?: string;
  property?: string;
  message: string;
  suggestion?: string;
  occurrences?: number;
}

export interface SandboxApplyResult {
  ok: boolean;
  doc: DesignDocument;
  outcomes: OpOutcome[];
  lossyRepairs: Array<{ path: string; message: string }>;
  errors: Array<{ elementId?: string; message: string; hint?: string }>;
  failures: SandboxFailure[];
  warningsCount: number;
}

function errorSignature(elementId: string | undefined, message: string): string {
  return `${elementId ?? ""}::${message}`;
}

function suggestionOf(message: string): string | undefined {
  const match = /\(did you mean\s+([^?]+)\?\)/.exec(message);
  if (!match) return undefined;
  return match[1].trim().replace(/^["']|["']$/g, "");
}

function repairLocation(
  doc: DesignDocument,
  path: string
): { elementId?: string; elementName?: string; property?: string } {
  const segments = path.split("/").filter(Boolean);
  const property = segments.length > 0 ? segments[segments.length - 1] : undefined;
  if (segments[0] !== "pages" || segments[2] !== "children") return property ? { property } : {};
  const page = (doc.pages ?? [])[Number(segments[1])];
  if (!page) return property ? { property } : {};
  let node: unknown = page.children?.[Number(segments[3])];
  let cursor = 4;
  while (node && typeof node === "object" && segments[cursor] === "children" && segments[cursor + 1] !== undefined) {
    const children = (node as { children?: unknown[] }).children;
    node = Array.isArray(children) ? children[Number(segments[cursor + 1])] : undefined;
    cursor += 2;
  }
  if (!node || typeof node !== "object") return property ? { property } : {};
  const record = node as Record<string, unknown>;
  return {
    ...(typeof record.id === "string" ? { elementId: record.id } : {}),
    ...(typeof record.name === "string" ? { elementName: record.name } : {}),
    ...(property ? { property } : {})
  };
}

function failuresFromLossyRepairs(
  doc: DesignDocument,
  repairs: ReadonlyArray<{ path: string; message: string }>
): SandboxFailure[] {
  return repairs.map((repair) => {
    const suggestion = suggestionOf(repair.message);
    return {
      ...repairLocation(doc, repair.path),
      message: repair.message,
      ...(suggestion ? { suggestion } : {})
    };
  });
}

function ownerIndexByElement(doc: DesignDocument, outcomes: readonly OpOutcome[]): Map<string, OpOutcome> {
  const byId = new Map<string, Record<string, unknown>>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    if (typeof record.id === "string") byId.set(record.id, record);
    if (Array.isArray(record.children)) {
      for (const child of record.children) walk(child);
    }
  };
  for (const page of doc.pages ?? []) {
    for (const child of page.children ?? []) walk(child);
  }
  const owners = new Map<string, OpOutcome>();
  for (const outcome of outcomes) {
    if (!outcome.id) continue;
    const node = byId.get(outcome.id);
    if (!node) continue;
    const ids = new Set<string>();
    collectSubtreeIds(node, ids);
    for (const id of ids) {
      if (!owners.has(id)) owners.set(id, outcome);
    }
  }
  return owners;
}

function attachFailureOwners(
  doc: DesignDocument,
  outcomes: readonly OpOutcome[],
  failures: readonly SandboxFailure[]
): SandboxFailure[] {
  if (!failures.some((failure) => failure.opIndex === undefined && failure.elementId)) return [...failures];
  const owners = ownerIndexByElement(doc, outcomes);
  return failures.map((failure) => {
    if (failure.opIndex !== undefined || !failure.elementId) return failure;
    const outcome = owners.get(failure.elementId);
    return outcome ? { ...failure, opIndex: outcome.index, op: outcome.op } : failure;
  });
}

function mergeFailures(failures: readonly SandboxFailure[]): SandboxFailure[] {
  const merged: SandboxFailure[] = [];
  const byKey = new Map<string, SandboxFailure>();
  for (const failure of failures) {
    const key = [
      failure.opIndex ?? "",
      failure.opIndex === undefined ? (failure.elementId ?? "") : "",
      failure.property ?? "",
      failure.message,
      failure.suggestion ?? ""
    ].join("|");
    const existing = byKey.get(key);
    if (existing) {
      existing.occurrences = (existing.occurrences ?? 1) + 1;
      continue;
    }
    const copy = { ...failure };
    byKey.set(key, copy);
    merged.push(copy);
  }
  return merged;
}

export function collectTouchedIds(
  opsInput: unknown,
  outcomes: readonly { id?: string; ids?: readonly string[] }[] = []
): Set<string> {
  const touched = new Set<string>();
  for (const o of outcomes) {
    if (o.id) touched.add(o.id);
    if (o.ids) {
      for (const id of o.ids) touched.add(id);
    }
  }
  if (!Array.isArray(opsInput)) return touched;
  for (let i = 0; i < opsInput.length; i += 1) {
    const op = opsInput[i];
    if (!op || typeof op !== "object") continue;
    const rec = op as Record<string, unknown>;
    const kind = typeof rec.op === "string" ? rec.op : "";
    const isInsert =
      kind === "insert" ||
      kind === "insert-html" ||
      kind === "insert-icon" ||
      kind === "insert-photo" ||
      kind === "insert-video";
    const resolvedOutcomeId = outcomes[i]?.id;
    if (typeof rec.targetId === "string" && rec.targetId && !(kind === "patch" && resolvedOutcomeId)) {
      touched.add(rec.targetId);
    }
    if (!isInsert && typeof rec.parentId === "string" && rec.parentId) touched.add(rec.parentId);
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

export function expandTouchedSubtreeIds(
  doc: DesignDocument,
  touchedIds: ReadonlySet<string>
): Set<string> {
  const scope = new Set<string>(touchedIds);
  if (touchedIds.size === 0) return scope;
  const collectDescendants = (el: { id?: string; children?: unknown[] }, inside: boolean) => {
    const id = el.id;
    const match = inside || Boolean(id && touchedIds.has(id));
    if (match && id) scope.add(id);
    if (Array.isArray(el.children)) {
      for (const child of el.children) {
        if (child && typeof child === "object") {
          collectDescendants(child as { id?: string; children?: unknown[] }, match);
        }
      }
    }
  };
  for (const page of doc.pages ?? []) {
    for (const root of page.children ?? []) {
      collectDescendants(root as { id?: string; children?: unknown[] }, false);
    }
  }
  return scope;
}

function isFindingInScope(elementId: string | undefined, scopeIds: ReadonlySet<string>): boolean {
  if (!elementId || scopeIds.size === 0) return false;
  if (scopeIds.has(elementId)) return true;
  for (const id of scopeIds) {
    if (elementId.startsWith(`${id}_`)) return true;
  }
  return false;
}

function relayoutAllPages(doc: DesignDocument): DesignDocument {
  const resolver = instanceSizeResolver(doc);
  return {
    ...doc,
    pages: (doc.pages ?? []).map((page) => ({
      ...page,
      children: relayoutDocumentTree(page.children ?? [], resolver)
    }))
  };
}

export function canonicalizeDocForDiff(doc: DesignDocument): DesignDocument {
  return relayoutAllPages(syncDocumentBindings(normalizeRuntimeDocument(doc).document));
}

function docCheckFindings(doc: DesignDocument) {
  return runCheckWith(doc, { geometry: true, fonts: false }).report.findings;
}

export function sandboxValidateCandidate(
  beforeDoc: DesignDocument,
  candidateDoc: DesignDocument,
  touchedIds: ReadonlySet<string> = new Set()
): {
  ok: boolean;
  doc: DesignDocument;
  lossyRepairs: Array<{ path: string; message: string }>;
  errors: Array<{ elementId?: string; message: string; hint?: string }>;
  failures: SandboxFailure[];
  warningsCount: number;
} {
  const baselineNorm = normalizeRuntimeDocument(beforeDoc);
  const baselineRepairSigs = new Set(
    baselineNorm.repairs.filter((r) => r.severity !== "info").map((r) => `${r.path}::${r.message}`)
  );
  const baselineSigs = new Set(
    docCheckFindings(beforeDoc)
      .filter((d) => d.level === "error")
      .map((d) => errorSignature(d.elementId, d.message))
  );

  const normalized = normalizeRuntimeDocument(candidateDoc);
  const lossyRepairs = normalized.repairs
    .filter((r) => r.severity !== "info" && !baselineRepairSigs.has(`${r.path}::${r.message}`))
    .map((r) => ({ path: r.path, message: r.message }));
  if (lossyRepairs.length > 0) {
    return {
      ok: false,
      doc: beforeDoc,
      lossyRepairs,
      errors: [],
      failures: failuresFromLossyRepairs(normalized.document, lossyRepairs),
      warningsCount: 0
    };
  }

  const synced = relayoutAllPages(syncDocumentBindings(normalized.document));
  const findings = docCheckFindings(synced);
  const scopeIds = expandTouchedSubtreeIds(synced, touchedIds);

  const errors = findings
    .filter((d) => {
      if (d.level !== "error") return false;
      const sig = errorSignature(d.elementId, d.message);
      if (!baselineSigs.has(sig)) return true;
      return isFindingInScope(d.elementId, scopeIds);
    })
    .map((d) => ({
      ...(d.elementId ? { elementId: d.elementId } : {}),
      message: d.message,
      ...(d.hint ? { hint: d.hint } : {})
    }));

  if (errors.length > 0) {
    const failures = errors.map((error) => {
      const suggestion = suggestionOf(error.message);
      return {
        ...(error.elementId ? { elementId: error.elementId } : {}),
        message: error.message,
        ...(suggestion ? { suggestion } : {})
      };
    });
    return { ok: false, doc: beforeDoc, lossyRepairs: [], errors, failures, warningsCount: 0 };
  }

  const warningsCount = findings.filter(
    (d) => d.level === "warning" && (scopeIds.size === 0 || isFindingInScope(d.elementId, scopeIds))
  ).length;
  return { ok: true, doc: synced, lossyRepairs: [], errors: [], failures: [], warningsCount };
}

function collectSubtreeIds(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== "object") return;
  const rec = node as Record<string, unknown>;
  if (typeof rec.id === "string" && rec.id) out.add(rec.id);
  if (Array.isArray(rec.children)) {
    for (const child of rec.children) collectSubtreeIds(child, out);
  }
}

function filterCascadeFailures(opsInput: unknown, outcomes: OpOutcome[]): OpOutcome[] {
  const failed = outcomes.filter((o) => !o.ok);
  if (failed.length <= 1 || !Array.isArray(opsInput)) return failed;
  const failedCreatedIds = new Set<string>();
  const kept: OpOutcome[] = [];
  for (const o of failed) {
    const missingMatch = /^no (?:element|container) with id "([^"]+)"/.exec(o.detail);
    if (missingMatch && failedCreatedIds.has(missingMatch[1])) continue;
    kept.push(o);
    const raw = opsInput[o.index];
    if (raw && typeof raw === "object") {
      const rec = raw as Record<string, unknown>;
      if (typeof rec.id === "string" && rec.id) failedCreatedIds.add(rec.id);
      if (rec.element) collectSubtreeIds(rec.element, failedCreatedIds);
    }
    if (o.id) failedCreatedIds.add(o.id);
  }
  return kept;
}

export { sandboxApplyDslBlocks, resolveDslPageId } from "./sandbox-dsl";
export type { DslBlockResult, SandboxDslResult, SandboxDslOptions } from "./sandbox-dsl";

export function sandboxApplyOps(doc: DesignDocument, opsInput: unknown): SandboxApplyResult {
  const result = applyOps(doc, opsInput);
  const failedOutcomes = filterCascadeFailures(opsInput, result.outcomes);
  if (failedOutcomes.length > 0) {
    return {
      ok: false,
      doc,
      outcomes: failedOutcomes,
      lossyRepairs: [],
      errors: failedOutcomes.map((o) => ({ elementId: o.id, message: `${o.op}: ${o.detail}` })),
      failures: failedOutcomes.map((o) => {
        const suggestion = suggestionOf(o.detail);
        return {
          opIndex: o.index,
          op: o.op,
          ...(o.id ? { elementId: o.id } : {}),
          message: o.detail,
          ...(suggestion ? { suggestion } : {})
        };
      }),
      warningsCount: 0
    };
  }

  const touchedIds = collectTouchedIds(opsInput, result.outcomes);
  const validated = sandboxValidateCandidate(doc, result.doc, touchedIds);
  const failures = mergeFailures(attachFailureOwners(result.doc, result.outcomes, validated.failures));
  return {
    ...validated,
    failures,
    outcomes: result.outcomes
  };
}

export function validatePreviewDoc(beforeDoc: DesignDocument, candidateDoc: DesignDocument): DesignDocument | null {
  const validated = sandboxValidateCandidate(beforeDoc, candidateDoc);
  return validated.ok ? validated.doc : null;
}

export interface CompactCheckSummary {
  ok: boolean;
  errorCount: number;
  warningCount: number;
  findings: Array<{
    level: string;
    source: string;
    elementId?: string;
    message: string;
    code?: string;
    count?: number;
    elementIds?: string[];
    estimated?: true;
  }>;
  omittedFindings?: number;
}

const CHECK_LEVEL_ORDER: Record<string, number> = { error: 0, warning: 1, info: 2 };

export function summarizeCheckReport(report: CheckReport, maxItems = 15): CompactCheckSummary {
  const ordered = [...report.findings].sort((a, b) => {
    const byLevel = (CHECK_LEVEL_ORDER[a.level] ?? 3) - (CHECK_LEVEL_ORDER[b.level] ?? 3);
    if (byLevel !== 0) return byLevel;
    const aHint = a.code === "component-candidate" ? 0 : 1;
    const bHint = b.code === "component-candidate" ? 0 : 1;
    return aHint - bHint;
  });
  const grouped: Array<{
    level: string;
    source: string;
    elementId?: string;
    message: string;
    code?: string;
    count: number;
    elementIds: string[];
    estimated?: true;
  }> = [];
  const indexByKey = new Map<string, number>();
  for (const f of ordered) {
    const key = `${f.level}::${f.source}::${f.code ?? ""}::${f.message}`;
    const hit = indexByKey.get(key);
    if (hit === undefined) {
      indexByKey.set(key, grouped.length);
      grouped.push({
        level: f.level,
        source: f.source,
        ...(f.elementId ? { elementId: f.elementId } : {}),
        message: f.estimated ? `${f.message} (text width estimated)` : f.message,
        ...(f.code ? { code: f.code } : {}),
        count: 1,
        elementIds: f.elementId ? [f.elementId] : [],
        ...(f.estimated ? { estimated: true as const } : {})
      });
    } else {
      const entry = grouped[hit];
      entry.count += 1;
      if (f.elementId && !entry.elementIds.includes(f.elementId)) entry.elementIds.push(f.elementId);
    }
  }
  const omittedFindings = grouped.length > maxItems ? grouped.slice(maxItems).reduce((sum, g) => sum + g.count, 0) : 0;
  return {
    ok: report.ok,
    errorCount: report.counts.error,
    warningCount: report.counts.warning,
    findings: grouped.slice(0, maxItems).map(({ count, elementIds, ...rest }) => ({
      ...rest,
      ...(count > 1 ? { count, elementIds } : {})
    })),
    ...(omittedFindings > 0 ? { omittedFindings } : {})
  };
}

export function summarizeNewCheckReport(
  beforeDoc: DesignDocument,
  report: CheckReport,
  touchedIds: ReadonlySet<string>,
  currentDoc?: DesignDocument,
  maxItems = 15
): CompactCheckSummary {
  const scopeIds = currentDoc ? expandTouchedSubtreeIds(currentDoc, touchedIds) : new Set(touchedIds);
  const baselineSigs = new Set(
    docCheckFindings(beforeDoc).map((d) => errorSignature(d.elementId, d.message))
  );
  const findings = report.findings.filter((f) => {
    if (scopeIds.size > 0) {
      if (f.elementId) return isFindingInScope(f.elementId, scopeIds);
      return !baselineSigs.has(errorSignature(undefined, f.message));
    }
    return !baselineSigs.has(errorSignature(f.elementId, f.message));
  });
  const errorCount = findings.filter((f) => f.level === "error").length;
  const warningCount = findings.filter((f) => f.level === "warning").length;
  return summarizeCheckReport(
    {
      ...report,
      ok: errorCount === 0,
      counts: { ...report.counts, error: errorCount, warning: warningCount },
      findings
    },
    maxItems
  );
}
