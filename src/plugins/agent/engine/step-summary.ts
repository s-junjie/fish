import type { AgentStrings } from "../i18n";

export function summarizeStepDetail(tool: string, rawOutput: string, ok: boolean, strings: AgentStrings): string {
  try {
    const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
    if (tool === "query_nodes" && typeof parsed.count === "number") return strings.stepMatches(parsed.count);
    if (tool === "edit_canvas") {
      const applied = typeof parsed.appliedCount === "number" ? parsed.appliedCount : 0;
      const failed = typeof parsed.failedCount === "number" ? parsed.failedCount : 0;
      const skipped = typeof parsed.skippedCount === "number" ? parsed.skippedCount : 0;
      if (ok) return strings.dslAppliedSummary(applied);
      if (applied > 0 || failed > 0 || skipped > 0) return strings.dslPartialSummary(applied, failed, skipped);
      return typeof parsed.error === "string" && parsed.error ? parsed.error.slice(0, 96) : strings.sandboxRejected;
    }
    if (tool === "apply_ops") {
      if (ok && typeof parsed.applied === "number") return strings.stepOpsApplied(parsed.applied);
      if (ok && Array.isArray(parsed.outcomes)) return strings.stepOpsApplied(parsed.outcomes.length);
      const repairs = Array.isArray(parsed.lossyRepairs)
        ? (parsed.lossyRepairs as Array<{ message?: unknown }>)
        : [];
      const errors = Array.isArray(parsed.errors) ? (parsed.errors as Array<{ message?: unknown }>) : [];
      const outcomes = Array.isArray(parsed.outcomes)
        ? (parsed.outcomes as Array<{ ok?: unknown; detail?: unknown }>)
        : [];
      const firstFailedOutcome = outcomes.find((o) => o && o.ok === false && typeof o.detail === "string");
      const reason =
        (typeof repairs[0]?.message === "string" && repairs[0].message) ||
        (typeof errors[0]?.message === "string" && errors[0].message) ||
        (typeof firstFailedOutcome?.detail === "string" && firstFailedOutcome.detail) ||
        (typeof parsed.error === "string" && parsed.error) ||
        "";
      return reason ? reason.slice(0, 96) : strings.sandboxRejected;
    }
    if (tool === "check_design" && typeof parsed.errorCount === "number") {
      return strings.stepCheckCounts(parsed.errorCount, typeof parsed.warningCount === "number" ? parsed.warningCount : 0);
    }
    if (!ok && typeof parsed.error === "string") return parsed.error.slice(0, 96);
  } catch {
  }
  return ok ? strings.stepOk : strings.stepError;
}
