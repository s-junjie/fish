import type { ToolCall } from "../transport/adapters";
import type { AgentStrings } from "../i18n";
import type { AgentRoundLog } from "./run-log";
import type { ToolTraceStep, TurnTimelineItem } from "../storage";
import { parseToolOutputForLog, sanitizeForLog } from "./run-log";
import { TRACE_IO_LIMIT, truncateText } from "./context-window";
import { summarizeStepDetail } from "./step-summary";
import { executeAgentTool, type ToolExecContext } from "./tools";

export interface ToolExecutionResult {
  output: string;
  ok: boolean;
  mutating?: boolean;
}

export function isParallelReadOnlyToolCall(name: string, args: Record<string, unknown>): boolean {
  if (name === "inspect_node" || name === "query_nodes" || name === "get_brief" || name === "schema_lookup") {
    return true;
  }
  if (name === "manage_comments") {
    const action = typeof args.action === "string" ? args.action.trim().toLowerCase() : "list";
    return action === "list" || action === "pending" || action === "context";
  }
  return false;
}

export interface ToolBatchParams {
  toolCalls: ToolCall[];
  roundNum: number;
  execCtx: ToolExecContext;
  traces: ToolTraceStep[];
  timeline: TurnTimelineItem[];
  roundLog: AgentRoundLog;
  strings: AgentStrings;
  emit: () => void;
  signal: AbortSignal;
  onOutcome: (tc: ToolCall, res: ToolExecutionResult, step: ToolTraceStep, durationMs: number) => boolean;
}

export async function runToolCallBatches(params: ToolBatchParams): Promise<{ stopped: boolean }> {
  const { toolCalls, roundNum, execCtx, traces, timeline, roundLog, strings, emit, signal, onOutcome } = params;
  let callIndex = 0;
  while (callIndex < toolCalls.length) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    const firstCall = toolCalls[callIndex];
    const batch: ToolCall[] = [firstCall];
    if (isParallelReadOnlyToolCall(firstCall.name, firstCall.arguments)) {
      while (callIndex + batch.length < toolCalls.length) {
        const nextCall = toolCalls[callIndex + batch.length];
        if (!isParallelReadOnlyToolCall(nextCall.name, nextCall.arguments)) break;
        batch.push(nextCall);
      }
      callIndex += batch.length - 1;
    }
    const entries = batch.map((tc) => {
      const step: ToolTraceStep = {
        id: `trace_${traces.length}`,
        tool: tc.name,
        status: "running",
        input: truncateText(JSON.stringify(tc.arguments), TRACE_IO_LIMIT)
      };
      traces.push(step);
      timeline.push({ id: `tl_tool_${traces.length - 1}`, kind: "tool", round: roundNum, step });
      return { tc, step, t0: performance.now() };
    });
    emit();
    const results = await Promise.all(
      entries.map(async (entry): Promise<ToolExecutionResult> => {
        try {
          return await executeAgentTool(entry.tc.name, entry.tc.arguments, execCtx);
        } catch (toolErr) {
          if (signal.aborted || (toolErr as Error)?.name === "AbortError") throw toolErr;
          const errMsg = toolErr instanceof Error ? toolErr.message : String(toolErr);
          return {
            ok: false,
            mutating: entry.tc.name === "apply_ops" || entry.tc.name === "edit_canvas",
            output: JSON.stringify({
              ok: false,
              error: errMsg,
              hint:
                entry.tc.name === "apply_ops"
                  ? "Split large or deeply nested batches into smaller ops and retry."
                  : entry.tc.name === "edit_canvas"
                    ? "Split large edits into smaller edit_canvas calls and retry."
                    : undefined
            })
          };
        }
      })
    );
    for (let j = 0; j < entries.length; j += 1) {
      const entry = entries[j];
      const res = results[j];
      const dur = Math.round(performance.now() - entry.t0);
      entry.step.durationMs = dur;
      entry.step.status = res.ok ? "done" : "error";
      entry.step.detail = summarizeStepDetail(entry.tc.name, res.output, res.ok, strings);
      entry.step.output = truncateText(res.output, TRACE_IO_LIMIT);
      roundLog.toolCalls.push({
        tool: entry.tc.name,
        arguments: sanitizeForLog(entry.tc.arguments),
        ok: res.ok,
        durationMs: dur,
        output: parseToolOutputForLog(res.output)
      });
      emit();
      if (onOutcome(entry.tc, res, entry.step, dur)) return { stopped: true };
    }
    callIndex += 1;
  }
  return { stopped: false };
}
