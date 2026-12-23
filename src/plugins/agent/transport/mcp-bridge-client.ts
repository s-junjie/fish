import type { PluginHostContext, PluginMcpGrant } from "../../../core/plugins/plugin-contract";
import { getActivePage, getFileId } from "../../_host";
import { AGENT_TOOLS } from "../engine/tools";
import { AGENT_SYSTEM_PROMPT } from "../engine/prompts";
import { runMcpToolCall, type ToolCallResult } from "./mcp-tool-runner";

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

let status: McpBridgeStatus = { phase: "off", mode: "off", activeTool: null, agentName: null };
const listeners = new Set<(next: McpBridgeStatus) => void>();
let latestContext: PluginHostContext | null = null;
let socket: WebSocket | null = null;
let socketGen = 0;
let target: ConnectionTarget | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastSyncPayload = "";
let suppressedGrantKey = "";
let callChain: Promise<void> = Promise.resolve();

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
    instructions: AGENT_SYSTEM_PROMPT,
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
    let msg: IncomingMessage;
    try {
      msg = JSON.parse(String(event.data)) as IncomingMessage;
    } catch {
      return;
    }
    if (msg.type === "call" && typeof msg.id === "string" && typeof msg.tool === "string") {
      enqueueToolCall(latestContext ?? ctx, msg);
      return;
    }
    if (msg.type === "agent") {
      setStatus({ agentName: typeof msg.name === "string" && msg.name ? msg.name : null });
    }
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    if (gen !== socketGen) return;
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
    const data = (await res.json()) as { endpoint?: string; token?: string };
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
  setStatus({ phase: "off", mode: "off", endpoint: undefined, error: undefined, activeTool: null, agentName: null });
}

export function detachMcpBridge(): void {
  target = null;
  closeSocket();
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
function enqueueToolCall(ctx: PluginHostContext, msg: IncomingMessage): void {
  const id = msg.id as string;
  const tool = msg.tool as string;
  const args = msg.args && typeof msg.args === "object" ? msg.args : {};
  const agent = typeof msg.agent === "string" && msg.agent ? msg.agent : undefined;
  const task = async () => {
    const result = await runMcpToolCall(ctx, tool, args, agent, {
      onActiveTool: (active, agentName) => {
        setStatus({ activeTool: active, ...(agentName ? { agentName } : {}) });
      },
      onMutated: (activeCtx) => {
        syncMcpBridgeSelection(activeCtx);
      }
    });
    sendJson({ type: "result", id, result });
  };
  callChain = callChain.then(task, task).catch(() => {});
}
