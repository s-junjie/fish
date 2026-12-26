import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage } from "../../_host";
import type { AgentStrings } from "../i18n";
import type { SubAgentRunSummary } from "../storage";

export interface SubAgentReceiptControls {
  isUndone: (receiptId: string | undefined) => boolean;
  isComparing: (receiptId: string | undefined) => boolean;
  onCompare: (receiptId: string) => void;
  onUndo: (receiptId: string) => void;
  onRedo: (receiptId: string) => void;
  onUndoBatch: (receiptIds: string[]) => void;
  onRedoBatch: (receiptIds: string[]) => void;
}

interface SubAgentGroupCardProps {
  context: PluginHostContext;
  strings: AgentStrings;
  subAgents: readonly SubAgentRunSummary[];
  expandedSubId: string | null;
  onToggleExpand: (subId: string) => void;
  onStopBackground?: () => void;
  receiptControls?: SubAgentReceiptControls;
}

const SUBAGENT_DOTS = [
  "bg-agent-cursor",
  "bg-agent-cursor-2",
  "bg-agent-cursor-3",
  "bg-agent-cursor-4",
  "bg-agent-cursor-5"
] as const;

export function SubAgentGroupCard({
  context,
  strings,
  subAgents,
  expandedSubId,
  onToggleExpand,
  onStopBackground,
  receiptControls
}: SubAgentGroupCardProps) {
  const { Button } = context.ui;
  if (subAgents.length === 0) return null;

  const doneCount = subAgents.filter((s) => s.status === "done").length;
  const runningCount = subAgents.filter((s) => s.status === "running" || s.status === "waiting").length;
  const activeReceiptIds = subAgents
    .filter((s) => s.scopedReceiptId && !receiptControls?.isUndone(s.scopedReceiptId) && s.status === "done")
    .map((s) => s.scopedReceiptId as string);
  const undoneReceiptIds = subAgents
    .filter((s) => s.scopedReceiptId && (receiptControls?.isUndone(s.scopedReceiptId) || s.status === "reverted"))
    .map((s) => s.scopedReceiptId as string);
  const isAnyRunning = subAgents.some((s) => s.status === "running" || s.status === "waiting");

  const focusTarget = (targetId: string | undefined) => {
    if (!targetId) return;
    const page = getActivePage(context.docRef.current);
    const el = findElementById(page.children ?? [], targetId);
    if (!el) return;
    context.select(new Set([el.id]));
    context.focusElements([el]);
  };

  return (
    <div data-subagent-group="true" className="flex flex-col gap-1.5 select-none">
      <div className="rounded-popover bg-surface border border-rule overflow-hidden divide-y divide-rule">
        {subAgents.map((sub, idx) => {
          const expanded = expandedSubId === sub.id;
          const undone = Boolean(sub.scopedReceiptId && receiptControls?.isUndone(sub.scopedReceiptId)) || sub.status === "reverted";
          const comparing = Boolean(sub.scopedReceiptId && receiptControls?.isComparing(sub.scopedReceiptId));
          const toneDot = SUBAGENT_DOTS[((sub.colorIndex ?? idx) % SUBAGENT_DOTS.length + SUBAGENT_DOTS.length) % SUBAGENT_DOTS.length];
          const isRunning = sub.status === "running";
          const dotClass =
            isRunning || sub.status === "waiting"
              ? toneDot
              : sub.status === "error"
                ? "bg-measure-coral"
                : undone
                  ? "bg-ink-muted"
                  : sub.status === "done"
                    ? toneDot
                    : "bg-ink-muted";

          return (
            <div key={sub.id} data-subagent-row={sub.id}>
              <button
                type="button"
                onClick={() => onToggleExpand(sub.id)}
                className="w-full h-8 px-2.5 flex items-center justify-between gap-2 text-left hover:bg-raised transition-colors"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="relative inline-flex w-1.5 h-1.5 shrink-0" aria-hidden="true">
                    {isRunning && <span className={`absolute inset-0 rounded-full ${toneDot} fish-cursor-ping`} />}
                    <span className={`relative w-1.5 h-1.5 rounded-full ${dotClass}`} />
                  </span>
                  <span
                    className={`text-row font-medium truncate ${
                      undone ? "text-ink-muted line-through" : "text-ink"
                    }`}
                  >
                    {sub.name}
                  </span>
                </span>
                <span className="text-meta font-mono text-ink-muted shrink-0 truncate max-w-[140px]">
                  {undone ? strings.diffUndone : sub.stepText}
                </span>
              </button>

              {expanded && (
                <div className="px-3 pb-2.5 pt-1 bg-panel flex flex-col gap-1.5">
                  {sub.steps.length > 0 && (
                    <div className="flex flex-col gap-0.5 text-meta font-mono text-ink-muted">
                      {sub.steps.map((step, i) => (
                        <div key={i} className="truncate">
                          · {step}
                        </div>
                      ))}
                    </div>
                  )}
                  {sub.summary && <div className="text-row text-ink-dim">{sub.summary}</div>}
                  {sub.error && <div className="text-row text-measure-coral break-words">{sub.error}</div>}
                  {sub.scopedReceiptId && receiptControls && !isAnyRunning && (
                    <div className="flex items-center gap-1.5 pt-1">
                      {undone ? (
                        <Button
                          variant="primary"
                          size="text"
                          onClick={() => receiptControls.onRedo(sub.scopedReceiptId!)}
                        >
                          {strings.diffRedo}
                        </Button>
                      ) : (
                        <>
                          {sub.targetId && (
                            <Button
                              variant="ghost"
                              size="text"
                              onClick={() => focusTarget(sub.targetId)}
                            >
                              {strings.diffSelectChanged}
                            </Button>
                          )}
                          <Button
                            variant={comparing ? "primary" : "ghost"}
                            size="text"
                            onClick={() => receiptControls.onCompare(sub.scopedReceiptId!)}
                          >
                            {comparing ? strings.diffExitCompare : strings.diffCompare}
                          </Button>
                          <Button
                            variant="ghost"
                            size="text"
                            onClick={() => receiptControls.onUndo(sub.scopedReceiptId!)}
                          >
                            {strings.diffUndo}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {isAnyRunning && onStopBackground && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="inline-flex items-center gap-1.5 text-meta font-mono text-ink-dim">
            <span className="w-1.5 h-1.5 rounded-full bg-agent-cursor animate-pulse-soft" aria-hidden="true" />
            <span>{strings.subAgentsBackground(runningCount)}</span>
          </span>
          <Button variant="ghost" size="text" onClick={onStopBackground}>
            {strings.subAgentsStopBackground}
          </Button>
        </div>
      )}

      {!isAnyRunning && receiptControls && (activeReceiptIds.length > 0 || undoneReceiptIds.length > 0) && (
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-meta font-mono text-ink-muted tabular-nums">
            {strings.subAgentsSummary(doneCount, subAgents.length)}
          </span>
          <div className="flex items-center gap-1.5">
            {activeReceiptIds.length > 0 && (
              <Button
                variant="ghost"
                size="text"
                onClick={() => receiptControls.onUndoBatch(activeReceiptIds)}
              >
                {strings.diffUndoAll}
              </Button>
            )}
            {undoneReceiptIds.length > 0 && (
              <Button
                variant="primary"
                size="text"
                onClick={() => receiptControls.onRedoBatch(undoneReceiptIds)}
              >
                {undoneReceiptIds.length > 1 ? strings.diffRedoAll : strings.diffRedo}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
