import type { DesignDocument } from "../../../core/dsl/types";
import type { ToolTraceStep, TurnTimelineItem } from "../storage";
import type { AgentStrings } from "../i18n";
import type { AgentRoundLog } from "./run-log";
import { extractFishDslFences, type DeclaredParentMap } from "../../_shared/agent-core/flat-dsl";
import { runFlatDslBatches } from "./dsl-exec";

export interface DslFenceExecResult {
  found: boolean;
  doc: DesignDocument;
  appliedIds: Set<string>;
  mutated: boolean;
  appliedCount: number;
  failedCount: number;
  skippedCount: number;
  hadFailures: boolean;
  visualChanged: boolean;
  errorSignature?: string;
  feedbackText?: string;
}

export async function executeFishDslFences(opts: {
  turnText: string;
  currentDoc: DesignDocument;
  roundNum: number;
  strings: AgentStrings;
  traces: ToolTraceStep[];
  timeline: TurnTimelineItem[];
  roundLog?: AgentRoundLog;
  pendingParents?: DeclaredParentMap;
}): Promise<DslFenceExecResult> {
  const startedAt = Date.now();
  const fences = extractFishDslFences(opts.turnText);
  if (fences.length === 0) {
    return {
      found: false,
      doc: opts.currentDoc,
      appliedIds: new Set(),
      mutated: false,
      appliedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      hadFailures: false,
      visualChanged: false
    };
  }

  const run = await runFlatDslBatches(opts.currentDoc, fences, { pendingParents: opts.pendingParents });
  const detail = run.hadFailures
    ? opts.strings.dslPartialSummary(run.appliedCount, run.failedCount, run.skippedCount)
    : opts.strings.dslAppliedSummary(run.appliedCount);

  const step: ToolTraceStep = {
    id: `dsl_${opts.roundNum}_${opts.traces.length + 1}`,
    tool: "flat_dsl",
    status: run.hadFailures ? "error" : "done",
    detail,
    input: `${fences.length} fenced block${fences.length === 1 ? "" : "s"}`,
    output: JSON.stringify({
      appliedCount: run.appliedCount,
      failedCount: run.failedCount,
      skippedCount: run.skippedCount,
      diagnostics: run.diagnostics,
      failed: run.blockResults.filter((r) => !r.ok)
    })
  };
  opts.traces.push(step);
  opts.timeline.push({ id: `tl_${step.id}`, kind: "tool", round: opts.roundNum, step });
  opts.roundLog?.toolCalls.push({
    tool: "flat_dsl",
    arguments: { blocks: fences.length },
    ok: !run.hadFailures,
    durationMs: Date.now() - startedAt,
    output: {
      appliedCount: run.appliedCount,
      failedCount: run.failedCount,
      skippedCount: run.skippedCount,
      failed: run.blockResults.filter((r) => !r.ok).slice(0, 12)
    }
  });

  let feedbackText: string | undefined;
  let errorSignature: string | undefined;
  if (run.hadFailures) {
    const idPreview =
      run.committedIds.length > 0
        ? ` (${run.committedIds.slice(0, 12).map((id) => (id.startsWith(":") || id.startsWith("page:") ? id : `#${id}`)).join(", ")}${run.committedIds.length > 12 ? `, +${run.committedIds.length - 12} more` : ""})`
        : "";
    const statusLine =
      run.keptLines
        ? `Already committed and kept (do NOT re-emit): ${run.keptLines}${idPreview}.\nNot applied (${run.failedLines ?? ""}) — fix and emit only these in a compact \`\`\`fish block:`
        : `Nothing was applied. Fix the errors below (${run.failedLines ?? ""}) and emit a compact \`\`\`fish block:`;
    feedbackText = `Flat DSL result: ${detail}.\n${statusLine}\n${run.feedbackSummary}`;
    errorSignature = run.errorSignature ?? `flat_dsl::${detail}`;
  }

  return {
    found: true,
    doc: run.doc,
    appliedIds: run.appliedIds,
    mutated: run.appliedCount > 0,
    appliedCount: run.appliedCount,
    failedCount: run.failedCount,
    skippedCount: run.skippedCount,
    hadFailures: run.hadFailures,
    visualChanged: run.visualChanged,
    ...(errorSignature ? { errorSignature } : {}),
    ...(feedbackText ? { feedbackText } : {})
  };
}
