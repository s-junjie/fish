import type { ComponentChildren } from "preact";
import { useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import {
  AlertGlyph,
  CheckGlyph,
  ChevronDownGlyph,
  CodeGlyph,
  CopyGlyph,
  EyeGlyph,
  SpinnerGlyph,
  ThinkGlyph
} from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import type { ToolTraceStep, TurnReceipt, TurnTimelineItem, TurnUsage } from "../storage";
import { MarkdownContent } from "./MarkdownContent";

export function formatTokenCount(n: number): string {
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString("en-US");
}

export function cacheHitPercent(usage: TurnUsage | undefined): number {
  if (!usage || usage.inputTokens <= 0) return 0;
  return Math.min(100, Math.round(((usage.cachedTokens ?? 0) / usage.inputTokens) * 100));
}

export function formatUsageInline(usage: TurnUsage | undefined, strings: AgentStrings): string {
  if (!usage || usage.calls <= 0) return "";
  const tokens = usage.totalTokens > 0 ? formatTokenCount(usage.totalTokens) : null;
  return strings.usageInline(usage.calls, tokens, cacheHitPercent(usage));
}

export function AssistantContent({
  content,
  onSelectLayer,
  resolveLayerLabel
}: {
  content: string;
  onSelectLayer: (id: string) => void;
  resolveLayerLabel?: (id: string) => string;
}) {
  return (
    <MarkdownContent
      content={content}
      onSelectLayer={onSelectLayer}
      resolveLayerLabel={resolveLayerLabel}
    />
  );
}

export function TurnReceiptCard({
  receipt,
  strings,
  actions
}: {
  receipt: TurnReceipt;
  strings: AgentStrings;
  actions?: ComponentChildren;
}) {
  const check = receipt.check;
  const hasErrors = Boolean(check && check.errorCount > 0);
  const hasWarnings = Boolean(check && check.warningCount > 0);
  return (
    <div
      role="status"
      className="flex flex-col rounded-popover bg-surface border border-rule text-row text-ink-dim select-none overflow-hidden"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {hasErrors ? (
            <AlertGlyph size={11} className="text-measure-coral shrink-0" />
          ) : hasWarnings ? (
            <AlertGlyph size={11} className="text-ink-dim shrink-0" />
          ) : (
            <CheckGlyph size={11} className="text-brand-icon shrink-0" />
          )}
          <span className="truncate">{strings.receiptSummary(receipt.added, receipt.modified, receipt.removed)}</span>
        </span>
        {receipt.tokens > 0 && (
          <>
            <span className="text-ink-muted">·</span>
            <span>{strings.receiptTokens(receipt.tokens)}</span>
          </>
        )}
        {check && (
          <>
            <span className="text-ink-muted">·</span>
            <span className={hasErrors ? "text-measure-coral" : hasWarnings ? "text-ink" : ""}>
              {strings.receiptChecked(check.errorCount, check.warningCount)}
            </span>
          </>
        )}
      </div>
      {actions && (
        <div className="px-2.5 py-1 border-t border-rule">
          {actions}
        </div>
      )}
    </div>
  );
}

function toolIconFor(step: ToolTraceStep) {
  if (step.status === "running") return <SpinnerGlyph size={11} className="text-brand-strong animate-spin" />;
  if (step.status === "error") return <AlertGlyph size={11} className="text-measure-coral" />;
  if (step.tool === "capture_preview") return <EyeGlyph size={11} />;
  if (step.tool === "check_design") return <CheckGlyph size={11} />;
  return <CodeGlyph size={11} />;
}

function TraceStepRow({ step, strings }: { step: ToolTraceStep; strings: AgentStrings }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const hasDetail = Boolean(step.input || step.output);

  const handleCopyDetail = () => {
    const payload = [step.input, step.output].filter(Boolean).join("\n\n");
    void navigator.clipboard?.writeText(payload).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="flex flex-col min-w-0">
      <button
        type="button"
        onClick={() => {
          if (hasDetail) setOpen((v) => !v);
        }}
        className={`group w-full min-w-0 min-h-[24px] py-0.5 flex items-center gap-1.5 text-left select-none overflow-hidden ${
          hasDetail ? "cursor-pointer" : "cursor-default"
        }`}
      >
        <span className="w-4 flex items-center justify-center shrink-0 text-ink-muted">{toolIconFor(step)}</span>
        <span
          title={step.tool}
          className={`text-row truncate min-w-0 transition-colors ${
            step.detail ? "shrink max-w-[60%]" : "flex-1"
          } ${
            step.status === "error"
              ? "text-measure-coral"
              : "text-ink-dim group-hover:text-ink"
          }`}
        >
          {step.tool}
        </span>
        {step.detail && (
          <>
            <span className="text-meta text-ink-muted shrink-0">·</span>
            <span
              title={step.detail}
              className={`text-code font-mono truncate min-w-0 flex-1 ${
                step.status === "error" ? "text-measure-coral" : "text-ink-muted"
              }`}
            >
              {step.detail}
            </span>
          </>
        )}
        {step.durationMs !== undefined && (
          <span className="text-meta font-mono text-ink-muted shrink-0 tabular-nums">{step.durationMs}ms</span>
        )}
        {hasDetail && (
          <ChevronDownGlyph
            size={11}
            className={`text-ink-muted shrink-0 transition-transform ${
              open ? "rotate-180 opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
          />
        )}
      </button>
      {open && hasDetail && (
        <div className="ml-5 my-1 rounded-popover bg-inset border border-rule overflow-hidden select-text min-w-0">
          <div className="px-2 py-1 border-b border-rule flex items-center justify-between gap-2 text-meta font-mono text-ink-muted select-none min-w-0">
            <span className="truncate min-w-0" title={step.tool}>{step.tool}</span>
            <button
              type="button"
              onClick={handleCopyDetail}
              title={copied ? strings.copiedAction : strings.copyAction}
              aria-label={copied ? strings.copiedAction : strings.copyAction}
              className="inline-flex items-center gap-1 hover:text-ink transition-colors shrink-0"
            >
              {copied ? <CheckGlyph size={10} className="text-brand-strong" /> : <CopyGlyph size={10} />}
            </button>
          </div>
          <div className="p-2 flex flex-col gap-1.5 max-h-44 overflow-y-auto">
            {step.input && (
              <div className="flex flex-col gap-0.5">
                <span className="text-meta font-mono text-ink-muted select-none">{strings.traceInput}</span>
                <pre className="text-code font-mono text-ink-dim whitespace-pre-wrap break-all">{step.input}</pre>
              </div>
            )}
            {step.output && (
              <div className="flex flex-col gap-0.5">
                <span className="text-meta font-mono text-ink-muted select-none">{strings.traceOutput}</span>
                <pre className="text-code font-mono text-ink-dim whitespace-pre-wrap break-all">{step.output}</pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ThinkingTimelineRow({
  round,
  text,
  onSelectLayer,
  resolveLayerLabel,
  strings
}: {
  round: number;
  text: string;
  onSelectLayer: (id: string) => void;
  resolveLayerLabel?: (id: string) => string;
  strings: AgentStrings;
}) {
  const [open, setOpen] = useState(false);
  const preview = text.replace(/[*`#_]/g, "").replace(/\s+/g, " ").trim();
  return (
    <div data-agent-thinking-history="true" className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group w-full min-h-[24px] py-0.5 flex items-center gap-1.5 text-left cursor-pointer select-none"
      >
        <span className="w-4 flex items-center justify-center shrink-0 text-ink-muted">
          <ThinkGlyph size={11} />
        </span>
        <span className="text-row text-ink-dim group-hover:text-ink shrink-0 transition-colors">
          {strings.thinkingRoundLabel(round)}
        </span>
        {!open && preview ? (
          <>
            <span className="text-meta text-ink-muted shrink-0">·</span>
            <span className="text-code font-mono text-ink-muted truncate min-w-0 flex-1">{preview}</span>
          </>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronDownGlyph
          size={11}
          className={`text-ink-muted shrink-0 transition-transform ${
            open ? "rotate-180 opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        />
      </button>
      {open && (
        <div className="ml-2 pl-3 py-1 my-0.5 border-l border-rule-strong max-h-80 overflow-y-auto select-text">
          <MarkdownContent
            content={text}
            onSelectLayer={onSelectLayer}
            resolveLayerLabel={resolveLayerLabel}
            compact
          />
        </div>
      )}
    </div>
  );
}

export function formatDurationShort(ms: number | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem > 0 ? `${min}m${rem}s` : `${min}m`;
}

export function ActivityTimeline({
  items,
  durationMs,
  startedAt,
  failed,
  active,
  liveTail,
  onSelectLayer,
  resolveLayerLabel,
  strings
}: {
  items: TurnTimelineItem[];
  usage?: TurnUsage;
  durationMs?: number;
  startedAt?: number;
  failed: boolean;
  active?: boolean;
  liveTail?: ComponentChildren;
  onSelectLayer: (id: string) => void;
  resolveLayerLabel?: (id: string) => string;
  strings: AgentStrings;
}) {
  const toolSteps = items
    .filter((i): i is Extract<TurnTimelineItem, { kind: "tool" }> => i.kind === "tool")
    .map((i) => i.step);
  const hasTraceError =
    failed ||
    (toolSteps.some((t) => t.status === "error") && toolSteps[toolSteps.length - 1]?.status === "error");
  const running = Boolean(active) && !failed;
  const [open, setOpen] = useState(hasTraceError);
  const [liveElapsedMs, setLiveElapsedMs] = useState(() =>
    running && startedAt ? Math.max(0, Date.now() - startedAt) : 0
  );

  const timerHost = useRefEffect<HTMLButtonElement>(() => {
    if (!running || !startedAt) return;
    setLiveElapsedMs(Math.max(0, Date.now() - startedAt));
    const id = setInterval(() => {
      setLiveElapsedMs(Math.max(0, Date.now() - startedAt));
    }, 1000);
    return () => clearInterval(id);
  }, [running, startedAt]);

  const durLabel = formatDurationShort(running ? (startedAt ? Math.max(1000, liveElapsedMs) : undefined) : durationMs);

  const headerText = running
    ? strings.workingSummary(durLabel, toolSteps.length)
    : hasTraceError
      ? strings.failedSummary(toolSteps.length)
      : strings.workedSummary(durLabel, toolSteps.length);

  return (
    <div data-agent-timeline="true" className="flex flex-col">
      <button
        ref={timerHost}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group w-full min-h-[24px] py-0.5 flex items-center gap-1.5 text-left text-row text-ink-muted hover:text-ink-dim transition-colors select-none"
      >
        {!running && hasTraceError ? (
          <AlertGlyph size={11} className="text-measure-coral shrink-0" />
        ) : null}
        <span
          className={`truncate tabular-nums ${
            running ? "fish-shimmer" : hasTraceError ? "text-measure-coral" : ""
          }`}
        >
          {headerText}
        </span>
        <ChevronDownGlyph
          size={12}
          className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="pt-1 flex flex-col gap-0.5">
          {items.map((item) => {
            if (item.kind === "thinking") {
              return (
                <ThinkingTimelineRow
                  key={item.id}
                  round={item.round}
                  text={item.text}
                  onSelectLayer={onSelectLayer}
                  resolveLayerLabel={resolveLayerLabel}
                  strings={strings}
                />
              );
            }
            if (item.kind === "tool") {
              const step =
                !running && item.step.status === "running"
                  ? { ...item.step, status: failed ? ("error" as const) : ("done" as const) }
                  : item.step;
              return <TraceStepRow key={item.id} step={step} strings={strings} />;
            }
            return (
              <div key={item.id} className="ml-2 pl-3 py-1 my-0.5 border-l border-rule select-text">
                <MarkdownContent
                  content={item.text}
                  onSelectLayer={onSelectLayer}
                  resolveLayerLabel={resolveLayerLabel}
                  compact
                />
              </div>
            );
          })}
          {liveTail}
        </div>
      )}
    </div>
  );
}

export function ThinkingAccordion({
  thinking,
  onSelectLayer,
  resolveLayerLabel,
  strings
}: {
  thinking: string;
  onSelectLayer: (id: string) => void;
  resolveLayerLabel?: (id: string) => string;
  strings: AgentStrings;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div data-agent-thinking-history="true" className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group w-full min-h-[24px] py-0.5 flex items-center justify-between gap-2 text-row text-ink-muted hover:text-ink-dim select-none"
      >
        <span className="flex items-center gap-1.5 truncate">
          <ThinkGlyph size={11} className="shrink-0" />
          <span className="truncate">{strings.thinkingHistoryLabel}</span>
        </span>
        <ChevronDownGlyph size={11} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="ml-2 pl-3 py-1 my-0.5 border-l border-rule-strong max-h-80 overflow-y-auto select-text">
          <MarkdownContent
            content={thinking}
            onSelectLayer={onSelectLayer}
            resolveLayerLabel={resolveLayerLabel}
            compact
          />
        </div>
      )}
    </div>
  );
}

export function TraceAccordion({
  traces,
  failed,
  strings
}: {
  traces: ToolTraceStep[];
  usage?: TurnUsage;
  failed: boolean;
  runLogId?: string;
  onExportRunLog?: (runLogId: string) => void;
  strings: AgentStrings;
}) {
  const hasTraceError =
    failed || (traces.some((t) => t.status === "error") && traces[traces.length - 1]?.status === "error");
  const [open, setOpen] = useState(hasTraceError);
  const running = !failed && traces.some((t) => t.status === "running");

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[24px] py-0.5 flex items-center gap-1.5 text-left text-row text-ink-muted hover:text-ink-dim select-none"
      >
        <span
          className={`truncate ${
            running ? "fish-shimmer" : hasTraceError ? "text-measure-coral" : ""
          }`}
        >
          {running
            ? strings.stepRunning
            : hasTraceError
              ? strings.stepsFailed(traces.length)
              : strings.stepsLabel(traces.length)}
        </span>
        <ChevronDownGlyph size={12} className={`shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="pt-1 flex flex-col gap-0.5">
          {traces.map((step) => (
            <TraceStepRow
              key={step.id}
              step={!running && step.status === "running" ? { ...step, status: "error" } : step}
              strings={strings}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function splitTimelineForDisplay(
  items: TurnTimelineItem[],
  hideTrailingThinking: boolean,
  hasActiveLiveStep = false
): { activity: TurnTimelineItem[]; finalText: string } {
  const trimmed =
    hideTrailingThinking && items.length > 0 && items[items.length - 1]?.kind === "thinking"
      ? items.slice(0, -1)
      : items;
  if (trimmed.length === 0) return { activity: [], finalText: "" };
  if (hasActiveLiveStep) {
    return { activity: trimmed, finalText: "" };
  }
  const last = trimmed[trimmed.length - 1];
  if (last.kind === "text") {
    return { activity: trimmed.slice(0, -1), finalText: last.text };
  }
  if (
    last.kind === "tool" &&
    last.step.tool === "check_design" &&
    last.step.status === "done" &&
    trimmed.length >= 2 &&
    trimmed[trimmed.length - 2].kind === "text" &&
    trimmed[trimmed.length - 2].round === last.round
  ) {
    const lifted = trimmed[trimmed.length - 2] as Extract<TurnTimelineItem, { kind: "text" }>;
    return {
      activity: [...trimmed.slice(0, -2), last],
      finalText: lifted.text
    };
  }
  return { activity: trimmed, finalText: "" };
}
