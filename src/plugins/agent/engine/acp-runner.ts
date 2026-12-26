import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage } from "../../_host";
import { diffDocuments } from "../../_shared/agent-core/diff";
import {
  applyScopedUndo,
  mergeScopedReceipts,
  type ScopedPatchReceipt
} from "./rebase-commit";
import type { AgentStrings } from "../i18n";
import type {
  ByokConfig,
  SubAgentRunSummary,
  ToolTraceStep,
  TurnReceipt,
  TurnTimelineItem,
  TurnUsage
} from "../storage";
import {
  ensureMcpBridgeConnected,
  requestBridgeAcp,
  sendBridgeAcp,
  subscribeBridgeAcp
} from "../transport/mcp-bridge-client";
import { extractMcpTargetId, subscribeMcpMutations } from "../transport/mcp-tool-runner";
import type { AgentRunResult, LiveStatus } from "./agent-loop";
import type { AgentRunLog } from "./run-log";
import { appendTranscriptMessages, createEmptyTranscript, type TranscriptState } from "./transcript";

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind?: string;
}

export interface AcpPermissionRequest {
  sessionId: string;
  requestId: string;
  title: string;
  detail?: string;
  options: AcpPermissionOption[];
}

interface ActiveAcpSession {
  sessionId: string;
  profileKey: string;
  supportsImage: boolean;
  model?: string;
}

export interface AcpBackgroundEvent {
  kind: "title" | "message_chunk" | "tool" | "closed";
  title?: string;
  text?: string;
  step?: ToolTraceStep;
  rawInput?: unknown;
  rawOutput?: unknown;
}

const activeSessions = new Map<string, ActiveAcpSession>();
const busyAcpSessionIds = new Set<string>();
const backgroundListeners = new Map<string, (event: AcpBackgroundEvent) => void>();
let backgroundSubInstalled = false;

const FISH_MCP_TITLE_RE = /^(?:mcp_+fish_+|fish[.:/])/i;

export function isFishMcpPermission(toolCall: Record<string, unknown>): boolean {
  const rawInput = toolCall.rawInput;
  if (rawInput && typeof rawInput === "object") {
    const rec = rawInput as Record<string, unknown>;
    for (const key of ["ServerName", "serverName", "server", "mcpServer"] as const) {
      const val = rec[key];
      if (typeof val === "string" && val.trim().toLowerCase() === "fish") return true;
    }
  }
  for (const key of ["title", "name"] as const) {
    const val = toolCall[key];
    if (typeof val === "string" && FISH_MCP_TITLE_RE.test(val.trim())) return true;
  }
  return false;
}

export function pickAutoAllowOptionId(options: readonly AcpPermissionOption[]): string | null {
  const always = options.find((o) => o.kind === "allow_always");
  if (always) return always.optionId;
  const once = options.find((o) => o.kind === "allow_once");
  if (once) return once.optionId;
  const byId = options.find((o) => /allow|approve/i.test(o.optionId));
  if (byId) return byId.optionId;
  const byName = options.find((o) => /allow|approve/i.test(o.name));
  return byName ? byName.optionId : null;
}

function ensureBackgroundSubscription(): void {
  if (backgroundSubInstalled) return;
  backgroundSubInstalled = true;
  subscribeBridgeAcp((msg) => {
    const sid = typeof msg.sessionId === "string" ? msg.sessionId : "";
    if (!sid || busyAcpSessionIds.has(sid)) return;
    let ownerKey: string | undefined;
    for (const [k, s] of activeSessions.entries()) {
      if (s.sessionId === sid) {
        ownerKey = k;
        break;
      }
    }
    if (!ownerKey) return;
    if (msg.type === "acp:permission") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const toolCall = (msg.toolCall ?? {}) as Record<string, unknown>;
      const options = Array.isArray(msg.options) ? (msg.options as AcpPermissionOption[]) : [];
      if (requestId && isFishMcpPermission(toolCall)) {
        const allowId = pickAutoAllowOptionId(options);
        if (allowId) respondAcpPermission(sid, requestId, allowId);
      }
      return;
    }
    const listener = backgroundListeners.get(ownerKey);
    if (msg.type === "acp:closed") {
      activeSessions.delete(ownerKey);
      listener?.({ kind: "closed" });
      return;
    }
    if (!listener || msg.type !== "acp:update") return;
    const update = (msg.update ?? {}) as Record<string, unknown>;
    const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";
    if (kind === "session_info_update" && typeof update.title === "string" && update.title.trim()) {
      listener({ kind: "title", title: update.title.trim() });
      return;
    }
    if (kind === "agent_message_chunk") {
      const chunk = extractTextFromContent(update.content);
      if (chunk) listener({ kind: "message_chunk", text: chunk });
      return;
    }
    if (kind === "tool_call" || kind === "tool_call_update") {
      const callId = typeof update.toolCallId === "string" ? update.toolCallId : `bg_${Date.now().toString(36)}`;
      const title = typeof update.title === "string" && update.title.trim() ? update.title.trim() : "tool";
      const detail = summarizeAcpToolDetail(title, update.rawInput);
      const status = update.status !== undefined ? mapToolStatus(update.status) : "running";
      listener({
        kind: "tool",
        rawInput: update.rawInput,
        rawOutput: update.rawOutput,
        step: {
          id: callId,
          tool: title,
          status,
          ...(detail ? { detail } : {}),
          ...(update.rawInput !== undefined ? { input: stringifyCompact(update.rawInput) } : {}),
          ...(update.rawOutput !== undefined ? { output: stringifyCompact(update.rawOutput) } : {})
        }
      });
    }
  });
}

export function cancelActiveAcpSession(sessionKey: string): void {
  const current = activeSessions.get(sessionKey);
  if (!current) return;
  sendBridgeAcp({ type: "acp:cancel", sessionId: current.sessionId });
}

export function subscribeAcpBackground(
  sessionKey: string,
  listener: (event: AcpBackgroundEvent) => void
): () => void {
  ensureBackgroundSubscription();
  backgroundListeners.set(sessionKey, listener);
  return () => {
    if (backgroundListeners.get(sessionKey) === listener) {
      backgroundListeners.delete(sessionKey);
    }
  };
}

function profileSessionKey(cfg: ByokConfig): string {
  const args = Array.isArray(cfg.acpArgs) ? cfg.acpArgs.join("\0") : "";
  return `${cfg.activeProfileId ?? ""}|${cfg.acpCommand ?? ""}|${args}|${cfg.acpCwd ?? ""}`;
}

function profileDisplayLabel(cfg: ByokConfig): string {
  const active = cfg.profiles?.find((p) => p.profileId === cfg.activeProfileId);
  if (active?.label.trim()) return active.label.trim();
  if (cfg.acpPreset && cfg.acpPreset !== "custom") return cfg.acpPreset;
  return cfg.acpCommand?.trim() || "ACP Agent";
}

export function closeActiveAcpSession(sessionKey: string): void {
  const current = activeSessions.get(sessionKey);
  if (!current) return;
  activeSessions.delete(sessionKey);
  sendBridgeAcp({ type: "acp:close", sessionId: current.sessionId });
}

export function respondAcpPermission(sessionId: string, requestId: string, optionId?: string | null): void {
  sendBridgeAcp({
    type: "acp:permission_reply",
    sessionId,
    requestId,
    ...(optionId ? { optionId } : {})
  });
}

export async function probeAcpAgent(
  host: PluginHostContext,
  command: string,
  args: string[],
  strings: AgentStrings
): Promise<{
  ok: boolean;
  agentLabel?: string;
  models?: Array<{ id: string; label: string; vision: boolean }>;
  currentModelId?: string;
  error?: string;
}> {
  const bridge = await ensureMcpBridgeConnected(host);
  if (!bridge.ok) {
    return {
      ok: false,
      error: bridge.error === "bridge_outdated" ? strings.acpBridgeOutdated : strings.acpBridgeRequired
    };
  }
  try {
    const res = await requestBridgeAcp("acp:probe", { command, args }, 25000);
    if (res.ok) {
      const info = res.agentInfo as { name?: string; version?: string } | undefined;
      const agentLabel = info?.name
        ? info.version
          ? `${info.name} ${info.version}`
          : info.name
        : command;
      const rawModels = Array.isArray(res.models)
        ? (res.models as Array<{ id?: unknown; label?: unknown }>)
            .filter((m) => typeof m?.id === "string" && m.id)
            .map((m) => ({
              id: m.id as string,
              label: typeof m.label === "string" && m.label ? m.label : (m.id as string),
              vision: true
            }))
        : [];
      const currentModelId = typeof res.currentModelId === "string" && res.currentModelId ? res.currentModelId : undefined;
      return {
        ok: true,
        agentLabel,
        ...(rawModels.length > 0 ? { models: rawModels } : {}),
        ...(currentModelId ? { currentModelId } : {})
      };
    }
    return { ok: false, error: typeof res.error === "string" ? res.error : "Probe failed" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error:
        msg === "bridge_unreachable"
          ? strings.acpBridgeRequired
          : msg === "bridge_outdated"
            ? strings.acpBridgeOutdated
            : msg
    };
  }
}

export function buildContextPrefixedPrompt(
  host: PluginHostContext,
  userPrompt: string,
  selectedIds: ReadonlySet<string>,
  allowSubAgents = true
): string {
  const doc = host.docRef.current;
  const page = getActivePage(doc);
  const lines: string[] = [`[FISH Canvas Context] Active page: "${page.name}" (${page.id})`];
  const topFrames = (page.children ?? []).slice(0, 20);
  if (topFrames.length > 0) {
    const summary = topFrames
      .map(
        (el) =>
          `#${el.id} "${el.name || el.type}" (${Math.round(el.x)},${Math.round(el.y)},${Math.round(el.width)}×${Math.round(el.height)})`
      )
      .join("; ");
    const total = page.children?.length ?? topFrames.length;
    const more = total > topFrames.length ? ` (+${total - topFrames.length} more)` : "";
    lines.push(`Top-level frames (${topFrames.length}/${total}): ${summary}${more}`);
  }
  if (selectedIds.size > 0) {
    const labels: string[] = [];
    for (const id of selectedIds) {
      const el = findElementById(page.children ?? [], id);
      labels.push(el?.name ? `${id} (${el.name})` : id);
    }
    lines.push(`Selected layers: ${labels.join(", ")}`);
  }
  if (!allowSubAgents) {
    lines.push("Execute sequentially in this single agent; do not spawn parallel sub-agents.");
  } else {
    lines.push(
      "If you delegate parallel variants to sub-agents, pass each sub-agent its target frame ID and key Flat DSL syntax you already inspected so they can edit immediately without repeating schema lookups."
    );
  }
  lines.push("Keep new frames and style variants on the current active page (side-by-side or below existing content); do not create new pages (@add-page) unless the user explicitly asks for a new page.");
  lines.push("Use the connected `fish` MCP tools (e.g. get_brief, inspect_node, edit_canvas, capture_preview) to read and edit this open FISH document.");
  return `${lines.join("\n")}\n\n${userPrompt}`;
}

function dataUrlToAcpImage(dataUrl: string): Record<string, unknown> | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { type: "image", mimeType: match[1], data: match[2] };
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (content && typeof content === "object") {
    const rec = content as { type?: unknown; text?: unknown };
    if (rec.type === "text" && typeof rec.text === "string") return rec.text;
    if (typeof rec.text === "string") return rec.text;
  }
  return "";
}

function stringifyCompact(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value.slice(0, 2000);
  try {
    return JSON.stringify(value, null, 2).slice(0, 2000);
  } catch {
    return undefined;
  }
}

function mapToolStatus(raw: unknown): ToolTraceStep["status"] {
  if (raw === "completed" || raw === "done" || raw === "success") return "done";
  if (raw === "failed" || raw === "error" || raw === "cancelled") return "error";
  return "running";
}

export function summarizeAcpToolDetail(title: string, rawInput: unknown): string | undefined {
  if (!rawInput || typeof rawInput !== "object") return undefined;
  const rec = rawInput as Record<string, unknown>;
  if (typeof rec.code === "string" && rec.code.trim()) {
    const code = rec.code;
    const fishTools = [...new Set([...code.matchAll(/\btools\.fish\.([a-zA-Z0-9_]+)/g)].map((m) => m[1]))];
    if (fishTools.length > 0) return fishTools.slice(0, 3).join(", ");
    if (/\bsearch\s*\(/.test(code)) return "search tools";
    const firstLine = code
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (firstLine) return firstLine.length > 48 ? `${firstLine.slice(0, 47)}…` : firstLine;
  }
  if (typeof rec.command === "string" && rec.command.trim()) {
    const cmd = rec.command.trim().replace(/\s+/g, " ");
    return cmd.length > 48 ? `${cmd.slice(0, 47)}…` : cmd;
  }
  if (title !== "execute") return undefined;
  return undefined;
}

export function extractAcpTargetId(
  host: PluginHostContext,
  rawInput: unknown,
  rawOutput?: unknown
): string | undefined {
  const page = getActivePage(host.docRef.current);
  const existsOnPage = (id: string | undefined): string | undefined => {
    if (!id) return undefined;
    const found = findElementById(page.children ?? [], id);
    return found ? found.id : undefined;
  };
  if (rawOutput && typeof rawOutput === "object") {
    const meta = (rawOutput as { metadata?: { toolCalls?: Array<{ input?: Record<string, unknown> }> } }).metadata;
    if (Array.isArray(meta?.toolCalls)) {
      for (const tc of meta.toolCalls) {
        if (tc?.input && typeof tc.input === "object") {
          const id = existsOnPage(extractMcpTargetId(tc.input));
          if (id) return id;
        }
      }
    }
  }
  if (rawInput && typeof rawInput === "object") {
    const rec = rawInput as Record<string, unknown>;
    const direct = existsOnPage(extractMcpTargetId(rec));
    if (direct) return direct;
    const textSources = [rec.code, rec.prompt].filter((s): s is string => typeof s === "string" && s.length > 0);
    for (const src of textSources) {
      for (const m of src.matchAll(/(?:id|elementId)\s*[:=]\s*["']([a-zA-Z0-9_-]+)["']/g)) {
        const hit = existsOnPage(m[1]);
        if (hit) return hit;
      }
      for (const m of src.matchAll(/\b(frame_[a-zA-Z0-9_-]+)\b/g)) {
        const hit = existsOnPage(m[1]);
        if (hit) return hit;
      }
      for (const m of src.matchAll(/#([a-zA-Z0-9_-]{3,})\b/g)) {
        const hit = existsOnPage(m[1]);
        if (hit) return hit;
      }
    }
  }
  return undefined;
}

export async function runAcpTurn(params: {
  host: PluginHostContext;
  config: ByokConfig;
  strings: AgentStrings;
  fileId: string;
  sessionKey?: string;
  allowSubAgents?: boolean;
  baseColorIndex?: number;
  transcript?: TranscriptState;
  userPrompt: string;
  selectedIds: ReadonlySet<string>;
  images?: string[];
  signal: AbortSignal;
  onUpdate: (partial: {
    text: string;
    thinking?: string;
    timeline: TurnTimelineItem[];
    traces: ToolTraceStep[];
    usage: TurnUsage;
    live?: LiveStatus;
  }) => void;
  onSubAgentsChange?: (items: SubAgentRunSummary[]) => void;
  onPermissionRequest?: (req: AcpPermissionRequest | null) => void;
  onTitleUpdate?: (title: string) => void;
}): Promise<AgentRunResult> {
  const {
    host,
    config,
    strings,
    fileId,
    userPrompt,
    selectedIds,
    images,
    signal,
    onUpdate,
    onPermissionRequest
  } = params;
  const acpKey = params.sessionKey || fileId;
  const startedAt = Date.now();
  const runId = `acp_${startedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const beforeDoc = host.docRef.current;
  const baseTranscript = params.transcript ?? createEmptyTranscript();
  const usage: TurnUsage = { calls: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const traces: ToolTraceStep[] = [];
  const timeline: TurnTimelineItem[] = [];
  const traceMap = new Map<string, ToolTraceStep>();
  const mcpReceipts: ScopedPatchReceipt[] = [];
  const acpSubAgents: SubAgentRunSummary[] = [];
  const acpSubByCallId = new Map<string, number>();
  const acpSubByName = new Map<string, number>();
  let assistantText = "";

  const snapshotSubAgents = (): SubAgentRunSummary[] =>
    acpSubAgents.map((s) => ({ ...s, steps: [...s.steps] }));

  const emitSubAgents = () => {
    params.onSubAgentsChange?.(snapshotSubAgents());
  };
  let allThinking = "";
  let roundThinking = "";
  let roundText = "";
  let roundNum = 1;
  let sawToolInRound = false;
  let textItem: Extract<TurnTimelineItem, { kind: "text" }> | null = null;
  let thinkItem: Extract<TurnTimelineItem, { kind: "thinking" }> | null = null;
  let live: LiveStatus = {};

  const currentFullThinking = (): string => {
    const cur = roundThinking.trim();
    if (!cur) return allThinking;
    return allThinking ? `${allThinking}\n\n--- Round ${roundNum} ---\n${cur}` : cur;
  };

  const flushRoundThinking = () => {
    const cur = roundThinking.trim();
    if (cur) {
      allThinking = allThinking ? `${allThinking}\n\n--- Round ${roundNum} ---\n${cur}` : cur;
      roundThinking = "";
    }
    thinkItem = null;
  };

  const emit = () => {
    const fullThink = currentFullThinking();
    onUpdate({
      text: assistantText,
      ...(fullThink ? { thinking: fullThink } : {}),
      timeline: timeline.map((item) => (item.kind === "tool" ? { ...item, step: { ...item.step } } : { ...item })),
      traces: traces.map((t) => ({ ...t })),
      usage: { ...usage },
      live: { ...live }
    });
  };

  const buildResult = (opts: { aborted?: boolean; error?: string } = {}): AgentRunResult => {
    const terminalStepStatus: ToolTraceStep["status"] = opts.error || opts.aborted ? "error" : "done";
    for (const step of traces) {
      if (step.status === "running") step.status = terminalStepStatus;
    }
    const afterDoc = host.commitScopedOps ? host.commitScopedOps(() => null) : host.docRef.current;
    const scopedReceipt = mergeScopedReceipts(runId, mcpReceipts);
    const effectiveBeforeDoc = scopedReceipt ? applyScopedUndo(afterDoc, scopedReceipt) : afterDoc;
    const diff = scopedReceipt ? diffDocuments(effectiveBeforeDoc, afterDoc) : undefined;
    const addedCount = diff ? diff.elements.added.length : 0;
    const removedCount = diff ? diff.elements.removed.length : 0;
    const modifiedCount = diff ? diff.elements.modified.length : 0;
    const mutated = Boolean(scopedReceipt && diff);
    const receipt: TurnReceipt | undefined = mutated
      ? {
          added: addedCount,
          removed: removedCount,
          modified: modifiedCount,
          tokens: usage.totalTokens
        }
      : undefined;
    const finalText =
      assistantText.trim() ||
      (opts.aborted ? strings.aborted : opts.error ? "" : strings.doneDefault);
    const nextTranscript = appendTranscriptMessages(
      baseTranscript,
      [
        {
          message: { role: "user", content: userPrompt, ...(images && images.length > 0 ? { images } : {}) },
          source: "user"
        },
        ...(finalText ? [{ message: { role: "assistant" as const, content: finalText }, source: "assistant" as const }] : [])
      ],
      { contextKey: baseTranscript.contextKey }
    );
    const finishedAt = Date.now();
    const fullThinking = currentFullThinking();
    const runLog: AgentRunLog = {
      id: runId,
      fileId,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      provider: "acp",
      model: profileDisplayLabel(config),
      prompt: userPrompt,
      selectedIds: [...selectedIds],
      imageCount: images?.length ?? 0,
      rounds: [
        {
          round: 1,
          ...(fullThinking ? { thinking: fullThinking } : {}),
          ...(finalText ? { text: finalText } : {}),
          toolCalls: traces.map((t) => ({
            tool: t.tool,
            arguments: t.input ?? null,
            ok: t.status !== "error",
            durationMs: 0,
            output: t.output ?? null
          }))
        }
      ],
      usage,
      mutated,
      ...(mutated ? { diffSummary: { added: addedCount, removed: removedCount, modified: modifiedCount } } : {}),
      ...(opts.aborted ? { aborted: true } : {}),
      ...(opts.error ? { error: opts.error } : {})
    };
    if (opts.aborted) {
      for (let i = 0; i < acpSubAgents.length; i += 1) {
        if (acpSubAgents[i].status === "running" || acpSubAgents[i].status === "waiting") {
          acpSubAgents[i] = { ...acpSubAgents[i], status: "stopped", stepText: "Stopped" };
        }
      }
    }
    const backgroundSubAgentsRunning =
      !opts.aborted &&
      !opts.error &&
      acpSubAgents.some((s) => s.status === "running" || s.status === "waiting");
    return {
      assistantText: finalText,
      ...(fullThinking ? { thinking: fullThinking } : {}),
      timeline,
      traces,
      usage,
      ...(receipt ? { receipt } : {}),
      mutated,
      beforeDoc: effectiveBeforeDoc,
      afterDoc,
      ...(mutated && diff ? { diff } : {}),
      ...(scopedReceipt ? { scopedReceipt } : {}),
      ...(acpSubAgents.length > 0 ? { subAgents: snapshotSubAgents() } : {}),
      ...(backgroundSubAgentsRunning ? { backgroundSubAgentsRunning: true } : {}),
      ...(opts.aborted ? { aborted: true } : {}),
      ...(opts.error ? { error: opts.error } : {}),
      runLog,
      transcript: nextTranscript
    };
  };

  const command = config.acpCommand?.trim() ?? "";
  if (!command) {
    return buildResult({ error: strings.acpCommandRequired });
  }

  const bridge = await ensureMcpBridgeConnected(host);
  if (!bridge.ok) {
    return buildResult({
      error: bridge.error === "bridge_outdated" ? strings.acpBridgeOutdated : strings.acpBridgeRequired
    });
  }

  const desiredKey = profileSessionKey(config);
  let session = activeSessions.get(acpKey);
  if (session && session.profileKey !== desiredKey) {
    closeActiveAcpSession(acpKey);
    session = undefined;
  }

  const desiredModel = config.model?.trim() && config.model !== "acp" ? config.model.trim() : undefined;
  if (!session) {
    try {
      const started = await requestBridgeAcp(
        "acp:start",
        {
          command,
          args: config.acpArgs ?? [],
          ...(config.acpCwd?.trim() ? { cwd: config.acpCwd.trim() } : {}),
          ...(desiredModel ? { model: desiredModel } : {}),
          label: profileDisplayLabel(config)
        },
        35000
      );
      if (!started.ok || typeof started.sessionId !== "string") {
        return buildResult({
          error: typeof started.error === "string" ? started.error : strings.acpStartFailed
        });
      }
      const caps = (started.capabilities ?? {}) as { promptCapabilities?: { image?: boolean } };
      session = {
        sessionId: started.sessionId,
        profileKey: desiredKey,
        supportsImage: Boolean(caps.promptCapabilities?.image),
        model: desiredModel ?? (typeof started.currentModelId === "string" ? started.currentModelId : undefined)
      };
      activeSessions.set(acpKey, session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return buildResult({ error: msg === "bridge_unreachable" ? strings.acpBridgeRequired : msg });
    }
  } else if (desiredModel && session.model !== desiredModel) {
    try {
      await requestBridgeAcp("acp:set_model", { sessionId: session.sessionId, modelId: desiredModel }, 10000);
      session.model = desiredModel;
    } catch {}
  }

  const activeSession = session;
  ensureBackgroundSubscription();
  busyAcpSessionIds.add(activeSession.sessionId);
  let aborted = signal.aborted;
  const onAbort = () => {
    aborted = true;
    onPermissionRequest?.(null);
    sendBridgeAcp({ type: "acp:cancel", sessionId: activeSession.sessionId });
  };
  signal.addEventListener("abort", onAbort, { once: true });

  const unsubMcp = subscribeMcpMutations((receipt) => {
    mcpReceipts.push(receipt);
  });

  const unsub = subscribeBridgeAcp((msg) => {
    if (msg.sessionId !== activeSession.sessionId) return;
    if (msg.type === "acp:closed") {
      if (activeSessions.get(acpKey)?.sessionId === activeSession.sessionId) {
        activeSessions.delete(acpKey);
      }
      onPermissionRequest?.(null);
      return;
    }
    if (msg.type === "acp:permission") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const toolCall = (msg.toolCall ?? {}) as Record<string, unknown>;
      const options = Array.isArray(msg.options) ? (msg.options as AcpPermissionOption[]) : [];
      if (requestId && options.length > 0) {
        if (isFishMcpPermission(toolCall)) {
          const allowId = pickAutoAllowOptionId(options);
          if (allowId) {
            respondAcpPermission(activeSession.sessionId, requestId, allowId);
            return;
          }
        }
        onPermissionRequest?.({
          sessionId: activeSession.sessionId,
          requestId,
          title: typeof toolCall.title === "string" && toolCall.title ? toolCall.title : strings.acpPermissionFallback,
          detail: stringifyCompact(toolCall.rawInput),
          options
        });
      }
      return;
    }
    if (msg.type !== "acp:update") return;
    const update = (msg.update ?? {}) as Record<string, unknown>;
    const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";

    if (kind === "session_info_update") {
      if (typeof update.title === "string" && update.title.trim()) {
        params.onTitleUpdate?.(update.title.trim());
      }
      return;
    }

    if (kind === "usage_update") {
      if (typeof update.used === "number" && update.used >= 0) usage.lastInputTokens = update.used;
      if (typeof update.size === "number" && update.size > 0) usage.contextLimit = update.size;
      emit();
      return;
    }

    if (kind === "agent_message_chunk") {
      const chunk = extractTextFromContent(update.content);
      if (!chunk) return;
      if (sawToolInRound) {
        sawToolInRound = false;
        roundNum += 1;
        usage.calls = roundNum;
      }
      flushRoundThinking();
      if (assistantText && !roundText) {
        assistantText = assistantText.replace(/\s+$/, "") + "\n\n";
      }
      assistantText += chunk;
      roundText += chunk;
      if (!textItem) {
        textItem = { id: `tl_text_${timeline.length + 1}`, kind: "text", round: roundNum, text: roundText };
        timeline.push(textItem);
      } else {
        textItem.text = roundText;
      }
      live = { ...live, thinking: undefined, streamingTool: undefined };
      emit();
      return;
    }

    if (kind === "agent_thought_chunk") {
      const chunk = extractTextFromContent(update.content);
      if (!chunk) return;
      if (sawToolInRound) {
        sawToolInRound = false;
        roundNum += 1;
        usage.calls = roundNum;
        flushRoundThinking();
      }
      roundThinking += chunk;
      if (!thinkItem) {
        thinkItem = { id: `tl_think_${timeline.length + 1}`, kind: "thinking", round: roundNum, text: roundThinking.trim() };
        timeline.push(thinkItem);
      } else {
        thinkItem.text = roundThinking.trim();
      }
      live = { ...live, thinking: roundThinking, streamingTool: undefined };
      emit();
      return;
    }

    if (kind === "tool_call" || kind === "tool_call_update") {
      const callId = typeof update.toolCallId === "string" ? update.toolCallId : `tool_${traces.length + 1}`;
      const title =
        typeof update.title === "string" && update.title.trim()
          ? update.title.trim()
          : traceMap.get(callId)?.tool ?? "tool";
      const nextStatus = update.status !== undefined ? mapToolStatus(update.status) : traceMap.get(callId)?.status ?? "running";

      if (/^(?:subagent|task)$/i.test(title) || acpSubByCallId.has(callId)) {
        const rawIn = update.rawInput && typeof update.rawInput === "object" ? (update.rawInput as Record<string, unknown>) : {};
        const rawOut = update.rawOutput && typeof update.rawOutput === "object" ? (update.rawOutput as Record<string, unknown>) : {};
        const metaOut = rawOut.metadata && typeof rawOut.metadata === "object" ? (rawOut.metadata as Record<string, unknown>) : {};
        const desc = typeof rawIn.description === "string" && rawIn.description.trim() ? rawIn.description.trim() : "";
        const remoteId = typeof metaOut.sessionID === "string" && metaOut.sessionID.trim() ? metaOut.sessionID.trim() : undefined;
        const metaStatus = typeof metaOut.status === "string" ? metaOut.status : undefined;
        const detectedTarget = extractAcpTargetId(host, update.rawInput, update.rawOutput);
        const page = getActivePage(host.docRef.current);

        let idx = acpSubByCallId.get(callId);
        if (idx === undefined) {
          idx = acpSubAgents.length;
          const name = desc || `Sub-agent ${idx + 1}`;
          acpSubByCallId.set(callId, idx);
          acpSubByName.set(name.toLowerCase(), idx);
          acpSubAgents.push({
            id: remoteId ?? `acp_sub_${callId}`,
            name,
            pageId: page.id,
            ...(detectedTarget ? { targetId: detectedTarget } : {}),
            status: nextStatus === "error" ? "error" : "running",
            stepText: "Starting…",
            steps: [`Launched ${name}`],
            colorIndex: ((params.baseColorIndex ?? 0) + idx) % 4
          });
        } else {
          const cur = acpSubAgents[idx];
          const nextName = desc || cur.name;
          if (desc && desc.toLowerCase() !== cur.name.toLowerCase()) {
            acpSubByName.set(desc.toLowerCase(), idx);
          }
          const isStillRunning =
            metaStatus === "running" ||
            nextStatus === "running" ||
            (nextStatus === "done" && metaStatus !== "completed" && metaStatus !== "done" && cur.status === "running");
          acpSubAgents[idx] = {
            ...cur,
            id: remoteId ?? cur.id,
            name: nextName,
            ...(detectedTarget ? { targetId: detectedTarget } : {}),
            status: nextStatus === "error" ? "error" : isStillRunning ? "running" : "done",
            stepText:
              nextStatus === "error"
                ? "Error"
                : isStillRunning
                  ? cur.stepText === "Starting…"
                    ? "Running in background…"
                    : cur.stepText
                  : "Done"
          };
        }
        emitSubAgents();
        return;
      }

      const sepIdx = title.indexOf(": ");
      if (sepIdx > 0 && acpSubAgents.length > 0) {
        const prefix = title.slice(0, sepIdx).trim();
        const subIdx = acpSubByName.get(prefix.toLowerCase());
        if (subIdx !== undefined) {
          const subTool = title.slice(sepIdx + 2).trim() || "tool";
          const subDetail = summarizeAcpToolDetail(subTool, update.rawInput);
          const detectedTarget = extractAcpTargetId(host, update.rawInput, update.rawOutput);
          const cur = acpSubAgents[subIdx];
          const stepLabel = subDetail ? `${subTool} · ${subDetail}` : subTool;
          const nextSteps =
            cur.steps[cur.steps.length - 1] === stepLabel
              ? cur.steps
              : [...cur.steps, stepLabel].slice(-6);
          acpSubAgents[subIdx] = {
            ...cur,
            ...(detectedTarget ? { targetId: detectedTarget } : {}),
            status: "running",
            stepText: nextStatus === "running" ? stepLabel : `Working · ${subDetail || subTool}`,
            steps: nextSteps
          };
          emitSubAgents();
          return;
        }
      }

      const detail = summarizeAcpToolDetail(title, update.rawInput);
      let step = traceMap.get(callId);
      if (!step) {
        flushRoundThinking();
        roundText = "";
        textItem = null;
        sawToolInRound = true;
        step = {
          id: callId,
          tool: title,
          status: nextStatus,
          ...(detail ? { detail } : {}),
          ...(update.rawInput !== undefined ? { input: stringifyCompact(update.rawInput) } : {})
        };
        traceMap.set(callId, step);
        traces.push(step);
        timeline.push({ id: `tl_tool_${callId}`, kind: "tool", round: roundNum, step });
      } else {
        if (typeof update.title === "string" && update.title.trim()) step.tool = update.title.trim();
        step.status = nextStatus;
        if (detail) step.detail = detail;
        if (update.rawInput !== undefined) step.input = stringifyCompact(update.rawInput);
        if (update.rawOutput !== undefined) step.output = stringifyCompact(update.rawOutput);
      }
      live = nextStatus === "running" ? { streamingTool: detail ? `${step.tool} · ${detail}` : step.tool } : {};
      emit();
    }
  });

  try {
    if (aborted) return buildResult({ aborted: true });
    const promptBlocks: Array<Record<string, unknown>> = [
      { type: "text", text: buildContextPrefixedPrompt(host, userPrompt, selectedIds, params.allowSubAgents !== false) }
    ];
    if (activeSession.supportsImage && images && images.length > 0) {
      for (const img of images) {
        const block = dataUrlToAcpImage(img);
        if (block) promptBlocks.push(block);
      }
    }
    let cancelGraceTimer: ReturnType<typeof setTimeout> | null = null;
    const abortRace = new Promise<Record<string, unknown>>((resolve) => {
      const arm = () => {
        if (cancelGraceTimer !== null) return;
        cancelGraceTimer = setTimeout(() => resolve({ ok: true, stopReason: "cancelled" }), 1500);
      };
      if (signal.aborted) arm();
      else signal.addEventListener("abort", arm, { once: true });
    });
    const res = await Promise.race([
      requestBridgeAcp(
        "acp:prompt",
        { sessionId: activeSession.sessionId, prompt: promptBlocks },
        10 * 60 * 1000
      ),
      abortRace
    ]).finally(() => {
      if (cancelGraceTimer !== null) clearTimeout(cancelGraceTimer);
    });
    if (res.usage && typeof res.usage === "object") {
      const u = res.usage as Record<string, unknown>;
      const rawInput = typeof u.inputTokens === "number" ? u.inputTokens : 0;
      const rawOutput = typeof u.outputTokens === "number" ? u.outputTokens : 0;
      const thought = typeof u.thoughtTokens === "number" ? u.thoughtTokens : 0;
      const cached =
        typeof u.cachedReadTokens === "number"
          ? u.cachedReadTokens
          : typeof u.cachedTokens === "number"
            ? u.cachedTokens
            : 0;
      const cacheWrite =
        typeof u.cachedWriteTokens === "number"
          ? u.cachedWriteTokens
          : typeof u.cacheWriteTokens === "number"
            ? u.cacheWriteTokens
            : 0;
      const reportedTotal = typeof u.totalTokens === "number" ? u.totalTokens : 0;
      const excludesCache =
        (cached > 0 || cacheWrite > 0) &&
        (rawInput < cached || (reportedTotal > 0 && rawInput + cached + cacheWrite <= reportedTotal));
      usage.inputTokens = excludesCache ? rawInput + cached + cacheWrite : rawInput;
      usage.outputTokens = rawOutput + thought;
      usage.totalTokens = reportedTotal > 0 ? reportedTotal : usage.inputTokens + usage.outputTokens;
      if (cached > 0) usage.cachedTokens = cached;
      if (cacheWrite > 0) usage.cacheWriteTokens = cacheWrite;
      if (!usage.lastInputTokens && usage.inputTokens > 0) usage.lastInputTokens = usage.inputTokens;
    } else if (usage.totalTokens === 0 && usage.lastInputTokens && usage.lastInputTokens > 0) {
      usage.inputTokens = usage.lastInputTokens;
      usage.totalTokens = usage.lastInputTokens;
    }
    if (aborted || res.stopReason === "cancelled") {
      return buildResult({ aborted: true });
    }
    if (!res.ok) {
      activeSessions.delete(acpKey);
      return buildResult({
        error: typeof res.error === "string" ? res.error : strings.acpPromptFailed
      });
    }
    return buildResult();
  } catch (err) {
    activeSessions.delete(acpKey);
    if (aborted) return buildResult({ aborted: true });
    const msg = err instanceof Error ? err.message : String(err);
    return buildResult({ error: msg === "bridge_unreachable" ? strings.acpBridgeRequired : msg });
  } finally {
    busyAcpSessionIds.delete(activeSession.sessionId);
    signal.removeEventListener("abort", onAbort);
    unsub();
    unsubMcp();
    onPermissionRequest?.(null);
  }
}
