import type { TurnUsage } from "../storage";

export interface AgentToolCallLog {
  tool: string;
  arguments: unknown;
  ok: boolean;
  durationMs: number;
  output: unknown;
}

export interface AgentRoundLog {
  round: number;
  thinking?: string;
  text?: string;
  finishReason?: string;
  reasoningStripped?: boolean;
  durationMs?: number;
  firstTokenMs?: number;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number; cachedTokens?: number; cacheWriteTokens?: number };
  toolCalls: AgentToolCallLog[];
  postChecks?: AgentToolCallLog[];
}

export interface AgentRunLog {
  id: string;
  fileId: string;
  startedAt: number;
  finishedAt: number;
  durationMs: number;
  provider: string;
  model: string;
  prompt: string;
  selectedIds: string[];
  imageCount: number;
  usage: TurnUsage;
  mutated: boolean;
  diffSummary?: { added: number; removed: number; modified: number };
  aborted?: boolean;
  pausedAtLimit?: boolean;
  error?: string;
  transcriptEvents?: { compactions: number; prunes: number; imageOffloads: number };
  rounds: AgentRoundLog[];
}

const MAX_LOG_STRING = 8000;

export function sanitizeForLog(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.startsWith("data:")) return `[data-uri ${value.length} chars]`;
    if (value.length > MAX_LOG_STRING) return `${value.slice(0, MAX_LOG_STRING)}… (${value.length} chars)`;
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeForLog(v);
    }
    return out;
  }
  return value;
}

export function parseToolOutputForLog(raw: string): unknown {
  try {
    return sanitizeForLog(JSON.parse(raw));
  } catch {
    return sanitizeForLog(raw);
  }
}

export function downloadJsonFile(filename: string, payload: unknown): boolean {
  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return false;
  }
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export function postDevRunLog(log: AgentRunLog): void {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  const loc = window.location;
  if (!loc || (loc.protocol !== "http:" && loc.protocol !== "https:")) return;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname)) return;
  void fetch("/__fish_dev_log", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(log)
  }).catch(() => {});
}
