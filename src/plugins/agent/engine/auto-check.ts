import type { DesignDocument } from "../../../core/dsl/types";
import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import type { ToolTraceStep, TurnTimelineItem } from "../storage";
import type { AssistantReplayMeta } from "../transport/adapters";
import type { CheckCounts } from "./context-window";
import type { AgentRoundLog } from "./run-log";
import { summarizeNewCheckReport } from "./sandbox-commit";
import { waitForDomRender } from "./tools";
import type { TranscriptMessage } from "./transcript";

export async function runPostTurnAutoCheck(opts: {
  host: PluginHostContext;
  beforeDoc: DesignDocument;
  currentDoc: DesignDocument;
  touchedIds: ReadonlySet<string>;
  roundNum: number;
  traces: ToolTraceStep[];
  timeline: TurnTimelineItem[];
  roundLog: AgentRoundLog;
  messages: TranscriptMessage[];
  turnText: string;
  roundMeta?: AssistantReplayMeta;
  allowRepair?: boolean;
  emit: () => void;
}): Promise<{ finalCheck: CheckCounts; needsRepair: boolean }> {
  const {
    host,
    beforeDoc,
    currentDoc,
    touchedIds,
    roundNum,
    traces,
    timeline,
    roundLog,
    messages,
    turnText,
    roundMeta,
    emit
  } = opts;
  const checkTrace: ToolTraceStep = {
    id: `trace_${traces.length}`,
    tool: "check_design",
    status: "running",
    input: '{"geometry":true,"ink":true}'
  };
  traces.push(checkTrace);
  const checkItem: TurnTimelineItem = {
    id: `tl_tool_${traces.length - 1}`,
    kind: "tool",
    round: roundNum,
    step: checkTrace
  };
  const lastIdx = timeline.length - 1;
  if (lastIdx >= 0 && timeline[lastIdx].kind === "text" && timeline[lastIdx].round === roundNum) {
    timeline.splice(lastIdx, 0, checkItem);
  } else {
    timeline.push(checkItem);
  }
  emit();

  const t0 = performance.now();
  await waitForDomRender();
  const report = await host.checkLive!({ geometry: true, ink: true });
  const summary = summarizeNewCheckReport(beforeDoc, report, touchedIds, currentDoc);
  const finalCheck: CheckCounts = { errorCount: summary.errorCount, warningCount: summary.warningCount };
  const checkDur = Math.round(performance.now() - t0);
  checkTrace.durationMs = checkDur;
  checkTrace.status = summary.errorCount === 0 ? "done" : "error";
  checkTrace.detail = `${summary.errorCount} err · ${summary.warningCount} warn`;
  checkTrace.output = JSON.stringify({
    errorCount: summary.errorCount,
    warningCount: summary.warningCount,
    findings: summary.findings
  });
  const postCheck = {
    tool: "check_design (auto)",
    arguments: { geometry: true, ink: true },
    ok: summary.errorCount === 0,
    durationMs: checkDur,
    output: summary
  };
  roundLog.postChecks = [...(roundLog.postChecks ?? []), postCheck];
  emit();

  const hasBlockingErrors = summary.errorCount > 0;
  if (hasBlockingErrors && opts.allowRepair !== false) {
    const curIdx = timeline.indexOf(checkItem);
    if (curIdx >= 0 && curIdx < timeline.length - 1) {
      timeline.splice(curIdx, 1);
      timeline.push(checkItem);
    }
    emit();
    const counts: string[] = [];
    if (summary.errorCount > 0) counts.push(`${summary.errorCount} error(s)`);
    if (summary.warningCount > 0) counts.push(`${summary.warningCount} new warning(s)`);
    const blockingFindings = summary.findings.filter((f) => f.level === "error");
    messages.push({
      role: "assistant",
      content: turnText || "(applied edits)",
      ...(roundMeta ? { meta: roundMeta } : {}),
      source: "assistant"
    });
    messages.push({
      role: "user",
      content: `Live canvas check found ${counts.join(" and ")}:\n${JSON.stringify(blockingFindings.length > 0 ? blockingFindings : summary.findings)}\nPlease fix the errors with a compact edit_canvas call.`,
      source: "auto-check"
    });
    return { finalCheck, needsRepair: true };
  }

  return { finalCheck, needsRepair: false };
}
