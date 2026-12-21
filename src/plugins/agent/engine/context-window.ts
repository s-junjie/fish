import type { DocumentDiffResult } from "../../_shared/agent-core/diff";
import type { ChatMessage } from "../storage";
import type { AdapterMessage } from "../transport/adapters";

export interface CheckCounts {
  errorCount: number;
  warningCount: number;
}

const MAX_TOOL_RESULT_CHARS = 16000;
const MAX_SCHEMA_RESULT_CHARS = 24000;
export const TRACE_IO_LIMIT = 900;
export const CAPTURED_PREVIEW_LABEL = "Here is the captured canvas preview.";
export const ANNOTATED_PREVIEW_LABEL =
  "Here is the captured canvas preview. Dashed boxes and dark #id pills are host annotations, not part of the design.";

export function isCapturedPreviewLabel(content: string): boolean {
  return content === CAPTURED_PREVIEW_LABEL || content === ANNOTATED_PREVIEW_LABEL;
}

export function truncateText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}… (${value.length} chars)` : value;
}

export function toHistoryMessages(history: ChatMessage[]): AdapterMessage[] {
  return history
    .filter((m) => {
      if (m.role === "user") return m.content.trim().length > 0;
      if (m.error) return Boolean(m.turnSummary);
      return m.content.trim().length > 0;
    })
    .map((m) => ({
      role: m.role,
      content: m.turnSummary ? `${m.content}\n\n<turn_record>${m.turnSummary}</turn_record>` : m.content
    }));
}

export function capToolOutput(output: string, toolName?: string): string {
  const limit = toolName === "schema_lookup" ? MAX_SCHEMA_RESULT_CHARS : MAX_TOOL_RESULT_CHARS;
  if (output.length <= limit) return output;
  return `${output.slice(0, limit)}…[truncated ${output.length - limit} chars]`;
}

export function readCheckCounts(raw: string): CheckCounts | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const holder =
      parsed.check && typeof parsed.check === "object"
        ? (parsed.check as Record<string, unknown>)
        : parsed;
    if (typeof holder.errorCount === "number") {
      return {
        errorCount: holder.errorCount,
        warningCount: typeof holder.warningCount === "number" ? holder.warningCount : 0
      };
    }
  } catch {
  }
  return undefined;
}

export function buildTurnSummary(
  diff?: DocumentDiffResult,
  check?: CheckCounts,
  error?: string
): string {
  const parts: string[] = [];
  if (diff) {
    const added = diff.elements.added;
    const removed = diff.elements.removed;
    const modified = diff.elements.modified;
    if (added.length > 0) {
      const list = added.slice(0, 10).map((e) => `${e.id}(${e.type}${e.name ? `:${e.name}` : ""})`).join(", ");
      parts.push(`added: ${list}${added.length > 10 ? ` +${added.length - 10}` : ""}`);
    }
    if (modified.length > 0) {
      const list = modified.slice(0, 12).map((e) => e.id).join(", ");
      parts.push(`modified: ${list}${modified.length > 12 ? ` +${modified.length - 12}` : ""}`);
    }
    if (removed.length > 0) {
      const list = removed.slice(0, 10).map((e) => e.id).join(", ");
      parts.push(`removed: ${list}${removed.length > 10 ? ` +${removed.length - 10}` : ""}`);
    }
    const tokenIds = [...diff.tokens.added, ...diff.tokens.modified];
    if (tokenIds.length > 0) parts.push(`tokens: ${tokenIds.slice(0, 10).join(", ")}`);
    if (diff.pages.added.length > 0 || diff.pages.modified.length > 0) {
      parts.push(`pages: ${[...diff.pages.added, ...diff.pages.modified].slice(0, 6).join(", ")}`);
    }
    if (diff.assets.added.length > 0) parts.push(`assetsAdded: ${diff.assets.added.length}`);
  }
  if (check) parts.push(`check: ${check.errorCount} err, ${check.warningCount} warn`);
  if (error) parts.push(`error: ${error.slice(0, 140)}`);
  return parts.join(" | ").slice(0, 900);
}
