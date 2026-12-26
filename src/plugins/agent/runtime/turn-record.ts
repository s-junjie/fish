import type { AgentRunResult } from "../engine/agent-loop";
import type { AgentStrings } from "../i18n";
import type { ChatMessage, SubAgentRunSummary, ToolTraceStep, TurnTimelineItem } from "../storage";
import type { ActiveTurn } from "../ui/MessageStream";

export function buildProvisionalStoppedMessage(
  turn: ActiveTurn,
  activeSubAgents: readonly SubAgentRunSummary[],
  abortedLabel: string
): ChatMessage {
  const stoppedTraces: ToolTraceStep[] = turn.traces.map((t) =>
    t.status === "running" ? { ...t, status: "error" as const } : { ...t }
  );
  const stoppedTimeline: TurnTimelineItem[] = (turn.timeline ?? []).map((item) =>
    item.kind === "tool" && item.step.status === "running"
      ? { ...item, step: { ...item.step, status: "error" as const } }
      : item
  );
  const stoppedSubs: SubAgentRunSummary[] = activeSubAgents.map((a) =>
    a.status === "running" || a.status === "waiting"
      ? { ...a, status: "stopped" as const, stepText: "Stopped" }
      : a
  );
  return {
    id: turn.id,
    role: "assistant",
    content: turn.content.trim() || abortedLabel || "Stopped.",
    ...(turn.thinking ? { thinking: turn.thinking } : {}),
    ...(stoppedTimeline.length > 0 ? { timeline: stoppedTimeline } : {}),
    ...(stoppedTraces.length > 0 ? { traces: stoppedTraces } : {}),
    ...(turn.usage ? { usage: turn.usage } : {}),
    ...(stoppedSubs.length > 0 ? { subAgents: stoppedSubs } : {}),
    durationMs: Math.max(0, Date.now() - turn.startedAt),
    createdAt: Date.now()
  };
}

export function buildFinalAssistantMessage(opts: {
  assistantId: string;
  result: AgentRunResult;
  completedSubAgents: readonly SubAgentRunSummary[];
  existingSaved?: ChatMessage;
  bgRunning: boolean;
  strings: AgentStrings;
}): { message: ChatMessage; mergedSubs: SubAgentRunSummary[] } {
  const { assistantId, result, completedSubAgents, existingSaved, bgRunning, strings } = opts;
  const sourceSubs =
    result.subAgents && result.subAgents.length > 0 ? result.subAgents : completedSubAgents;
  const finalizedSubs = sourceSubs.map((a) =>
    result.aborted && (a.status === "running" || a.status === "waiting")
      ? { ...a, status: "stopped" as const, stepText: "Stopped" }
      : a
  );
  const mergedTraces =
    result.traces.length > 0 ? result.traces : (existingSaved?.traces ?? []);
  const mergedTimeline =
    result.timeline.length > 0 ? result.timeline : (existingSaved?.timeline ?? []);
  const mergedSubs =
    finalizedSubs.length > 0 ? finalizedSubs : (existingSaved?.subAgents ?? []);
  const message: ChatMessage = {
    id: assistantId,
    role: "assistant",
    content: result.assistantText || existingSaved?.content || strings.aborted,
    ...(result.thinking || existingSaved?.thinking ? { thinking: result.thinking || existingSaved?.thinking } : {}),
    ...(mergedTimeline.length > 0 ? { timeline: mergedTimeline } : {}),
    durationMs: result.runLog.durationMs,
    runLogId: result.runLog.id,
    createdAt: existingSaved?.createdAt ?? Date.now(),
    traces: mergedTraces,
    usage: result.usage,
    ...(result.turnSummary ? { turnSummary: result.turnSummary } : {}),
    ...(result.receipt && !bgRunning ? { receipt: result.receipt } : {}),
    ...(mergedSubs.length > 0 ? { subAgents: mergedSubs } : {}),
    ...(result.scopedReceipt && !bgRunning ? { scopedReceiptId: result.scopedReceipt.id } : {}),
    ...(result.pausedAtLimit ? { pausedAtLimit: true } : {}),
    ...(result.error ? { error: result.error } : {})
  };
  return { message, mergedSubs };
}
