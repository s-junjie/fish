import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage } from "../../_host";
import { diffDocuments } from "../../_shared/agent-core/diff";
import type { AgentStrings } from "../i18n";
import type {
  ByokConfig,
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

const activeSessions = new Map<string, ActiveAcpSession>();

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

export function closeActiveAcpSession(fileId: string): void {
  const current = activeSessions.get(fileId);
  if (!current) return;
  activeSessions.delete(fileId);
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

function buildContextPrefixedPrompt(
  host: PluginHostContext,
  userPrompt: string,
  selectedIds: ReadonlySet<string>
): string {
  const doc = host.docRef.current;
  const page = getActivePage(doc);
  const lines: string[] = [`[FISH Canvas Context] Active page: "${page.name}" (${page.id})`];
  if (selectedIds.size > 0) {
    const labels: string[] = [];
    for (const id of selectedIds) {
      const el = findElementById(page.children ?? [], id);
      labels.push(el?.name ? `${id} (${el.name})` : id);
    }
    lines.push(`Selected layers: ${labels.join(", ")}`);
  }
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

export async function runAcpTurn(params: {
  host: PluginHostContext;
  config: ByokConfig;
  strings: AgentStrings;
  fileId: string;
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
  onPermissionRequest?: (req: AcpPermissionRequest | null) => void;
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
  const startedAt = Date.now();
  const runId = `acp_${startedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const beforeDoc = host.docRef.current;
  const baseTranscript = params.transcript ?? createEmptyTranscript();
  const usage: TurnUsage = { calls: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  const traces: ToolTraceStep[] = [];
  const timeline: TurnTimelineItem[] = [];
  const traceMap = new Map<string, ToolTraceStep>();
  let assistantText = "";
  let thinkingText = "";
  let textItem: Extract<TurnTimelineItem, { kind: "text" }> | null = null;
  let thinkItem: Extract<TurnTimelineItem, { kind: "thinking" }> | null = null;
  let live: LiveStatus = {};

  const emit = () => {
    onUpdate({
      text: assistantText,
      ...(thinkingText.trim() ? { thinking: thinkingText.trim() } : {}),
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
    const afterDoc = host.docRef.current;
    const diff = diffDocuments(beforeDoc, afterDoc);
    const addedCount = diff.elements.added.length;
    const removedCount = diff.elements.removed.length;
    const modifiedCount = diff.elements.modified.length;
    const mutated =
      addedCount > 0 ||
      removedCount > 0 ||
      modifiedCount > 0 ||
      diff.pages.added.length > 0 ||
      diff.pages.removed.length > 0 ||
      diff.pages.modified.length > 0 ||
      diff.tokens.added.length > 0 ||
      diff.tokens.removed.length > 0 ||
      diff.tokens.modified.length > 0;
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
          ...(thinkingText.trim() ? { thinking: thinkingText.trim() } : {}),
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
    return {
      assistantText: finalText,
      ...(thinkingText.trim() ? { thinking: thinkingText.trim() } : {}),
      timeline,
      traces,
      usage,
      ...(receipt ? { receipt } : {}),
      mutated,
      beforeDoc,
      afterDoc,
      ...(mutated ? { diff } : {}),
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
  let session = activeSessions.get(fileId);
  if (session && session.profileKey !== desiredKey) {
    closeActiveAcpSession(fileId);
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
      activeSessions.set(fileId, session);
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
  let aborted = signal.aborted;
  const onAbort = () => {
    aborted = true;
    onPermissionRequest?.(null);
    sendBridgeAcp({ type: "acp:cancel", sessionId: activeSession.sessionId });
  };
  signal.addEventListener("abort", onAbort, { once: true });

  const unsub = subscribeBridgeAcp((msg) => {
    if (msg.sessionId !== activeSession.sessionId) return;
    if (msg.type === "acp:closed") {
      if (activeSessions.get(fileId)?.sessionId === activeSession.sessionId) {
        activeSessions.delete(fileId);
      }
      onPermissionRequest?.(null);
      return;
    }
    if (msg.type === "acp:permission") {
      const requestId = typeof msg.requestId === "string" ? msg.requestId : "";
      const toolCall = (msg.toolCall ?? {}) as { title?: unknown; rawInput?: unknown };
      const options = Array.isArray(msg.options) ? (msg.options as AcpPermissionOption[]) : [];
      if (requestId && options.length > 0) {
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

    if (kind === "usage_update") {
      if (typeof update.used === "number" && update.used >= 0) usage.lastInputTokens = update.used;
      if (typeof update.size === "number" && update.size > 0) usage.contextLimit = update.size;
      emit();
      return;
    }

    if (kind === "agent_message_chunk") {
      const chunk = extractTextFromContent(update.content);
      if (!chunk) return;
      assistantText += chunk;
      if (!textItem) {
        textItem = { id: `tl_text_${timeline.length + 1}`, kind: "text", round: 1, text: assistantText };
        timeline.push(textItem);
      } else {
        textItem.text = assistantText;
      }
      live = { ...live, thinking: undefined, streamingTool: undefined };
      emit();
      return;
    }

    if (kind === "agent_thought_chunk") {
      const chunk = extractTextFromContent(update.content);
      if (!chunk) return;
      thinkingText += chunk;
      if (!thinkItem) {
        thinkItem = { id: `tl_think_${timeline.length + 1}`, kind: "thinking", round: 1, text: thinkingText.trim() };
        timeline.push(thinkItem);
      } else {
        thinkItem.text = thinkingText.trim();
      }
      live = { ...live, thinking: thinkingText };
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
      let step = traceMap.get(callId);
      if (!step) {
        step = {
          id: callId,
          tool: title,
          status: nextStatus,
          ...(update.rawInput !== undefined ? { input: stringifyCompact(update.rawInput) } : {})
        };
        traceMap.set(callId, step);
        traces.push(step);
        timeline.push({ id: `tl_tool_${callId}`, kind: "tool", round: 1, step });
        textItem = null;
      } else {
        if (typeof update.title === "string" && update.title.trim()) step.tool = update.title.trim();
        step.status = nextStatus;
        if (update.rawInput !== undefined) step.input = stringifyCompact(update.rawInput);
        if (update.rawOutput !== undefined) step.output = stringifyCompact(update.rawOutput);
      }
      live = nextStatus === "running" ? { streamingTool: step.tool } : {};
      emit();
    }
  });

  try {
    if (aborted) return buildResult({ aborted: true });
    const promptBlocks: Array<Record<string, unknown>> = [
      { type: "text", text: buildContextPrefixedPrompt(host, userPrompt, selectedIds) }
    ];
    if (activeSession.supportsImage && images && images.length > 0) {
      for (const img of images) {
        const block = dataUrlToAcpImage(img);
        if (block) promptBlocks.push(block);
      }
    }
    const res = await requestBridgeAcp(
      "acp:prompt",
      { sessionId: activeSession.sessionId, prompt: promptBlocks },
      10 * 60 * 1000
    );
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
      activeSessions.delete(fileId);
      return buildResult({
        error: typeof res.error === "string" ? res.error : strings.acpPromptFailed
      });
    }
    return buildResult();
  } catch (err) {
    activeSessions.delete(fileId);
    if (aborted) return buildResult({ aborted: true });
    const msg = err instanceof Error ? err.message : String(err);
    return buildResult({ error: msg === "bridge_unreachable" ? strings.acpBridgeRequired : msg });
  } finally {
    signal.removeEventListener("abort", onAbort);
    unsub();
    onPermissionRequest?.(null);
  }
}
