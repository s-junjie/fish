import type { PluginHostContext, PluginMcpGrant } from "../../../core/plugins/plugin-contract";
import { elementWorldAABB, findElementById, getActivePage, getFileId } from "../../_host";
import { AGENT_TOOLS } from "../engine/tools";
import { MCP_SYSTEM_INSTRUCTIONS } from "../engine/prompts";
import { getAgentRuntime } from "../runtime/agent-runtime";
import { extractMcpTargetId, runMcpToolCall, type ToolCallResult } from "./mcp-tool-runner";

export interface McpBridgeStatus {
  phase: "off" | "connecting" | "connected" | "error";
  mode: "off" | "hosted" | "local";
  endpoint?: string;
  error?: string;
  activeTool?: string | null;
  agentName?: string | null;
}

interface ConnectionTarget {
  endpoint: string;
  token: string;
  sessionId?: string;
  mode: "hosted" | "local";
}

interface IncomingMessage {
  type?: string;
  id?: string;
  tool?: string;
  args?: Record<string, unknown>;
  name?: string;
  agent?: string;
  docId?: string;
}

const LOCAL_ENDPOINT = "127.0.0.1:41937";
const LOCAL_ENABLED_KEY = "fish:mcpLiveLink";

interface PendingAcpRpc {
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  sessionId?: string;
  touch: () => void;
}

let status: McpBridgeStatus = { phase: "off", mode: "off", activeTool: null, agentName: null };
const listeners = new Set<(next: McpBridgeStatus) => void>();
const acpListeners = new Set<(msg: Record<string, unknown>) => void>();
const pendingAcpRpcs = new Map<string, PendingAcpRpc>();
let nextAcpRpcId = 1;
let latestContext: PluginHostContext | null = null;
let socket: WebSocket | null = null;
let socketGen = 0;
let bridgeSupportsAcp: boolean | null = null;
let target: ConnectionTarget | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastSyncPayload = "";
let suppressedGrantKey = "";
let callChain: Promise<void> = Promise.resolve();
const EXTERNAL_PRESENCE_HOLD_MS = 6000;
const externalPresenceTimers = new Map<string, ReturnType<typeof setTimeout>>();
const externalColorSlots = new Map<string, number>();
let nextExternalColorSlot = 0;

function clearAllExternalPresence(): void {
  for (const timer of externalPresenceTimers.values()) clearTimeout(timer);
  externalPresenceTimers.clear();
  externalColorSlots.clear();
  nextExternalColorSlot = 0;
  try {
    getAgentRuntime(getFileId()).clearExternalPresences();
  } catch {}
}

function colorSlotForExternalKey(key: string): number {
  const existing = externalColorSlots.get(key);
  if (existing !== undefined) return existing;
  const slot = nextExternalColorSlot % 4;
  nextExternalColorSlot = (slot + 1) % 4;
  externalColorSlots.set(key, slot);
  return slot;
}

function rejectPendingAcpRpcs(reason: string): void {
  for (const [, pending] of pendingAcpRpcs) {
    clearTimeout(pending.timer);
    pending.reject(new Error(reason));
  }
  pendingAcpRpcs.clear();
}

export function getMcpBridgeStatus(): McpBridgeStatus {
  return status;
}

export function subscribeMcpBridgeStatus(cb: (next: McpBridgeStatus) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function setStatus(patch: Partial<McpBridgeStatus>): void {
  status = { ...status, ...patch };
  for (const cb of [...listeners]) {
    try {
      cb(status);
    } catch {}
  }
}

function localEnabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(LOCAL_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}

function setLocalEnabled(on: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (on) localStorage.setItem(LOCAL_ENABLED_KEY, "1");
    else localStorage.removeItem(LOCAL_ENABLED_KEY);
  } catch {}
}

function selectionOf(ctx: PluginHostContext): string[] {
  return [...(ctx.selectedIds ?? [])];
}

function docName(): string {
  if (typeof document === "undefined") return "Untitled";
  return (document.title || "").replace(/\s+—\s+FISH$/, "") || "Untitled";
}

function localFilePath(): string | undefined {
  if (typeof location === "undefined" || location.protocol !== "file:") return undefined;
  try {
    return decodeURIComponent(location.pathname);
  } catch {
    return location.pathname;
  }
}

function sendJson(payload: Record<string, unknown>): boolean {
  if (!socket || socket.readyState !== 1) return false;
  try {
    socket.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function grantKey(grant: PluginMcpGrant): string {
  return `${grant.endpoint}|${grant.sessionId ?? ""}|${grant.token}`;
}

function registerMessage(ctx: PluginHostContext, active: ConnectionTarget): Record<string, unknown> {
  const doc = ctx.docRef.current;
  return {
    type: "register",
    clientId: active.sessionId ?? getFileId(),
    ...(active.sessionId ? { sessionId: active.sessionId } : {}),
    fileId: getFileId(),
    ...(localFilePath() ? { filePath: localFilePath() } : {}),
    docName: docName(),
    activePageId: getActivePage(doc).id,
    selectedIds: selectionOf(ctx),
    instructions: MCP_SYSTEM_INSTRUCTIONS,
    tools: AGENT_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters ?? { type: "object", properties: {} }
    }))
  };
}

export function syncMcpBridgeSelection(ctx?: PluginHostContext): void {
  if (ctx) latestContext = ctx;
  const active = latestContext;
  if (!active || !socket || socket.readyState !== 1) return;
  const doc = active.docRef.current;
  const payload = JSON.stringify({
    type: "update",
    fileId: getFileId(),
    ...(localFilePath() ? { filePath: localFilePath() } : {}),
    docName: docName(),
    activePageId: getActivePage(doc).id,
    selectedIds: selectionOf(active)
  });
  if (payload === lastSyncPayload) return;
  lastSyncPayload = payload;
  sendJson(JSON.parse(payload) as Record<string, unknown>);
}

function closeSocket(): void {
  socketGen += 1;
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  rejectPendingAcpRpcs("Local bridge disconnected");
  bridgeSupportsAcp = null;
  const old = socket;
  socket = null;
  lastSyncPayload = "";
  if (old) {
    try {
      old.close();
    } catch {}
  }
}

function scheduleReconnect(active: ConnectionTarget): void {
  if (reconnectTimer !== null) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (target !== active) return;
    openSocket(active);
  }, 1500);
}

function openSocket(active: ConnectionTarget): void {
  const ctx = latestContext;
  if (!ctx) return;
  closeSocket();
  const gen = socketGen;
  target = active;
  setStatus({
    phase: "connecting",
    mode: active.mode,
    endpoint: active.endpoint,
    error: undefined
  });
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://${active.endpoint}/ws?token=${encodeURIComponent(active.token)}`);
  } catch (err) {
    setStatus({ phase: "error", error: err instanceof Error ? err.message : String(err) });
    scheduleReconnect(active);
    return;
  }
  socket = ws;
  ws.onopen = () => {
    if (gen !== socketGen) return;
    sendJson(registerMessage(ctx, active));
    setStatus({ phase: "connected", mode: active.mode, endpoint: active.endpoint, error: undefined });
    syncMcpBridgeSelection();
  };
  ws.onmessage = (event) => {
    if (gen !== socketGen) return;
    let msg: IncomingMessage & Record<string, unknown>;
    try {
      msg = JSON.parse(String(event.data)) as IncomingMessage & Record<string, unknown>;
    } catch {
      return;
    }
    if (msg.type === "call" && typeof msg.id === "string" && typeof msg.tool === "string") {
      enqueueToolCall(latestContext ?? ctx, msg);
      return;
    }
    if (msg.type === "registered") {
      bridgeSupportsAcp = msg.acp === true;
      return;
    }
    if (msg.type === "agent") {
      setStatus({ agentName: typeof msg.name === "string" && msg.name ? msg.name : null });
      return;
    }
    if (typeof msg.type === "string" && msg.type.startsWith("acp:")) {
      if (
        (msg.type === "acp:probe_result" ||
          msg.type === "acp:started" ||
          msg.type === "acp:set_model_result" ||
          msg.type === "acp:prompt_result") &&
        typeof msg.id === "string"
      ) {
        const pending = pendingAcpRpcs.get(msg.id);
        if (pending) {
          pendingAcpRpcs.delete(msg.id);
          clearTimeout(pending.timer);
          pending.resolve(msg);
        }
        return;
      }
      if (
        (msg.type === "acp:update" || msg.type === "acp:permission") &&
        typeof msg.sessionId === "string"
      ) {
        for (const pending of pendingAcpRpcs.values()) {
          if (pending.sessionId === msg.sessionId) pending.touch();
        }
      }
      for (const cb of [...acpListeners]) {
        try {
          cb(msg);
        } catch {}
      }
    }
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    if (gen !== socketGen) return;
    rejectPendingAcpRpcs("Local bridge disconnected");
    socket = null;
    lastSyncPayload = "";
    if (target === active) {
      setStatus({ phase: "error", error: "bridge disconnected", activeTool: null });
      scheduleReconnect(active);
    }
  };
}

function connectWithGrant(grant: PluginMcpGrant): void {
  if (!grant.endpoint || !grant.token) return;
  const active: ConnectionTarget = {
    endpoint: grant.endpoint,
    token: grant.token,
    ...(grant.sessionId ? { sessionId: grant.sessionId } : {}),
    mode: "hosted"
  };
  if (
    target &&
    target.endpoint === active.endpoint &&
    target.token === active.token &&
    target.sessionId === active.sessionId &&
    (status.phase === "connected" || status.phase === "connecting")
  ) {
    return;
  }
  openSocket(active);
}

function scheduleLocalRetry(): void {
  if (reconnectTimer !== null) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (localEnabled() && !target) void connectLocal();
  }, 2000);
}

function isUnreachableError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("load failed") ||
    msg.includes("networkerror") ||
    msg.includes("econnrefused")
  );
}

async function connectLocal(): Promise<void> {
  setStatus({ phase: "connecting", mode: "local", endpoint: LOCAL_ENDPOINT, error: undefined });
  try {
    const res = await fetch(`http://${LOCAL_ENDPOINT}/api/pair`, { method: "POST" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { endpoint?: string; token?: string; acp?: boolean };
    if (!localEnabled()) {
      target = null;
      setStatus({ phase: "off", mode: "off", endpoint: undefined, error: undefined });
      return;
    }
    if (!data.token) throw new Error("bridge did not return a token");
    const active: ConnectionTarget = {
      endpoint: data.endpoint || LOCAL_ENDPOINT,
      token: data.token,
      mode: "local"
    };
    openSocket(active);
    bridgeSupportsAcp = data.acp === true;
  } catch (err) {
    target = null;
    setStatus({
      phase: "error",
      mode: "local",
      endpoint: LOCAL_ENDPOINT,
      error: isUnreachableError(err) ? "bridge_unreachable" : err instanceof Error ? err.message : String(err)
    });
    if (localEnabled()) scheduleLocalRetry();
  }
}

export async function enableMcpLiveLink(ctx: PluginHostContext): Promise<void> {
  latestContext = ctx;
  suppressedGrantKey = "";
  const grant = ctx.mcpBootstrap?.getGrant?.();
  if (grant) {
    connectWithGrant(grant);
    return;
  }
  setLocalEnabled(true);
  await connectLocal();
}

export function disableMcpLiveLink(): void {
  const grant = latestContext?.mcpBootstrap?.getGrant?.() ?? null;
  suppressedGrantKey = grant ? grantKey(grant) : "";
  setLocalEnabled(false);
  target = null;
  closeSocket();
  clearAllExternalPresence();
  setStatus({ phase: "off", mode: "off", endpoint: undefined, error: undefined, activeTool: null, agentName: null });
}

export function detachMcpBridge(): void {
  target = null;
  closeSocket();
  clearAllExternalPresence();
  latestContext = null;
  if (status.phase !== "off") {
    setStatus({ phase: "off", mode: "off", endpoint: undefined, error: undefined, activeTool: null, agentName: null });
  }
}

export function attachMcpBridge(ctx: PluginHostContext): () => void {
  latestContext = ctx;
  const unsub = ctx.mcpBootstrap?.subscribeGrant?.((grant) => {
    if (grant) {
      suppressedGrantKey = "";
      connectWithGrant(grant);
    }
  });
  const grant = ctx.mcpBootstrap?.getGrant?.();
  if (grant && grantKey(grant) !== suppressedGrantKey) {
    connectWithGrant(grant);
  } else if (!grant && localEnabled() && !target) {
    void connectLocal();
  }
  syncMcpBridgeSelection(ctx);
  return () => {
    unsub?.();
  };
}
export function subscribeBridgeAcp(cb: (msg: Record<string, unknown>) => void): () => void {
  acpListeners.add(cb);
  return () => {
    acpListeners.delete(cb);
  };
}

export function sendBridgeAcp(payload: Record<string, unknown>): boolean {
  if (payload.type === "acp:permission_reply" && typeof payload.sessionId === "string") {
    for (const pending of pendingAcpRpcs.values()) {
      if (pending.sessionId === payload.sessionId) pending.touch();
    }
  }
  return sendJson(payload);
}

export async function ensureMcpBridgeConnected(
  ctx: PluginHostContext,
  timeoutMs = 4000
): Promise<{ ok: boolean; error?: string }> {
  latestContext = ctx;
  if (socket && socket.readyState === 1 && status.phase === "connected") {
    return bridgeSupportsAcp === false ? { ok: false, error: "bridge_outdated" } : { ok: true };
  }
  await enableMcpLiveLink(ctx);
  if (socket && socket.readyState === 1 && status.phase === "connected") {
    return bridgeSupportsAcp === false ? { ok: false, error: "bridge_outdated" } : { ok: true };
  }
  if (status.phase === "error") {
    return { ok: false, error: status.error ?? "bridge_unreachable" };
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (res: { ok: boolean; error?: string }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsub();
      resolve(res);
    };
    const unsub = subscribeMcpBridgeStatus((next) => {
      if (next.phase === "connected") {
        finish(bridgeSupportsAcp === false ? { ok: false, error: "bridge_outdated" } : { ok: true });
      } else if (next.phase === "error") {
        finish({ ok: false, error: next.error ?? "bridge_unreachable" });
      }
    });
    const timer = setTimeout(() => {
      finish({ ok: false, error: status.error ?? "bridge_unreachable" });
    }, timeoutMs);
  });
}

export function requestBridgeAcp(
  type: "acp:probe" | "acp:start" | "acp:set_model" | "acp:prompt",
  payload: Record<string, unknown>,
  timeoutMs = 30000
): Promise<Record<string, unknown>> {
  if (!socket || socket.readyState !== 1) {
    return Promise.reject(new Error("bridge_unreachable"));
  }
  if (bridgeSupportsAcp === false) {
    return Promise.reject(new Error("bridge_outdated"));
  }
  const id = `acp_rpc_${nextAcpRpcId++}`;
  const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : undefined;
  return new Promise((resolve, reject) => {
    const armTimer = () =>
      setTimeout(() => {
        pendingAcpRpcs.delete(id);
        reject(new Error(`ACP request timed out (${type})`));
      }, timeoutMs);
    const entry: PendingAcpRpc = {
      resolve,
      reject,
      timer: armTimer(),
      sessionId,
      touch: () => {
        clearTimeout(entry.timer);
        entry.timer = armTimer();
      }
    };
    pendingAcpRpcs.set(id, entry);
    const sent = sendJson({ ...payload, type, id });
    if (!sent) {
      clearTimeout(entry.timer);
      pendingAcpRpcs.delete(id);
      reject(new Error("bridge_unreachable"));
    }
  });
}

function findCursorHostFrame(
  roots: readonly { id: string; type?: string; name?: string; width?: number; children?: unknown[] }[],
  targetId: string
): { id: string; name?: string } | null {
  type NodeLike = { id: string; type?: string; name?: string; width?: number; children?: unknown[] };
  const findPath = (list: readonly NodeLike[], trail: NodeLike[]): NodeLike[] | null => {
    for (const node of list) {
      const nextTrail = [...trail, node];
      if (node.id === targetId) return nextTrail;
      if (Array.isArray(node.children)) {
        const hit = findPath(node.children as NodeLike[], nextTrail);
        if (hit) return hit;
      }
    }
    return null;
  };
  const chain = findPath(roots, []);
  if (!chain || chain.length === 0) return null;
  const top = chain[0];
  if (chain.length >= 2 && (top.width ?? 0) > 800 && chain[1].type === "frame") {
    return chain[1];
  }
  return top;
}

function enqueueToolCall(ctx: PluginHostContext, msg: IncomingMessage): void {
  const id = msg.id as string;
  const tool = msg.tool as string;
  const args = msg.args && typeof msg.args === "object" ? msg.args : {};
  const agent = typeof msg.agent === "string" && msg.agent ? msg.agent : undefined;
  const task = async () => {
    const runtime = getAgentRuntime(getFileId());
    runtime.setHost(ctx);
    const trackPresence =
      tool === "edit_canvas" ||
      tool === "import_svg" ||
      tool === "write_code_component" ||
      tool === "read_code_component" ||
      tool === "inspect_node" ||
      tool === "capture_preview" ||
      tool === "check_design";
    let presenceKey: string | null = null;
    const publishTargetPresence = () => {
      if (!trackPresence) return;
      const page = getActivePage(ctx.docRef.current);
      const targetId = extractMcpTargetId(args);
      const rawEl = targetId ? findElementById(page.children ?? [], targetId) : null;
      const hostEl = targetId ? findCursorHostFrame(page.children ?? [], targetId) : null;
      const displayEl = (hostEl ? findElementById(page.children ?? [], hostEl.id) : null) ?? rawEl;
      const box = displayEl ? elementWorldAABB(displayEl, 0, 0) : null;
      if (!displayEl && !box) return;
      const key = `mcp_${displayEl?.id ?? agent ?? "global"}`;
      presenceKey = key;
      const prevTimer = externalPresenceTimers.get(key);
      if (prevTimer) {
        clearTimeout(prevTimer);
        externalPresenceTimers.delete(key);
      }
      runtime.setExternalPresence(key, {
        workerId: key,
        sessionId: "mcp",
        label: displayEl?.name || agent || status.agentName || "MCP",
        pageId: page.id,
        ...(displayEl ? { targetElementId: displayEl.id } : {}),
        ...(box ? { point: { x: box.x + box.width * 0.5, y: box.y + box.height * 0.35 } } : {}),
        status: "running",
        colorIndex: colorSlotForExternalKey(key)
      });
    };
    publishTargetPresence();
    try {
      const result = await runMcpToolCall(ctx, tool, args, agent, {
        onActiveTool: (active, agentName) => {
          setStatus({ activeTool: active, ...(agentName ? { agentName } : {}) });
        },
        onMutated: (activeCtx) => {
          syncMcpBridgeSelection(activeCtx);
        }
      });
      if (!presenceKey) publishTargetPresence();
      sendJson({ type: "result", id, result });
    } finally {
      if (presenceKey) {
        const key = presenceKey;
        const prevTimer = externalPresenceTimers.get(key);
        if (prevTimer) clearTimeout(prevTimer);
        externalPresenceTimers.set(
          key,
          setTimeout(() => {
            externalPresenceTimers.delete(key);
            runtime.setExternalPresence(key, null);
          }, EXTERNAL_PRESENCE_HOLD_MS)
        );
      }
    }
  };
  callChain = callChain.then(task, task).catch(() => {});
}
