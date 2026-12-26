import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage, useCallback, useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import {
  AlertGlyph,
  CheckGlyph,
  ChevronDownGlyph,
  CopyGlyph,
  SparkleGlyph,
  SpinnerGlyph
} from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import type { LiveStatus } from "../engine/agent-loop";
import type { ChatMessage, SubAgentRunSummary, ToolTraceStep, TurnTimelineItem, TurnUsage } from "../storage";
import { DiffActions, type LastTurnDiff } from "./DiffBar";
import { SubAgentGroupCard, type SubAgentReceiptControls } from "./SubAgentGroupCard";
import {
  ActivityTimeline,
  AssistantContent,
  cacheHitPercent,
  formatTokenCount,
  formatUsageInline,
  splitTimelineForDisplay,
  ThinkingAccordion,
  TraceAccordion,
  TurnReceiptCard
} from "./TurnTimeline";
import { MarkdownContent, renderUserTextWithMentions } from "./MarkdownContent";
import { resolveLayerDisplayLabel } from "./mention-utils";

export { cacheHitPercent, formatTokenCount };

export interface ActiveTurn {
  id: string;
  startedAt: number;
  content: string;
  thinking?: string;
  timeline?: TurnTimelineItem[];
  traces: ToolTraceStep[];
  usage?: TurnUsage;
  live?: LiveStatus;
}

interface MessageStreamProps {
  context: PluginHostContext;
  strings: AgentStrings;
  messages: ChatMessage[];
  active?: ActiveTurn | null;
  activeSubAgents?: readonly SubAgentRunSummary[];
  expandedSubId?: string | null;
  onToggleExpandSub?: (subId: string) => void;
  onStopBackgroundSubAgents?: () => void;
  receiptControls?: SubAgentReceiptControls;
  busy: boolean;
  hasModel: boolean;
  lastDiff?: LastTurnDiff | null;
  onContinue?: () => void;
  onRetry?: () => void;
  onOpenSettings: () => void;
}

function formatMessageTime(ts: number | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function CopyIconButton({ text, strings }: { text: string; strings: AgentStrings }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      title={copied ? strings.copiedAction : strings.copyAction}
      aria-label={copied ? strings.copiedAction : strings.copyAction}
      className="w-5 h-5 rounded-ctl inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-raised transition-colors"
    >
      {copied ? <CheckGlyph size={11} className="text-success" /> : <CopyGlyph size={11} />}
    </button>
  );
}

function WorkingStatusRow({
  traces,
  usage,
  live,
  hasContent,
  onSelectLayer,
  strings
}: {
  traces: ToolTraceStep[] | undefined;
  usage?: TurnUsage;
  live?: LiveStatus;
  hasContent: boolean;
  onSelectLayer: (id: string) => void;
  strings: AgentStrings;
}) {
  const [thoughtOpen, setThoughtOpen] = useState(true);
  const activeStep = traces?.find((t) => t.status === "running");
  const baseLabel = activeStep
    ? strings.workingTool(activeStep.tool)
    : live?.streamingTool === "edit_canvas"
      ? strings.streamingOps(live.streamingOps ?? 0)
      : live?.streamingTool
        ? strings.workingTool(live.streamingTool)
        : hasContent
          ? strings.responding
          : strings.thinking;
  const callTag = usage && usage.calls > 0 ? `#${usage.calls}` : "";
  const thoughtText = live?.thinking?.trim();
  const showThought = Boolean(thoughtText && !activeStep && !live?.streamingTool);
  const thoughtPreview =
    showThought && thoughtText
      ? thoughtText.replace(/[*`#_]/g, "").replace(/\s+/g, " ").trim()
      : "";

  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => {
          if (showThought) setThoughtOpen((v) => !v);
        }}
        className={`w-full min-h-[24px] py-0.5 flex items-center justify-between gap-2 text-left select-none ${
          showThought ? "cursor-pointer" : "cursor-default"
        }`}
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="w-4 flex items-center justify-center shrink-0">
            <SpinnerGlyph size={11} className="text-brand-strong animate-spin" />
          </span>
          {thoughtPreview ? (
            <>
              <span className="text-row text-ink shrink-0">{strings.thoughtLabel}</span>
              <span className="text-meta text-ink-muted shrink-0">·</span>
              <span className="text-code font-mono truncate min-w-0 flex-1 fish-shimmer">
                {thoughtPreview}
              </span>
            </>
          ) : (
            <span className="text-row truncate fish-shimmer">{baseLabel}</span>
          )}
        </span>
        <span className="flex items-center gap-1.5 shrink-0 text-meta font-mono text-ink-muted tabular-nums">
          {callTag && <span>{callTag}</span>}
          {showThought && (
            <ChevronDownGlyph
              size={11}
              className={`transition-transform ${thoughtOpen ? "rotate-180" : ""}`}
            />
          )}
        </span>
      </button>
      {showThought && thoughtOpen && thoughtText && (
        <div
          data-agent-thinking="true"
          className="ml-2 pl-3 py-1 border-l border-rule-strong max-h-56 overflow-y-auto select-text"
        >
          <MarkdownContent content={thoughtText} onSelectLayer={onSelectLayer} compact />
        </div>
      )}
    </div>
  );
}

export function MessageStream({
  context,
  strings,
  messages,
  active,
  activeSubAgents,
  expandedSubId = null,
  onToggleExpandSub,
  onStopBackgroundSubAgents,
  receiptControls,
  busy,
  hasModel,
  lastDiff,
  onContinue,
  onRetry,
  onOpenSettings
}: MessageStreamProps) {
  const { Button } = context.ui;
  const [atBottom, setAtBottom] = useState(true);
  const atBottomRef = useRef(true);
  const scrollerRef = useRef<HTMLDivElement | null>(null);

  const handleSelectLayer = useCallback(
    (id: string) => {
      const page = getActivePage(context.docRef.current);
      const el = findElementById(page.children ?? [], id);
      context.select(new Set([id]));
      if (el) context.focusElements([el]);
    },
    [context]
  );

  const resolveLayerLabel = useCallback(
    (id: string) => resolveLayerDisplayLabel(context.docRef.current, id),
    [context]
  );

  const scrollHost = useRefEffect<HTMLDivElement>(
    (el) => {
      scrollerRef.current = el;
      const update = () => {
        const near = el.scrollHeight - el.scrollTop - el.clientHeight <= 56;
        atBottomRef.current = near;
        setAtBottom(near);
      };
      el.addEventListener("scroll", update, { passive: true });
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
      update();
      return () => el.removeEventListener("scroll", update);
    },
    [
      messages.length,
      active?.content.length,
      active?.timeline?.length,
      active?.traces.length,
      active?.traces.map((t) => t.status).join(","),
      busy
    ]
  );

  const jumpToLatest = () => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    atBottomRef.current = true;
    setAtBottom(true);
  };

  if (messages.length === 0 && !active && !busy) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-6 flex flex-col items-center justify-center text-center gap-2 font-sans select-none">
        <div className="w-9 h-9 rounded-panel bg-brand-wash text-brand-icon flex items-center justify-center mb-1">
          <SparkleGlyph size={18} />
        </div>
        <div className="text-displaySm text-ink">{strings.emptyTitle}</div>
        <div className="text-row leading-relaxed text-ink-muted max-w-[240px]">{strings.emptySubtitle}</div>
        {!hasModel && (
          <div className="pt-2">
            <Button variant="primary" size="field" onClick={onOpenSettings}>
              {strings.configureByokCta}
            </Button>
          </div>
        )}
      </div>
    );
  }

  const hasActiveLiveStep = Boolean(
    active?.live?.thinking ||
      active?.live?.streamingTool ||
      active?.traces.some((t) => t.status === "running")
  );
  const activeSplit =
    active?.timeline && active.timeline.length > 0
      ? splitTimelineForDisplay(active.timeline, Boolean(active.live?.thinking), hasActiveLiveStep)
      : null;

  return (
    <div className="flex-1 min-h-0 min-w-0 relative flex flex-col">
      <div
        ref={scrollHost}
        className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 py-4 flex flex-col gap-5 font-sans select-text"
      >
        {messages.map((msg, idx) => {
          const isLast = idx === messages.length - 1;
          const useTimeline = Boolean(msg.timeline && msg.timeline.length > 0);
          const split = useTimeline ? splitTimelineForDisplay(msg.timeline!, false) : null;
          const finalDisplayText = split ? split.finalText || (split.activity.length === 0 ? msg.content : "") : msg.content;
          const usageInline = formatUsageInline(msg.usage, strings);
          const copyPayload = finalDisplayText || msg.content;
          const timeLabel = formatMessageTime(msg.createdAt);

          return (
            <div key={msg.id} className="group flex flex-col gap-2 min-w-0">
              {msg.role === "user" ? (
                <div className="flex flex-col items-end gap-1">
                  <div className="max-w-[85%] px-3 py-2 rounded-panel rounded-br-swatch fish-user-bubble text-ui leading-relaxed break-words flex flex-col gap-1.5">
                    <div className="whitespace-pre-wrap">
                      {renderUserTextWithMentions(msg.content, handleSelectLayer, resolveLayerLabel)}
                    </div>
                    {msg.imageCount && msg.imageCount > 0 ? (
                      <div className="flex items-center gap-1 flex-wrap select-none">
                        <span className="px-1.5 py-0.5 rounded-swatch bg-panel border border-rule text-tag font-mono text-ink-muted">
                          {strings.userImagesBadge(msg.imageCount)}
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1.5 pr-0.5 opacity-50 group-hover:opacity-100 transition-opacity select-none">
                    {timeLabel && <span className="text-meta font-mono text-ink-muted tabular-nums">{timeLabel}</span>}
                    <CopyIconButton text={msg.content} strings={strings} />
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {split ? (
                    <>
                      {split.activity.length > 0 && (
                        <ActivityTimeline
                          items={split.activity}
                          usage={msg.usage}
                          durationMs={msg.durationMs}
                          failed={Boolean(msg.error)}
                          onSelectLayer={handleSelectLayer}
                          resolveLayerLabel={resolveLayerLabel}
                          strings={strings}
                        />
                      )}
                      {finalDisplayText && (
                        <AssistantContent
                          content={finalDisplayText}
                          onSelectLayer={handleSelectLayer}
                          resolveLayerLabel={resolveLayerLabel}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      {msg.thinking && (
                        <ThinkingAccordion
                          thinking={msg.thinking}
                          onSelectLayer={handleSelectLayer}
                          resolveLayerLabel={resolveLayerLabel}
                          strings={strings}
                        />
                      )}
                      {msg.traces && msg.traces.length > 0 && (
                        <TraceAccordion
                          traces={msg.traces}
                          usage={msg.usage}
                          failed={Boolean(msg.error)}
                          strings={strings}
                        />
                      )}
                      {msg.content && (
                        <AssistantContent
                          content={msg.content}
                          onSelectLayer={handleSelectLayer}
                          resolveLayerLabel={resolveLayerLabel}
                        />
                      )}
                    </>
                  )}

                  {msg.subAgents && msg.subAgents.length > 0 && (
                    <SubAgentGroupCard
                      context={context}
                      strings={strings}
                      subAgents={msg.subAgents}
                      expandedSubId={expandedSubId}
                      onToggleExpand={(subId) => onToggleExpandSub?.(subId)}
                      onStopBackground={!busy ? onStopBackgroundSubAgents : undefined}
                      receiptControls={receiptControls}
                    />
                  )}

                  {(() => {
                    const msgDiff = lastDiff && lastDiff.messageId === msg.id ? lastDiff : null;
                    const receiptId = msgDiff?.scopedReceiptId ?? msg.scopedReceiptId;
                    const undone = Boolean(receiptId && receiptControls?.isUndone(receiptId));
                    const comparing = Boolean(receiptId && receiptControls?.isComparing(receiptId));
                    const diffActions = msgDiff ? (
                      <DiffActions
                        key={msgDiff.id}
                        context={context}
                        strings={strings}
                        beforeDoc={msgDiff.beforeDoc}
                        afterDoc={msgDiff.afterDoc}
                        diff={msgDiff.diff}
                        undone={undone}
                        comparing={receiptId ? comparing : undefined}
                        onToggleCompare={
                          receiptId && receiptControls
                            ? () => receiptControls.onCompare(receiptId)
                            : undefined
                        }
                        onUndo={
                          receiptId && receiptControls
                            ? () => receiptControls.onUndo(receiptId)
                            : undefined
                        }
                        onRedo={
                          receiptId && receiptControls
                            ? () => receiptControls.onRedo(receiptId)
                            : undefined
                        }
                      />
                    ) : receiptId && receiptControls && (!msg.subAgents || msg.subAgents.length === 0) ? (
                      <div className="flex items-center justify-end gap-1.5 select-none">
                        {undone ? (
                          <>
                            <span className="text-meta text-ink-muted">{strings.diffUndone}</span>
                            <Button variant="primary" size="text" onClick={() => receiptControls.onRedo(receiptId)}>
                              {strings.diffRedo}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant={comparing ? "primary" : "ghost"}
                              size="text"
                              onClick={() => receiptControls.onCompare(receiptId)}
                            >
                              {comparing ? strings.diffExitCompare : strings.diffCompare}
                            </Button>
                            <Button variant="ghost" size="text" onClick={() => receiptControls.onUndo(receiptId)}>
                              {strings.diffUndo}
                            </Button>
                          </>
                        )}
                      </div>
                    ) : null;
                    if (msg.receipt) {
                      return (
                        <TurnReceiptCard
                          receipt={msg.receipt}
                          strings={strings}
                          actions={diffActions}
                        />
                      );
                    }
                    if (!diffActions) return null;
                    return (
                      <div className="px-2.5 py-1.5 rounded-popover bg-surface border border-rule">
                        {diffActions}
                      </div>
                    );
                  })()}

                  {(copyPayload || usageInline || timeLabel) && (
                    <div className="flex items-center gap-2 pt-0.5 opacity-60 group-hover:opacity-100 transition-opacity select-none">
                      {copyPayload && <CopyIconButton text={copyPayload} strings={strings} />}
                      {(usageInline || timeLabel) && (
                        <div className="flex items-center gap-2 text-meta font-mono text-ink-muted tabular-nums min-w-0">
                          {usageInline && <span className="truncate">{usageInline}</span>}
                          {timeLabel && <span className="shrink-0">{timeLabel}</span>}
                        </div>
                      )}
                    </div>
                  )}

                  {msg.pausedAtLimit && !busy && isLast && (
                    <div className="px-2.5 py-2 rounded-popover bg-surface border border-rule flex items-center justify-between gap-2 text-row text-ink-dim select-none">
                      <span>{strings.pausedAtLimit}</span>
                      {onContinue && (
                        <Button variant="primary" size="text" onClick={onContinue}>
                          {strings.continueAction}
                        </Button>
                      )}
                    </div>
                  )}
                  {msg.error && (
                    <div
                      role="alert"
                      className="px-3 py-2 rounded-popover bg-coral/10 border border-coral/25 text-row text-measure-coral break-words flex items-center justify-between gap-2.5"
                    >
                      <span className="flex items-start gap-1.5 min-w-0 break-words">
                        <AlertGlyph size={12} className="shrink-0 mt-0.5" />
                        <span className="min-w-0 break-words">{msg.error}</span>
                      </span>
                      <span className="flex items-center gap-1 shrink-0">
                        {msg.error.includes("fish-mcp-bridge") && (
                          <Button
                            variant="boxed"
                            size="text"
                            onClick={() => {
                              const cmd = msg.error?.includes("@latest")
                                ? "npx -y fish-mcp-bridge@latest serve"
                                : "npx -y fish-mcp-bridge serve";
                              void navigator.clipboard?.writeText(cmd).catch(() => {});
                              context.notify(strings.copiedAction);
                            }}
                          >
                            {strings.acpCopyBridgeCmd}
                          </Button>
                        )}
                        {onRetry && isLast && !busy && (
                          <Button variant="boxed" size="text" onClick={onRetry}>
                            {strings.retryAction}
                          </Button>
                        )}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {active && busy && (
          <div className="flex flex-col gap-2.5">
            <ActivityTimeline
              items={activeSplit ? activeSplit.activity : []}
              usage={active.usage}
              startedAt={active.startedAt}
              failed={false}
              active
              onSelectLayer={handleSelectLayer}
              resolveLayerLabel={resolveLayerLabel}
              strings={strings}
              liveTail={
                <WorkingStatusRow
                  traces={active.traces}
                  usage={active.usage}
                  live={active.live}
                  hasContent={Boolean(active.content.trim())}
                  onSelectLayer={handleSelectLayer}
                  strings={strings}
                />
              }
            />
            {activeSubAgents && activeSubAgents.length > 0 && (
              <SubAgentGroupCard
                context={context}
                strings={strings}
                subAgents={activeSubAgents}
                expandedSubId={expandedSubId}
                onToggleExpand={(subId) => onToggleExpandSub?.(subId)}
                receiptControls={receiptControls}
              />
            )}
            {(activeSplit ? activeSplit.finalText : active.content) && (
              <AssistantContent
                content={activeSplit ? activeSplit.finalText : active.content}
                onSelectLayer={handleSelectLayer}
                resolveLayerLabel={resolveLayerLabel}
              />
            )}
          </div>
        )}
        {busy && !active && messages[messages.length - 1]?.role === "user" && (
          <ActivityTimeline
            items={[]}
            failed={false}
            active
            onSelectLayer={handleSelectLayer}
            strings={strings}
            liveTail={
              <WorkingStatusRow
                traces={undefined}
                hasContent={false}
                onSelectLayer={handleSelectLayer}
                strings={strings}
              />
            }
          />
        )}
      </div>
      {!atBottom && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-10 select-none">
          <Button variant="boxed" size="text" onClick={jumpToLatest}>
            {strings.jumpToLatest}
          </Button>
        </div>
      )}
    </div>
  );
}
