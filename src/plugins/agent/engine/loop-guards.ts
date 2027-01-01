import type { DesignDocument } from "../../../core/dsl/types";
import type { AgentScope, PluginHostContext, PluginTransactionHandle } from "../../../core/plugins/plugin-contract";
import type { AgentStrings } from "../i18n";
import type { ToolTraceStep } from "../storage";
import { isLengthTruncated, type AssistantReplayMeta, type StreamCompletionResult, type ToolCall } from "../transport/adapters";
import { formatNetworkError } from "../transport/cors-guard";
import { rebaseScopedDoc } from "./rebase-commit";
import { validatePreviewDoc } from "./sandbox-commit";
import { toolError } from "./tools";
import type { TranscriptMessage } from "./transcript";

export const MAX_TOOL_ROUNDS = 100;
export const MAX_REPEAT_ERRORS = 3;
export const MAX_CONSECUTIVE_ERRORS = 6;
export const THINKING_EMIT_MS = 80;

export interface ToolExecOutcome {
  ok: boolean;
  output: string;
}

export function appendThinking(existing: string, round: number, chunk: string): string {
  const clean = chunk.trim();
  if (!clean) return existing;
  return existing ? `${existing}\n\n--- Round ${round} ---\n${clean}` : clean;
}

export function stableArgs(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableArgs).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableArgs(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

export function createTurnTransaction(
  host: PluginHostContext,
  runId: string,
  beforeDoc: DesignDocument,
  scope?: AgentScope
): PluginTransactionHandle {
  if (host.setRunPreview && host.commitScopedOps) {
    return {
      preview: (nextDoc) => host.setRunPreview?.(runId, nextDoc),
      commit: (nextDoc) => {
        host.setRunPreview?.(runId, null);
        host.commitScopedOps?.((latest) => rebaseScopedDoc(latest, beforeDoc, nextDoc, scope));
      },
      cancel: () => {
        host.setRunPreview?.(runId, null);
      }
    };
  }
  if (host.beginTransaction) return host.beginTransaction();
  return {
    preview: () => {},
    commit: (d: DesignDocument) => host.commitSnapshot(d),
    cancel: () => {}
  };
}

export class LoopGuardState {
  private readonly seenToolCalls = new Map<string, DesignDocument>();
  consecutiveErrors = 0;
  lastErrorSig = "";
  repeatErrorCount = 0;
  emptyResponseRetries = 0;
  truncationRetries = 0;
  noProgressRounds = 0;
  error?: string;

  clearCaptureSeen(): void {
    for (const key of [...this.seenToolCalls.keys()]) {
      if (key.startsWith("capture_preview:")) this.seenToolCalls.delete(key);
    }
  }

  resetErrors(): void {
    this.consecutiveErrors = 0;
    this.repeatErrorCount = 0;
    this.lastErrorSig = "";
  }

  recordError(sig: string, strings: AgentStrings): boolean {
    this.consecutiveErrors += 1;
    if (sig === this.lastErrorSig) this.repeatErrorCount += 1;
    else {
      this.lastErrorSig = sig;
      this.repeatErrorCount = 1;
    }
    if (this.repeatErrorCount >= MAX_REPEAT_ERRORS || this.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      this.error = strings.repeatedErrorStopped;
      return true;
    }
    return false;
  }

  noteNoProgress(messages: TranscriptMessage[], strings: AgentStrings): boolean {
    this.noProgressRounds += 1;
    if (this.noProgressRounds >= 4) {
      this.error = strings.noProgressStopped;
      return true;
    }
    if (this.noProgressRounds >= 2) {
      messages.push({
        role: "user",
        content:
          "No new canvas change or information was gained. Stop repeating calls — either call edit_canvas with the next edit, answer the user directly in plain text, or try a different tool call.",
        source: "control"
      });
    }
    return false;
  }

  handleLengthTruncation(opts: {
    turn: StreamCompletionResult;
    roundMeta?: AssistantReplayMeta;
    messages: TranscriptMessage[];
    strings: AgentStrings;
    restorePreview: () => void;
  }): "continue" | "break" | "ok" {
    if (!isLengthTruncated(opts.turn.finishReason)) {
      this.truncationRetries = 0;
      return "ok";
    }
    opts.restorePreview();
    if (this.truncationRetries < 2) {
      this.truncationRetries += 1;
      opts.messages.push({
        role: "assistant",
        content: opts.turn.text.trim() || "(response truncated at output limit)",
        ...(opts.roundMeta ? { meta: opts.roundMeta } : {}),
        source: "assistant"
      });
      const dropped = opts.turn.truncatedToolCalls;
      opts.messages.push({
        role: "user",
        content:
          dropped && dropped.length > 0
            ? `Your previous response hit the output token limit (${opts.turn.finishReason}), so the incomplete tool call(s) (${dropped.join(", ")}) were discarded without executing. Retry with a smaller, self-contained batch (one screen or section at a time).`
            : `Your previous response was cut off by the output token limit (${opts.turn.finishReason}). Continue concisely from where you stopped without repeating completed work.`,
        source: "control"
      });
      return "continue";
    }
    if (!opts.turn.text.trim()) {
      this.error = opts.strings.emptyModelResponse(opts.turn.finishReason);
      return "break";
    }
    return "ok";
  }

  handleEmptyResponse(opts: {
    turn: StreamCompletionResult;
    messages: TranscriptMessage[];
    strings: AgentStrings;
  }): "continue" | "break" | "ok" {
    if (opts.turn.text.trim()) {
      this.emptyResponseRetries = 0;
      return "ok";
    }
    if (this.emptyResponseRetries < 2) {
      this.emptyResponseRetries += 1;
      const reasonHint = opts.turn.finishReason ? ` (${opts.turn.finishReason})` : "";
      opts.messages.push({
        role: "user",
        content: `Your previous response stopped with no text or tool call${reasonHint}. Call edit_canvas with a compact batch (one screen or section at a time) or reply with text.`,
        source: "control"
      });
      return "continue";
    }
    this.error = opts.strings.emptyModelResponse(opts.turn.finishReason);
    return "break";
  }

  guardToolCall(opts: {
    toolName: string;
    toolArgs: Record<string, unknown>;
    currentDoc: DesignDocument;
    depth: number;
    disableCapturePreview?: boolean;
  }): string | null {
    if (opts.depth > 0 && opts.toolName === "spawn_subagents") {
      return toolError(
        "Recursive sub-agent spawning is forbidden (depth = 1)",
        "Execute your scoped edit directly with edit_canvas."
      );
    }
    if (opts.disableCapturePreview && opts.toolName === "capture_preview") {
      return toolError(
        "capture_preview is disabled for parallel sub-agents",
        "Rely on edit_canvas validation and check_design; the Lead Agent handles composite visual inspection."
      );
    }
    if (opts.toolName === "edit_canvas" || opts.toolName === "import_svg" || opts.toolName === "write_code_component") return null;
    const key = `${opts.toolName}:${stableArgs(opts.toolArgs)}`;
    if (this.seenToolCalls.get(key) !== opts.currentDoc) return null;
    if (opts.toolName === "capture_preview") {
      return toolError(
        "Duplicate capture_preview call skipped: this exact preview is already in context and the canvas is unchanged",
        "Change elementId, scale, pageId, or annotations to inspect something different, or call edit_canvas with the next edit."
      );
    }
    return toolError(
      `Duplicate ${opts.toolName} call skipped: the canvas is unchanged since the previous identical call`,
      "Do not repeat identical tool calls on an unchanged canvas; call edit_canvas with the next edit or answer the user."
    );
  }

  recordToolCall(toolName: string, toolArgs: Record<string, unknown>, currentDoc: DesignDocument): boolean {
    if (toolName === "edit_canvas" || toolName === "import_svg" || toolName === "write_code_component") return false;
    const key = `${toolName}:${stableArgs(toolArgs)}`;
    const isNew = this.seenToolCalls.get(key) !== currentDoc;
    this.seenToolCalls.set(key, currentDoc);
    return isNew;
  }

  evaluateToolOutcome(
    tc: ToolCall,
    res: ToolExecOutcome,
    step: ToolTraceStep,
    strings: AgentStrings
  ): { madeProgress: boolean; stopped: boolean } {
    let madeProgress = false;
    let editCanvasErrorSig: string | undefined;
    if (tc.name === "edit_canvas") {
      try {
        const parsed = JSON.parse(res.output) as {
          appliedCount?: unknown;
          error?: unknown;
          failed?: Array<{ blockId?: unknown; error?: unknown; reason?: unknown }>;
        };
        if (typeof parsed.appliedCount === "number" && parsed.appliedCount > 0) {
          madeProgress = true;
          this.noProgressRounds = 0;
        } else if (!res.ok) {
          const first = Array.isArray(parsed.failed) ? parsed.failed[0] : undefined;
          editCanvasErrorSig = first
            ? `edit_canvas::${String(first.blockId ?? "?")}::${String(first.error ?? first.reason ?? parsed.error ?? step.detail)}`
            : `edit_canvas::${String(parsed.error ?? step.detail)}`;
        }
      } catch {
      }
    } else if ((tc.name === "import_svg" || tc.name === "write_code_component") && res.ok) {
      madeProgress = true;
      this.noProgressRounds = 0;
    }

    if (res.ok || madeProgress) {
      this.resetErrors();
      return { madeProgress, stopped: false };
    }
    const sig = editCanvasErrorSig ?? `${tc.name}::${step.detail}`;
    return { madeProgress, stopped: this.recordError(sig, strings) };
  }
}

export function resolveTurnErrorOutcome(opts: {
  err: unknown;
  signal: AbortSignal;
  tx: PluginTransactionHandle | null;
  mutated: boolean;
  beforeDoc: DesignDocument;
  currentDoc: DesignDocument;
  lastStreamDoc: DesignDocument | null;
  strings: AgentStrings;
}): {
  afterDoc: DesignDocument;
  isMutated: boolean;
  fallbackAssistantText: string;
  aborted?: boolean;
  error?: string;
} {
  const { err, signal, tx, mutated, beforeDoc, currentDoc, lastStreamDoc, strings } = opts;
  if ((err as Error)?.name === "AbortError" || signal.aborted) {
    if (tx && mutated && currentDoc !== beforeDoc) {
      return { afterDoc: currentDoc, isMutated: true, fallbackAssistantText: strings.abortedKept, aborted: true };
    }
    if (tx && lastStreamDoc && lastStreamDoc !== beforeDoc) {
      const validPreview = validatePreviewDoc(beforeDoc, lastStreamDoc);
      if (validPreview) {
        return { afterDoc: validPreview, isMutated: true, fallbackAssistantText: strings.abortedKept, aborted: true };
      }
    }
    return { afterDoc: beforeDoc, isMutated: false, fallbackAssistantText: strings.aborted, aborted: true };
  }
  const formatted = formatNetworkError(err, strings);
  if (tx && mutated && currentDoc !== beforeDoc) {
    return { afterDoc: currentDoc, isMutated: true, fallbackAssistantText: strings.abortedKept, error: formatted };
  }
  return { afterDoc: beforeDoc, isMutated: false, fallbackAssistantText: "", error: formatted };
}
