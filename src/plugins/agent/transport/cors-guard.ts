import type { AgentStrings } from "../i18n";
import { isQuotaErrorMessage, TransportError } from "./sse-client";

export function isFileProtocol(): boolean {
  return typeof window !== "undefined" && window.location?.protocol === "file:";
}

export function formatNetworkError(err: unknown, strings: AgentStrings): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (isQuotaErrorMessage(msg)) {
    return `${strings.insufficientBalanceHint} (${msg})`;
  }
  if ((err instanceof TransportError && err.status === 429) || /\b429\b|too many requests/i.test(msg)) {
    return `${strings.rateLimitHint} (${msg})`;
  }
  const looksLikeCorsOrNetwork =
    /failed to fetch|networkerror|load failed|cors|network request failed/i.test(msg);
  if (!looksLikeCorsOrNetwork) return msg;
  return isFileProtocol() ? `${strings.corsFileHint} (${msg})` : `${strings.corsGenericHint} (${msg})`;
}
