import { spawn } from "node:child_process";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { createAcpManager } from "./acp-manager";
import { ensureFileHosted, readHostedHtml, writeHostedHtml } from "./file-host";
import { localCatalogJson, localPluginFile } from "./plugins";
import { clearState, DEFAULT_PORT, randomToken, writeState } from "./state";
import { acceptWebSocket, type WsConn } from "./ws";

export interface BridgeToolDef {
  name: string;
  description?: string;
  parameters?: unknown;
  inputSchema?: unknown;
}

export interface ToolCallDocumentInfo {
  id: string;
  name?: string;
  filePath?: string;
  attached: boolean;
}

export interface ToolCallResult {
  ok: boolean;
  output: string;
  images?: string[];
  mutating?: boolean;
  document?: ToolCallDocumentInfo;
}

export interface HubDoc {
  id: string;
  fileId: string;
  filePath?: string;
  docName?: string;
  activePageId?: string;
  selectedIds: string[];
  focusedAt: number;
  connected: boolean;
  hosted?: boolean;
}

interface HostedDoc {
  sessionId: string;
  filePath: string;
  token: string;
  createdAt: number;
}

interface ConnState {
  ws: WsConn;
  docId?: string;
}

interface PendingCall {
  resolve: (result: ToolCallResult) => void;
  timer: ReturnType<typeof setTimeout>;
  docId: string;
}

export interface HubOptions {
  port?: number;
  openBrowser?: (url: string) => void;
  bridgeEntryPath?: string;
}

export interface HubHandle {
  port: number;
  token: string;
  close: () => Promise<void>;
}

const ORIGIN_LOCAL = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i;

function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin === "null") return true;
  return ORIGIN_LOCAL.test(origin);
}

function openBrowserDefault(url: string): void {
  if (process.env.FISH_MCP_NO_OPEN) return;
  const cmd = process.env.FISH_MCP_OPEN_CMD;
  try {
    if (cmd) {
      spawn(cmd, [url], { detached: true, stdio: "ignore" }).unref();
      return;
    }
    const platform = process.platform;
    if (platform === "darwin") spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    else if (platform === "win32")
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    else spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
  } catch {}
}

function readBody(req: IncomingMessage, limit = 256 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > limit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

export async function startHub(options: HubOptions = {}): Promise<HubHandle> {
  const port = options.port ?? DEFAULT_PORT;
  const hubToken = randomToken();
  const validTokens = new Set<string>([hubToken]);
  const docs = new Map<string, HubDoc>();
  const hosted = new Map<string, HostedDoc>();
  const conns = new Map<WsConn, ConnState>();
  const docConns = new Map<string, ConnState>();
  const pending = new Map<string, PendingCall>();
  const openBrowser = options.openBrowser ?? openBrowserDefault;
  const sendToOwner = (owner: object | undefined, msg: Record<string, unknown>) => {
    const conn = owner as ConnState | undefined;
    if (conn && conn.ws.isOpen()) conn.ws.send(JSON.stringify(msg));
  };
  const acp = createAcpManager({
    port,
    bridgeEntryPath: options.bridgeEntryPath,
    onUpdate: (owner, event) => sendToOwner(owner, { type: "acp:update", ...event }),
    onPermission: (owner, event) => sendToOwner(owner, { type: "acp:permission", ...event }),
    onClosed: (owner, sessionId, reason) => sendToOwner(owner, { type: "acp:closed", sessionId, ...(reason ? { reason } : {}) })
  });
  let instructions: string | undefined;
  let tools: unknown[] | undefined;
  let lastActivity = Date.now();
  let nextCallId = 1;

  const touch = () => {
    lastActivity = Date.now();
  };

  const announceAgent = (name: string | undefined, docId?: string): void => {
    if (!name) return;
    const targets = docId ? [docConns.get(docId)] : [...conns.keys()].map((ws) => conns.get(ws));
    for (const conn of targets) {
      if (conn && conn.ws.isOpen()) conn.ws.send(JSON.stringify({ type: "agent", name }));
    }
  };

  const docsList = (): HubDoc[] =>
    [...docs.values()]
      .map((doc) => ({ ...doc, selectedIds: [...doc.selectedIds] }))
      .sort((a, b) => b.focusedAt - a.focusedAt);

  const handleRegister = (conn: ConnState, payload: Record<string, unknown>) => {
    const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : undefined;
    const hostedDoc = sessionId ? hosted.get(sessionId) : undefined;
    const requestedId =
      (hostedDoc ? hostedDoc.sessionId : undefined) ||
      (typeof payload.clientId === "string" && payload.clientId) ||
      `doc_${randomToken().slice(0, 8)}`;
    const docId = requestedId;
    const existing = docs.get(docId);
    const now = Date.now();
    const doc: HubDoc = {
      id: docId,
      fileId: typeof payload.fileId === "string" && payload.fileId ? payload.fileId : existing?.fileId ?? docId,
      filePath:
        hostedDoc?.filePath ??
        (typeof payload.filePath === "string" && payload.filePath ? payload.filePath : existing?.filePath),
      docName:
        typeof payload.docName === "string" && payload.docName
          ? payload.docName
          : existing?.docName ?? (hostedDoc ? path.basename(hostedDoc.filePath) : undefined),
      activePageId:
        typeof payload.activePageId === "string" ? payload.activePageId : existing?.activePageId,
      selectedIds: Array.isArray(payload.selectedIds)
        ? payload.selectedIds.filter((x): x is string => typeof x === "string")
        : existing?.selectedIds ?? [],
      focusedAt: now,
      connected: true,
      ...(hostedDoc || existing?.hosted ? { hosted: true } : {})
    };
    const prevConn = docConns.get(docId);
    if (prevConn && prevConn !== conn) {
      prevConn.docId = undefined;
      try {
        prevConn.ws.close();
      } catch {}
    }
    conn.docId = docId;
    docConns.set(docId, conn);
    docs.set(docId, doc);
    if (typeof payload.instructions === "string" && payload.instructions.trim()) {
      instructions = payload.instructions;
    }
    if (Array.isArray(payload.tools) && payload.tools.length > 0) {
      tools = payload.tools;
    }
    conn.ws.send(JSON.stringify({ type: "registered", docId, acp: true }));
    touch();
  };

  const handleUpdate = (conn: ConnState, payload: Record<string, unknown>) => {
    if (!conn.docId) return;
    const doc = docs.get(conn.docId);
    if (!doc) return;
    if (typeof payload.fileId === "string" && payload.fileId) doc.fileId = payload.fileId;
    if (typeof payload.filePath === "string" && payload.filePath) doc.filePath = payload.filePath;
    if (typeof payload.docName === "string" && payload.docName) doc.docName = payload.docName;
    if (typeof payload.activePageId === "string") doc.activePageId = payload.activePageId;
    if (Array.isArray(payload.selectedIds)) {
      doc.selectedIds = payload.selectedIds.filter((x): x is string => typeof x === "string");
    }
    doc.focusedAt = typeof payload.focusedAt === "number" ? payload.focusedAt : Date.now();
    touch();
  };

  const handleResult = (payload: Record<string, unknown>) => {
    const id = typeof payload.id === "string" ? payload.id : "";
    const call = pending.get(id);
    if (!call) return;
    pending.delete(id);
    clearTimeout(call.timer);
    const raw = (payload.result ?? {}) as Record<string, unknown>;
    const result: ToolCallResult = {
      ok: Boolean(raw.ok),
      output: typeof raw.output === "string" ? raw.output : JSON.stringify(raw.output ?? null),
      ...(Array.isArray(raw.images)
        ? { images: raw.images.filter((x): x is string => typeof x === "string") }
        : {}),
      ...(typeof raw.mutating === "boolean" ? { mutating: raw.mutating } : {})
    };
    call.resolve(result);
  };

  const cleanupConn = (conn: ConnState) => {
    acp.closeOwner(conn);
    conns.delete(conn.ws);
    const docId = conn.docId;
    if (!docId) return;
    if (docConns.get(docId) === conn) docConns.delete(docId);
    const doc = docs.get(docId);
    if (doc) {
      doc.connected = false;
      if (!doc.hosted) docs.delete(docId);
    }
    for (const [id, call] of pending) {
      if (call.docId !== docId) continue;
      clearTimeout(call.timer);
      pending.delete(id);
      call.resolve({
        ok: false,
        output: JSON.stringify({
          ok: false,
          error: "The FISH document disconnected during the tool call.",
          hint: "Ask the user to reopen the document or enable the MCP Server again, then retry."
        })
      });
    }
  };

  const callTool = (
    docId: string | undefined,
    tool: string,
    args: Record<string, unknown>,
    agent?: string
  ): Promise<ToolCallResult> => {
    touch();
    let doc = docId ? docs.get(docId) : undefined;
    if (docId && !doc) {
      return Promise.resolve({
        ok: false,
        output: JSON.stringify({
          ok: false,
          error: `Attached FISH document "${docId}" is no longer available.`,
          hint: "Call list_open_documents and attach_document again."
        })
      });
    }
    if (!doc) {
      const sorted = docsList();
      const connected = sorted.filter((item) => item.connected);
      if (connected.length > 1) {
        return Promise.resolve({
          ok: false,
          output: JSON.stringify({
            ok: false,
            error: "Multiple FISH documents are connected; call attach_document first.",
            hint: "Call list_open_documents to inspect open documents, then call attach_document({ document }) to bind this session.",
            documents: connected
          })
        });
      }
      doc = connected[0] ?? sorted[0];
    }
    if (!doc) {
      return Promise.resolve({
        ok: false,
        output: JSON.stringify({
          ok: false,
          error: "No FISH document is connected to the bridge.",
          hint: "Open a .fish.html document, enable the MCP Server, or run `fish-mcp-bridge open <file>`."
        })
      });
    }
    if (!doc.connected) {
      return Promise.resolve({
        ok: false,
        output: JSON.stringify({
          ok: false,
          error: `FISH document "${doc.docName ?? doc.fileId}" is not connected yet.`,
          hint: "Ask the user to open the document and click Allow in FISH (or enable the MCP Server in Agent settings).",
          document: doc
        })
      });
    }
    const conn = docConns.get(doc.id);
    if (!conn || !conn.ws.isOpen()) {
      return Promise.resolve({
        ok: false,
        output: JSON.stringify({ ok: false, error: "FISH document connection is closed." })
      });
    }
    const docInfo: ToolCallDocumentInfo = {
      id: doc.id,
      ...(doc.docName ?? doc.fileId ? { name: doc.docName ?? doc.fileId } : {}),
      ...(doc.filePath ? { filePath: doc.filePath } : {}),
      attached: Boolean(docId)
    };
    const id = `call_${nextCallId++}`;
    if (agent) announceAgent(agent, doc.id);
    return new Promise<ToolCallResult>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({
          ok: false,
          output: JSON.stringify({
            ok: false,
            error: `Tool "${tool}" timed out waiting for FISH.`,
            hint: "The document may be busy or blocked by a drag gesture; retry.",
            document: docInfo
          }),
          document: docInfo
        });
      }, 180000);
      pending.set(id, {
        resolve: (result) => resolve({ ...result, document: result.document ?? docInfo }),
        timer,
        docId: doc.id
      });
      conn.ws.send(JSON.stringify({ type: "call", id, tool, args, ...(agent ? { agent } : {}) }));
    });
  };

  const openHosted = async (rawPath: string) => {
    const { filePath, created } = await ensureFileHosted(rawPath);
    const sessionId = randomToken().slice(0, 12);
    const token = randomToken();
    validTokens.add(token);
    const now = Date.now();
    hosted.set(sessionId, { sessionId, filePath, token, createdAt: now });
    docs.set(sessionId, {
      id: sessionId,
      fileId: `hosted_${sessionId}`,
      filePath,
      docName: path.basename(filePath),
      selectedIds: [],
      focusedAt: now,
      connected: false,
      hosted: true
    });
    const base = `http://127.0.0.1:${port}/doc/${sessionId}/${encodeURIComponent(path.basename(filePath))}`;
    const url = `${base}?mcp=127.0.0.1:${port}&token=${encodeURIComponent(token)}`;
    openBrowser(url);
    return { ok: true, sessionId, url, filePath, created };
  };

  const tokenFromRequest = (req: IncomingMessage, url: URL): string => {
    const auth = req.headers.authorization;
    if (typeof auth === "string" && auth.toLowerCase().startsWith("bearer ")) {
      return auth.slice(7).trim();
    }
    const headerToken = req.headers["x-fish-token"];
    if (typeof headerToken === "string" && headerToken) return headerToken;
    return url.searchParams.get("token") ?? "";
  };

  const authorized = (req: IncomingMessage, url: URL): boolean => {
    const token = tokenFromRequest(req, url);
    return Boolean(token) && validTokens.has(token);
  };

  const serveHtml = async (res: ServerResponse, html: string, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(html)
    });
    res.end(html);
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    touch();
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const allowedOrigin = originAllowed(origin);
    if (allowedOrigin && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Fish-Token");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(allowedOrigin ? 204 : 403);
      res.end();
      return;
    }
    if (!allowedOrigin) {
      sendJson(res, 403, { ok: false, error: "origin not allowed" });
      return;
    }
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const pathname = url.pathname;
    try {
      if (pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, { ok: true, port, pid: process.pid, docs: docs.size, acp: true });
        return;
      }
      if (pathname === "/api/pair" && req.method === "POST") {
        const token = randomToken();
        validTokens.add(token);
        sendJson(res, 200, { ok: true, endpoint: `127.0.0.1:${port}`, port, token, acp: true });
        return;
      }
      if (pathname === "/catalog.json" && req.method === "GET") {
        const catalog = localCatalogJson();
        if (!catalog) {
          sendJson(res, 404, { error: "no local plugin catalog available" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Length": Buffer.byteLength(catalog)
        });
        res.end(catalog);
        return;
      }
      const pluginMatch = /^\/plugins\/([^/]+)\/([^/]+)\/plugin\.js$/.exec(pathname);
      if (pluginMatch && req.method === "GET") {
        const file = localPluginFile(decodeURIComponent(pluginMatch[1]), decodeURIComponent(pluginMatch[2]));
        if (!file) {
          sendJson(res, 404, { error: "plugin bundle not found" });
          return;
        }
        const bytes = fs.readFileSync(file);
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Length": bytes.length
        });
        res.end(bytes);
        return;
      }
      const saveMatch = /^\/doc\/([^/]+)\/save$/.exec(pathname);
      if (saveMatch && req.method === "POST") {
        const sessionId = decodeURIComponent(saveMatch[1]);
        const hostedDoc = hosted.get(sessionId);
        if (!hostedDoc) {
          sendJson(res, 404, { ok: false, error: "document not hosted" });
          return;
        }
        if (!authorized(req, url)) {
          sendJson(res, 403, { ok: false, error: "invalid token" });
          return;
        }
        const body = await readBody(req);
        const html = body.toString("utf8");
        if (!html.includes('id="design-doc"')) {
          sendJson(res, 400, { ok: false, error: "invalid FISH document payload" });
          return;
        }
        const bytes = await writeHostedHtml(hostedDoc.filePath, html);
        sendJson(res, 200, { ok: true, bytes });
        return;
      }
      const docMatch = /^\/doc\/([^/]+)(?:\/[^/]*)?$/.exec(pathname);
      if (docMatch && req.method === "GET") {
        const sessionId = decodeURIComponent(docMatch[1]);
        const hostedDoc = hosted.get(sessionId);
        if (!hostedDoc) {
          sendJson(res, 404, { error: "document not hosted" });
          return;
        }
        if (!authorized(req, url)) {
          await serveHtml(res, "<!doctype html><meta charset=\"utf-8\"><p>Invalid or expired token.</p>", 403);
          return;
        }
        const html = await readHostedHtml(hostedDoc.filePath);
        if (html === null) {
          await serveHtml(res, "<!doctype html><meta charset=\"utf-8\"><p>File not found.</p>", 404);
          return;
        }
        await serveHtml(res, html);
        return;
      }
      if (pathname === "/api/info" && req.method === "GET") {
        if (!authorized(req, url)) {
          sendJson(res, 403, { ok: false, error: "unauthorized" });
          return;
        }
        announceAgent(url.searchParams.get("agent") ?? undefined);
        sendJson(res, 200, { ok: true, instructions, tools: tools ?? [], docs: docsList() });
        return;
      }
      if (pathname === "/api/docs" && req.method === "GET") {
        if (!authorized(req, url)) {
          sendJson(res, 403, { ok: false, error: "unauthorized" });
          return;
        }
        announceAgent(url.searchParams.get("agent") ?? undefined);
        sendJson(res, 200, { ok: true, docs: docsList(), instructions, tools: tools ?? [] });
        return;
      }
      if (pathname === "/api/call" && req.method === "POST") {
        if (!authorized(req, url)) {
          sendJson(res, 403, { ok: false, error: "unauthorized" });
          return;
        }
        const body = JSON.parse((await readBody(req)).toString("utf8")) as Record<string, unknown>;
        const docId = typeof body.docId === "string" && body.docId ? body.docId : undefined;
        const tool = typeof body.tool === "string" ? body.tool : "";
        const args =
          body.args && typeof body.args === "object" && !Array.isArray(body.args)
            ? (body.args as Record<string, unknown>)
            : {};
        if (!tool) {
          sendJson(res, 400, { ok: false, error: "missing tool" });
          return;
        }
        const agent = typeof body.agent === "string" && body.agent ? body.agent : undefined;
        const result = await callTool(docId, tool, args, agent);
        sendJson(res, 200, result);
        return;
      }
      if (pathname === "/api/open" && req.method === "POST") {
        if (!authorized(req, url)) {
          sendJson(res, 403, { ok: false, error: "unauthorized" });
          return;
        }
        const body = JSON.parse((await readBody(req)).toString("utf8")) as { filePath?: unknown };
        if (typeof body.filePath !== "string" || !body.filePath.trim()) {
          sendJson(res, 400, { ok: false, error: "missing filePath" });
          return;
        }
        const result = await openHosted(body.filePath);
        sendJson(res, 200, result);
        return;
      }
      sendJson(res, 404, { ok: false, error: "not found" });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  };

  const server = http.createServer((req, res) => {
    void handleRequest(req, res);
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    const token = url.searchParams.get("token") ?? "";
    if (url.pathname !== "/ws" || !validTokens.has(token) || !originAllowed(origin)) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    const ws = acceptWebSocket(req, socket, head);
    if (!ws) return;
    const conn: ConnState = { ws };
    conns.set(ws, conn);
    ws.onMessage((text) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = payload.type;
      if (type === "register") handleRegister(conn, payload);
      else if (type === "update") handleUpdate(conn, payload);
      else if (type === "result") handleResult(payload);
      else if (type === "ping") ws.send(JSON.stringify({ type: "pong" }));
      else if (type === "acp:probe") {
        const id = typeof payload.id === "string" ? payload.id : "";
        const command = typeof payload.command === "string" ? payload.command : "";
        const args = Array.isArray(payload.args) ? payload.args.filter((a): a is string => typeof a === "string") : [];
        void acp.probe(command, args).then((result) => {
          if (conn.ws.isOpen()) conn.ws.send(JSON.stringify({ type: "acp:probe_result", id, ...result }));
        });
      } else if (type === "acp:start") {
        const id = typeof payload.id === "string" ? payload.id : "";
        const command = typeof payload.command === "string" ? payload.command : "";
        const args = Array.isArray(payload.args) ? payload.args.filter((a): a is string => typeof a === "string") : [];
        const doc = conn.docId ? docs.get(conn.docId) : undefined;
        const cwd = typeof payload.cwd === "string" && payload.cwd.trim() ? payload.cwd.trim() : doc?.filePath;
        const label = typeof payload.label === "string" && payload.label.trim() ? payload.label.trim() : undefined;
        const model = typeof payload.model === "string" && payload.model.trim() ? payload.model.trim() : undefined;
        void acp.start({ command, args, cwd, docId: conn.docId, label, model, owner: conn }).then((result) => {
          if (result.ok && label) announceAgent(label, conn.docId);
          if (conn.ws.isOpen()) conn.ws.send(JSON.stringify({ type: "acp:started", id, ...result }));
        });
      } else if (type === "acp:set_model") {
        const id = typeof payload.id === "string" ? payload.id : "";
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
        const modelId = typeof payload.modelId === "string" ? payload.modelId : "";
        void acp.setModel(sessionId, modelId).then((result) => {
          if (conn.ws.isOpen()) conn.ws.send(JSON.stringify({ type: "acp:set_model_result", id, sessionId, ...result }));
        });
      } else if (type === "acp:prompt") {
        const id = typeof payload.id === "string" ? payload.id : "";
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
        const prompt = Array.isArray(payload.prompt) ? (payload.prompt as Array<Record<string, unknown>>) : [];
        touch();
        void acp.prompt(sessionId, prompt).then((result) => {
          touch();
          if (conn.ws.isOpen()) conn.ws.send(JSON.stringify({ type: "acp:prompt_result", id, sessionId, ...result }));
        });
      } else if (type === "acp:permission_reply") {
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
        const requestId = typeof payload.requestId === "string" ? payload.requestId : "";
        const optionId = typeof payload.optionId === "string" ? payload.optionId : null;
        acp.respondPermission(sessionId, requestId, optionId);
      } else if (type === "acp:cancel") {
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
        acp.cancel(sessionId);
      } else if (type === "acp:close") {
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : "";
        acp.closeSession(sessionId);
      }
    });
    ws.onClose(() => cleanupConn(conn));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });
  server.on("error", () => {});

  writeState({ port, token: hubToken, pid: process.pid, startedAt: Date.now() });

  const idleTimer = setInterval(() => {
    if (docs.size > 0 || conns.size > 0) return;
    if (Date.now() - lastActivity < 15 * 60 * 1000) return;
    void close();
  }, 60 * 1000);
  idleTimer.unref();

  const close = async () => {
    clearInterval(idleTimer);
    acp.closeAll();
    clearState(port, hubToken);
    for (const conn of conns.keys()) {
      try {
        conn.close();
      } catch {}
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { port, token: hubToken, close };
}
