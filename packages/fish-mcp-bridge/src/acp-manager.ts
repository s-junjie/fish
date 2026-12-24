import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { randomToken } from "./state";

export interface AcpMcpServerSpec {
  name: string;
  command: string;
  args: string[];
  env: Array<{ name: string; value: string }>;
}

export interface AcpModelOption {
  id: string;
  label: string;
}

export interface AcpStartParams {
  command: string;
  args?: string[];
  cwd?: string;
  docId?: string;
  label?: string;
  model?: string;
  owner?: object;
}

export interface AcpProbeResult {
  ok: boolean;
  resolvedPath?: string;
  agentInfo?: { name?: string; version?: string };
  models?: AcpModelOption[];
  currentModelId?: string;
  error?: string;
}

export interface AcpStartResult {
  ok: boolean;
  sessionId?: string;
  agentInfo?: { name?: string; version?: string };
  capabilities?: Record<string, unknown>;
  models?: AcpModelOption[];
  currentModelId?: string;
  error?: string;
}

export interface AcpPromptResult {
  ok: boolean;
  stopReason?: string;
  usage?: Record<string, unknown>;
  error?: string;
}

export interface AcpPermissionEvent {
  sessionId: string;
  requestId: string;
  toolCall: Record<string, unknown>;
  options: Array<{ optionId: string; name: string; kind?: string }>;
}

export interface AcpUpdateEvent {
  sessionId: string;
  update: Record<string, unknown>;
}

export interface AcpManagerOptions {
  port: number;
  bridgeEntryPath?: string;
  onUpdate?: (owner: object | undefined, event: AcpUpdateEvent) => void;
  onPermission?: (owner: object | undefined, event: AcpPermissionEvent) => void;
  onClosed?: (owner: object | undefined, sessionId: string, reason?: string) => void;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  touch: () => void;
}

interface PendingPermission {
  rpcId: string | number;
}

interface AcpSessionState {
  localId: string;
  remoteSessionId: string;
  command: string;
  label?: string;
  modelConfigId?: string;
  owner?: object;
  proc: ChildProcessWithoutNullStreams;
  nextRpcId: number;
  pendingRpc: Map<string, PendingRpc>;
  pendingPermissions: Map<string, PendingPermission>;
  stderrTail: string[];
  closed: boolean;
}

function isExecutable(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function searchPathDirs(): string[] {
  const fromEnv = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const home = os.homedir();
  const extras =
    process.platform === "win32"
      ? [path.join(home, ".local", "bin"), path.join(home, ".cargo", "bin")]
      : [
          "/opt/homebrew/bin",
          "/usr/local/bin",
          path.join(home, ".local", "bin"),
          path.join(home, ".opencode", "bin"),
          path.join(home, ".bun", "bin"),
          path.join(home, ".cargo", "bin"),
          path.join(home, ".volta", "bin"),
          path.join(home, ".npm-global", "bin"),
          "/Applications/Antigravity.app/Contents/Resources/app/bin"
        ];
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const dir of [...fromEnv, ...extras]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    merged.push(dir);
  }
  return merged;
}

function findExecutableInDirs(name: string, dirs: string[], exts: string[]): string | null {
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export function resolveCommandOnPath(command: string): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;
  if (trimmed.includes(path.sep) || (process.platform === "win32" && trimmed.includes("/"))) {
    const abs = path.resolve(trimmed);
    return isExecutable(abs) ? abs : null;
  }
  const dirs = searchPathDirs();
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [""];
  if (trimmed === "opencode") {
    const v2 = findExecutableInDirs("opencode2", dirs, exts);
    if (v2) return v2;
  }
  return findExecutableInDirs(trimmed, dirs, exts);
}

function resolveSessionCwd(rawCwd?: string): string {
  const trimmed = rawCwd?.trim();
  if (trimmed) {
    const resolved = path.resolve(trimmed);
    try {
      if (fs.statSync(resolved).isDirectory()) return resolved;
      const parent = path.dirname(resolved);
      if (fs.statSync(parent).isDirectory()) return parent;
    } catch {}
  }
  return os.homedir();
}

function buildFishMcpServer(port: number, docId?: string, bridgeEntryPath?: string): AcpMcpServerSpec[] {
  const entry = bridgeEntryPath ?? process.argv[1];
  if (!entry || !fs.existsSync(entry)) return [];
  const env: Array<{ name: string; value: string }> = [{ name: "FISH_MCP_PORT", value: String(port) }];
  if (docId) env.push({ name: "FISH_MCP_DEFAULT_DOC_ID", value: docId });
  return [
    {
      name: "fish",
      command: process.execPath,
      args: [entry, "--port", String(port)],
      env
    }
  ];
}

function extractAcpModels(created: Record<string, unknown>): {
  models: AcpModelOption[];
  currentModelId?: string;
  modelConfigId?: string;
} {
  const models: AcpModelOption[] = [];
  const seen = new Set<string>();
  let currentModelId: string | undefined;
  let modelConfigId: string | undefined;

  const add = (id: unknown, label: unknown) => {
    if (typeof id !== "string" || !id.trim() || seen.has(id)) return;
    seen.add(id);
    const name = typeof label === "string" && label.trim() ? label.trim() : id;
    models.push({ id, label: name });
  };

  if (Array.isArray(created.configOptions)) {
    const modelOpt = created.configOptions.find((opt) => {
      if (!opt || typeof opt !== "object") return false;
      const rec = opt as { id?: unknown; category?: unknown };
      return rec.category === "model" || rec.id === "model";
    }) as
      | {
          id?: unknown;
          currentValue?: unknown;
          options?: Array<{ value?: unknown; name?: unknown; options?: Array<{ value?: unknown; name?: unknown }> }>;
        }
      | undefined;
    if (modelOpt) {
      if (typeof modelOpt.id === "string" && modelOpt.id) modelConfigId = modelOpt.id;
      if (typeof modelOpt.currentValue === "string" && modelOpt.currentValue) currentModelId = modelOpt.currentValue;
      if (Array.isArray(modelOpt.options)) {
        for (const item of modelOpt.options) {
          if (Array.isArray(item?.options)) {
            for (const sub of item.options) add(sub?.value, sub?.name);
          } else {
            add(item?.value, item?.name);
          }
        }
      }
    }
  }

  if (created.models && typeof created.models === "object") {
    const rec = created.models as {
      currentModelId?: unknown;
      availableModels?: Array<{ modelId?: unknown; name?: unknown }>;
    };
    if (!currentModelId && typeof rec.currentModelId === "string" && rec.currentModelId) {
      currentModelId = rec.currentModelId;
    }
    if (Array.isArray(rec.availableModels)) {
      for (const item of rec.availableModels) add(item?.modelId, item?.name);
    }
  }

  return { models, ...(currentModelId ? { currentModelId } : {}), ...(modelConfigId ? { modelConfigId } : {}) };
}

function formatRpcError(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { message?: unknown; code?: unknown };
    if (typeof rec.message === "string" && rec.message) return rec.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function createAcpManager(options: AcpManagerOptions) {
  const sessions = new Map<string, AcpSessionState>();

  const sendLine = (session: AcpSessionState, payload: Record<string, unknown>): void => {
    if (session.closed || !session.proc.stdin.writable) {
      throw new Error("ACP process is closed");
    }
    session.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  };

  const callRpc = (
    session: AcpSessionState,
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<Record<string, unknown>> => {
    const id = String(session.nextRpcId++);
    return new Promise((resolve, reject) => {
      const armTimer = () =>
        setTimeout(() => {
          session.pendingRpc.delete(id);
          reject(new Error(`ACP request "${method}" timed out`));
        }, timeoutMs);
      const entry: PendingRpc = {
        resolve: (val) => resolve((val ?? {}) as Record<string, unknown>),
        reject,
        timer: armTimer(),
        touch: () => {
          clearTimeout(entry.timer);
          entry.timer = armTimer();
        }
      };
      session.pendingRpc.set(id, entry);
      try {
        sendLine(session, { jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(entry.timer);
        session.pendingRpc.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  };

  const touchSessionRpcs = (session: AcpSessionState): void => {
    for (const pending of session.pendingRpc.values()) {
      pending.touch();
    }
  };

  const cleanupSession = (session: AcpSessionState, reason?: string): void => {
    if (session.closed) return;
    session.closed = true;
    sessions.delete(session.localId);
    const tail = session.stderrTail.join("\n").trim();
    const base = reason || "ACP process closed";
    const msg = tail ? `${base}: ${tail.slice(-300)}` : base;
    for (const [, pending] of session.pendingRpc) {
      clearTimeout(pending.timer);
      pending.reject(new Error(msg));
    }
    session.pendingRpc.clear();
    session.pendingPermissions.clear();
    try {
      session.proc.kill();
    } catch {}
    options.onClosed?.(session.owner, session.localId, reason);
  };

  const spawnSession = (
    command: string,
    args: string[],
    cwd: string,
    owner?: object,
    label?: string
  ): AcpSessionState => {
    const proc = spawn(command, args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        PATH: searchPathDirs().join(path.delimiter)
      }
    });
    const localId = `acp_${randomToken().slice(0, 10)}`;
    const session: AcpSessionState = {
      localId,
      remoteSessionId: "",
      command,
      label,
      owner,
      proc,
      nextRpcId: 1,
      pendingRpc: new Map(),
      pendingPermissions: new Map(),
      stderrTail: [],
      closed: false
    };
    sessions.set(localId, session);

    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        session.stderrTail.push(trimmed);
        if (session.stderrTail.length > 20) session.stderrTail.shift();
      }
    });

    const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      const hasMethod = typeof msg.method === "string";
      const hasId = msg.id !== undefined && msg.id !== null;

      if (!hasMethod && hasId) {
        const key = String(msg.id);
        const pending = session.pendingRpc.get(key);
        if (!pending) return;
        session.pendingRpc.delete(key);
        clearTimeout(pending.timer);
        if (msg.error) pending.reject(new Error(formatRpcError(msg.error)));
        else pending.resolve(msg.result);
        return;
      }

      if (hasMethod && !hasId) {
        if (msg.method === "session/update") {
          touchSessionRpcs(session);
          const params = (msg.params ?? {}) as { update?: Record<string, unknown> };
          if (params.update && typeof params.update === "object") {
            options.onUpdate?.(session.owner, {
              sessionId: session.localId,
              update: params.update
            });
          }
        }
        return;
      }

      if (hasMethod && hasId) {
        const rpcId = msg.id as string | number;
        if (msg.method === "session/request_permission") {
          touchSessionRpcs(session);
          const params = (msg.params ?? {}) as {
            toolCall?: Record<string, unknown>;
            options?: Array<{ optionId?: unknown; name?: unknown; kind?: unknown }>;
          };
          const requestId = `perm_${randomToken().slice(0, 8)}`;
          session.pendingPermissions.set(requestId, { rpcId });
          const opts = Array.isArray(params.options)
            ? params.options
                .filter((o) => typeof o?.optionId === "string" && typeof o?.name === "string")
                .map((o) => ({
                  optionId: o.optionId as string,
                  name: o.name as string,
                  ...(typeof o.kind === "string" ? { kind: o.kind } : {})
                }))
            : [];
          options.onPermission?.(session.owner, {
            sessionId: session.localId,
            requestId,
            toolCall: params.toolCall && typeof params.toolCall === "object" ? params.toolCall : {},
            options: opts
          });
          return;
        }
        try {
          sendLine(session, {
            jsonrpc: "2.0",
            id: rpcId,
            error: { code: -32601, message: `Unsupported client method: ${String(msg.method)}` }
          });
        } catch {}
      }
    });

    proc.on("error", (err) => {
      cleanupSession(session, err.message);
    });
    proc.on("exit", (code, signal) => {
      const reason =
        code === 0 ? "ACP process exited" : `ACP process exited (${signal ?? `code ${code ?? "?"}`})`;
      cleanupSession(session, reason);
    });
    return session;
  };

  const applyModelOnSession = async (session: AcpSessionState, modelId: string): Promise<void> => {
    if (session.modelConfigId) {
      try {
        await callRpc(
          session,
          "session/set_config_option",
          { sessionId: session.remoteSessionId, configId: session.modelConfigId, value: modelId },
          10000
        );
        return;
      } catch {}
    }
    await callRpc(
      session,
      "session/set_model",
      { sessionId: session.remoteSessionId, modelId },
      10000
    );
  };

  const probe = async (command: string, args: string[] = []): Promise<AcpProbeResult> => {
    const trimmed = command.trim();
    if (!trimmed) return { ok: false, error: "Command is empty" };
    const resolved = resolveCommandOnPath(trimmed);
    if (!resolved) {
      return { ok: false, error: `Command not found on PATH: ${trimmed}` };
    }
    const session = spawnSession(resolved, args, os.homedir());
    try {
      const init = await callRpc(
        session,
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: "fish", version: "0.3.0" }
        },
        15000
      );
      const agentInfo =
        init.agentInfo && typeof init.agentInfo === "object"
          ? (init.agentInfo as { name?: string; version?: string })
          : undefined;
      let discovered: ReturnType<typeof extractAcpModels> = { models: [] };
      try {
        const created = await callRpc(
          session,
          "session/new",
          { cwd: os.homedir(), mcpServers: [] },
          10000
        );
        discovered = extractAcpModels(created);
      } catch {}
      cleanupSession(session, "probe complete");
      return {
        ok: true,
        resolvedPath: resolved,
        ...(agentInfo ? { agentInfo } : {}),
        ...(discovered.models.length > 0 ? { models: discovered.models } : {}),
        ...(discovered.currentModelId ? { currentModelId: discovered.currentModelId } : {})
      };
    } catch (err) {
      cleanupSession(session, "probe failed");
      return {
        ok: false,
        resolvedPath: resolved,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  };

  const start = async (params: AcpStartParams): Promise<AcpStartResult> => {
    const trimmed = params.command.trim();
    if (!trimmed) return { ok: false, error: "Missing ACP command" };
    const resolved = resolveCommandOnPath(trimmed);
    if (!resolved) {
      return { ok: false, error: `Command not found on PATH: ${trimmed}` };
    }
    const args = Array.isArray(params.args) ? params.args.filter((a) => typeof a === "string") : [];
    const cwd = resolveSessionCwd(params.cwd);
    const session = spawnSession(resolved, args, cwd, params.owner, params.label);
    try {
      const init = await callRpc(
        session,
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: "fish", version: "0.3.0" }
        },
        20000
      );
      const mcpServers = buildFishMcpServer(options.port, params.docId, options.bridgeEntryPath);
      const created = await callRpc(
        session,
        "session/new",
        {
          cwd,
          mcpServers
        },
        30000
      );
      const remoteSessionId = typeof created.sessionId === "string" ? created.sessionId : "";
      if (!remoteSessionId) {
        throw new Error("ACP agent did not return a sessionId");
      }
      session.remoteSessionId = remoteSessionId;
      const discovered = extractAcpModels(created);
      if (discovered.modelConfigId) session.modelConfigId = discovered.modelConfigId;
      const desiredModel = params.model?.trim();
      if (desiredModel && desiredModel !== "acp" && desiredModel !== discovered.currentModelId) {
        try {
          await applyModelOnSession(session, desiredModel);
        } catch {}
      }
      const agentInfo =
        init.agentInfo && typeof init.agentInfo === "object"
          ? (init.agentInfo as { name?: string; version?: string })
          : undefined;
      const capabilities =
        init.agentCapabilities && typeof init.agentCapabilities === "object"
          ? (init.agentCapabilities as Record<string, unknown>)
          : undefined;
      return {
        ok: true,
        sessionId: session.localId,
        ...(agentInfo ? { agentInfo } : {}),
        ...(capabilities ? { capabilities } : {}),
        ...(discovered.models.length > 0 ? { models: discovered.models } : {}),
        ...(discovered.currentModelId ? { currentModelId: discovered.currentModelId } : {})
      };
    } catch (err) {
      cleanupSession(session, "start failed");
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const setModel = async (sessionId: string, modelId: string): Promise<{ ok: boolean; error?: string }> => {
    const session = sessions.get(sessionId);
    if (!session || session.closed || !session.remoteSessionId) {
      return { ok: false, error: "ACP session is not active" };
    }
    try {
      await applyModelOnSession(session, modelId);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const prompt = async (
    sessionId: string,
    promptBlocks: Array<Record<string, unknown>>
  ): Promise<AcpPromptResult> => {
    const session = sessions.get(sessionId);
    if (!session || session.closed || !session.remoteSessionId) {
      return { ok: false, error: "ACP session is not active" };
    }
    try {
      const res = await callRpc(
        session,
        "session/prompt",
        {
          sessionId: session.remoteSessionId,
          prompt: promptBlocks
        },
        10 * 60 * 1000
      );
      const stopReason = typeof res.stopReason === "string" ? res.stopReason : "end_turn";
      const usage = res.usage && typeof res.usage === "object" ? (res.usage as Record<string, unknown>) : undefined;
      return { ok: true, stopReason, ...(usage ? { usage } : {}) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  const respondPermission = (sessionId: string, requestId: string, optionId?: string | null): boolean => {
    const session = sessions.get(sessionId);
    if (!session || session.closed) return false;
    const pending = session.pendingPermissions.get(requestId);
    if (!pending) return false;
    session.pendingPermissions.delete(requestId);
    touchSessionRpcs(session);
    const outcome = optionId
      ? { outcome: "selected", optionId }
      : { outcome: "cancelled" };
    try {
      sendLine(session, {
        jsonrpc: "2.0",
        id: pending.rpcId,
        result: { outcome }
      });
      return true;
    } catch {
      return false;
    }
  };

  const cancel = (sessionId: string): boolean => {
    const session = sessions.get(sessionId);
    if (!session || session.closed || !session.remoteSessionId) return false;
    for (const [reqId] of [...session.pendingPermissions]) {
      respondPermission(sessionId, reqId, null);
    }
    try {
      sendLine(session, {
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId: session.remoteSessionId }
      });
      return true;
    } catch {
      return false;
    }
  };

  const closeSession = (sessionId: string): void => {
    const session = sessions.get(sessionId);
    if (session) cleanupSession(session, "closed by client");
  };

  const closeOwner = (owner: object): void => {
    for (const session of [...sessions.values()]) {
      if (session.owner === owner) cleanupSession(session, "client disconnected");
    }
  };

  const closeAll = (): void => {
    for (const session of [...sessions.values()]) {
      cleanupSession(session, "hub shutting down");
    }
  };

  return {
    probe,
    start,
    setModel,
    prompt,
    respondPermission,
    cancel,
    closeSession,
    closeOwner,
    closeAll
  };
}
