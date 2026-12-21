import type { ChatMessage } from "../storage";
import type { AdapterMessage, ToolCall } from "../transport/adapters";
import { toHistoryMessages } from "./context-window";

export type TranscriptSource = "user" | "assistant" | "tool" | "control" | "runtime-context" | "compaction";

export type TranscriptMessage = AdapterMessage & { source?: TranscriptSource };

export interface TranscriptAnchor {
  provider: string;
  model: string;
  inputTokens: number;
  estimatedTokens: number;
}

export interface TranscriptState {
  version: 1;
  sessionId: string;
  messages: TranscriptMessage[];
  contextKey?: string;
  snapshotCount?: number;
  compactions?: number;
  prunes?: number;
  imageOffloads?: number;
  turnCount?: number;
  anchor?: TranscriptAnchor;
  migrated?: boolean;
}

export function createSessionId(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createEmptyTranscript(sessionId = createSessionId()): TranscriptState {
  return { version: 1, sessionId, messages: [] };
}

export function toStoredTranscriptMessage(m: AdapterMessage, source?: TranscriptSource): TranscriptMessage {
  if (m.role === "user") {
    return {
      role: "user",
      content: m.content,
      ...(m.images && m.images.length > 0 ? { images: [...m.images] } : {}),
      ...(source ? { source } : {})
    };
  }
  if (m.role === "assistant") {
    const copy: TranscriptMessage = {
      role: "assistant",
      content: m.content,
      ...(m.toolCalls && m.toolCalls.length > 0 ? { toolCalls: m.toolCalls.map((tc) => ({ ...tc })) } : {}),
      ...(m.meta ? { meta: m.meta } : {}),
      ...(source ? { source } : {})
    };
    return copy;
  }
  return {
    role: "tool",
    toolCallId: m.toolCallId,
    name: m.name,
    content: m.content,
    ...(source ? { source } : {})
  };
}

export function deriveTranscriptMessages(state: TranscriptState): AdapterMessage[] {
  return state.messages.map((m) => {
    if (m.role === "user") {
      return {
        role: "user" as const,
        content: m.content,
        ...(m.images && m.images.length > 0 ? { images: [...m.images] } : {})
      };
    }
    if (m.role === "assistant") {
      return {
        role: "assistant" as const,
        content: m.content,
        ...(m.toolCalls && m.toolCalls.length > 0
          ? {
              toolCalls: m.toolCalls.map((tc): ToolCall => ({
                id: tc.id,
                name: tc.name,
                arguments: tc.arguments,
                ...(tc.thoughtSignature ? { thoughtSignature: tc.thoughtSignature } : {})
              }))
            }
          : {}),
        ...(m.meta ? { meta: m.meta } : {})
      };
    }
    return { role: "tool" as const, toolCallId: m.toolCallId, name: m.name, content: m.content };
  });
}

export function transcriptFromHistory(history: ChatMessage[]): TranscriptState {
  const converted = toHistoryMessages(history);
  return {
    version: 1,
    sessionId: createSessionId(),
    messages: converted.map((m) => toStoredTranscriptMessage(m, m.role === "assistant" ? "assistant" : "user")),
    migrated: true
  };
}

export function appendTranscriptMessages(
  state: TranscriptState,
  additions: Array<{ message: AdapterMessage; source?: TranscriptSource }>,
  patch: Partial<Omit<TranscriptState, "version" | "messages">> = {}
): TranscriptState {
  return {
    ...state,
    ...patch,
    version: 1,
    messages: [...state.messages, ...additions.map((a) => toStoredTranscriptMessage(a.message, a.source))]
  };
}

export function buildRuntimeSnapshotText(contextJson: string, priorSnapshots: number): string {
  const intro =
    priorSnapshots === 0
      ? "The following information describes your current session:"
      : "The following information describes your current session. It replaces earlier versions of this context, including any retained in conversation summaries.";
  return `<system-reminder>\n${intro}\n\n${contextJson}\n</system-reminder>`;
}

export function isTranscriptState(value: unknown): value is TranscriptState {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return rec.version === 1 && typeof rec.sessionId === "string" && Array.isArray(rec.messages);
}
