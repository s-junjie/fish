import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import defaults from "./defaults.json";
import { ensureHub, hubCall, hubInfo } from "./hub-client";
import type { BridgeToolDef, HubDoc, ToolCallResult } from "./hub";
import { loadAssetToDataUrl } from "./local-assets";

const VERSION = "0.1.0";

interface McpRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpContent {
  type: "text" | "image";
  text?: string;
  data?: string;
  mimeType?: string;
}

interface McpToolResult {
  content: McpContent[];
  isError?: boolean;
}

const DEFAULT_TOOLS = (defaults as { tools: BridgeToolDef[] }).tools;
const DEFAULT_INSTRUCTIONS = (defaults as { instructions: string }).instructions;

const BRIDGE_TOOLS: BridgeToolDef[] = [
  {
    name: "list_open_documents",
    description:
      "List FISH documents connected (or hosted and waiting) on the local bridge, newest focus first. Returns id, fileId, filePath, docName, activePageId, selectedIds, focusedAt, connected, hosted and which document is attached.",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "attach_document",
    description:
      "Bind this MCP session to one open FISH document so subsequent tool calls target it. Pass a document id, fileId, file path, or filename substring from list_open_documents. Returns the document summary and its scene brief.",
    inputSchema: {
      type: "object",
      properties: {
        document: { type: "string", description: "Document id, fileId, file path, or name substring" }
      },
      required: ["document"]
    }
  },
  {
    name: "import_asset",
    description:
      "Import a local image file or http(s) image URL into the live FISH document's #fish-assets store. Returns the new assetId which can be referenced in Flat DSL (for example `photo` / image fill `assetId`).",
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string", description: "Local image path or http(s) URL, or data: URI" },
        name: { type: "string", description: "Optional display name for the asset" }
      },
      required: ["source"]
    }
  },
  {
    name: "export_artifact",
    description:
      "Export a FISH page or element as PNG or SVG. Pass outputPath to write the file atomically on this machine; otherwise the PNG arrives as an image block and SVG as text.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["png", "svg"], description: "Output format (default png)" },
        elementId: { type: "string", description: "Optional element id; omit to export the whole page" },
        pageId: { type: "string", description: "Optional page id or name" },
        scale: { type: "number", description: "Export scale (default 1)" },
        outputPath: { type: "string", description: "Optional local file path to write the artifact to" }
      }
    }
  }
];

function writeMessage(msg: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function formatError(id: McpRequest["id"], code: number, message: string): Record<string, unknown> {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function dataUrlToImageBlock(dataUrl: string): McpContent | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { type: "image", data: match[2], mimeType: match[1] };
}

function writeFileAtomic(target: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.tmp-${process.pid}-${Date.now()}`
  );
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, target);
  } catch {
    fs.writeFileSync(target, data);
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

function decodeDataUrl(dataUrl: string): { mime: string; bytes: Buffer } | null {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) return null;
  return { mime: match[1], bytes: Buffer.from(match[2], "base64") };
}

function injectDocumentContext(output: string, document: ToolCallResult["document"]): string {
  if (!document) return output;
  try {
    const parsed: unknown = JSON.parse(output);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && !("document" in parsed)) {
      return JSON.stringify({ ...parsed, document });
    }
  } catch {}
  return output;
}

function toolResultFromBridge(result: ToolCallResult): McpToolResult {
  const content: McpContent[] = [{ type: "text", text: injectDocumentContext(result.output, result.document) }];
  for (const image of result.images ?? []) {
    const block = dataUrlToImageBlock(image);
    if (block) content.push(block);
  }
  return { content, ...(result.ok ? {} : { isError: true }) };
}

function normalizeToolSchema(tool: BridgeToolDef): Record<string, unknown> {
  return {
    name: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema ?? tool.parameters ?? { type: "object", properties: {} }
  };
}

function findDoc(docs: HubDoc[], selector: string): HubDoc | undefined {
  const needle = selector.trim();
  if (!needle) return undefined;
  const lower = needle.toLowerCase();
  const resolved = path.resolve(process.cwd(), needle).toLowerCase();
  const exact = docs.find(
    (doc) =>
      doc.id === needle ||
      doc.fileId === needle ||
      (doc.filePath && doc.filePath.toLowerCase() === resolved) ||
      (doc.filePath && doc.filePath.toLowerCase() === lower)
  );
  if (exact) return exact;
  return docs.find((doc) => {
    const name = (doc.docName ?? "").toLowerCase();
    const filePath = (doc.filePath ?? "").toLowerCase();
    return (
      name.includes(lower) ||
      filePath.includes(lower) ||
      (name && path.basename(lower) === name)
    );
  });
}

export interface McpStdioOptions {
  port: number;
}

export function createMcpSession(options: McpStdioOptions) {
  const hubPromise = ensureHub(options.port);
  const keepAlive = setInterval(() => {
    fetch(`http://127.0.0.1:${options.port}/api/health`).catch(() => {});
  }, 5 * 60 * 1000);
  keepAlive.unref();
  let attachedDocId: string | undefined = process.env.FISH_MCP_DEFAULT_DOC_ID?.trim() || undefined;
  let clientName: string | undefined;

  const getInfo = async () => {
    const hub = await hubPromise;
    return hubInfo(hub.port, hub.token, clientName);
  };

  const listTools = async (): Promise<Record<string, unknown>[]> => {
    let pluginTools: BridgeToolDef[] = [];
    try {
      const info = await getInfo();
      if (info.tools.length > 0) pluginTools = info.tools;
    } catch {}
    const base = pluginTools.length > 0 ? pluginTools : DEFAULT_TOOLS;
    const seen = new Set<string>();
    const out: Record<string, unknown>[] = [];
    for (const tool of [...base, ...BRIDGE_TOOLS]) {
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      if (tool.name === "capture_preview") {
        const rawSchema = (tool.inputSchema ?? tool.parameters ?? { type: "object", properties: {} }) as {
          type?: string;
          properties?: Record<string, unknown>;
        };
        out.push(
          normalizeToolSchema({
            ...tool,
            description:
              `${tool.description ?? ""} Pass outputPath (single capture) to write the PNG atomically on this machine.`,
            inputSchema: {
              ...rawSchema,
              properties: {
                ...(rawSchema.properties ?? {}),
                outputPath: {
                  type: "string",
                  description: "Optional local file path to write the single preview PNG atomically"
                }
              }
            }
          })
        );
        continue;
      }
      if (tool.name === "import_svg") {
        const rawSchema = (tool.inputSchema ?? tool.parameters ?? { type: "object", properties: {} }) as {
          type?: string;
          properties?: Record<string, unknown>;
        };
        out.push(
          normalizeToolSchema({
            ...tool,
            description:
              `${tool.description ?? ""} Pass either inline \`svg\` markup or a local \`filePath\` to a .svg file on this machine.`,
            inputSchema: {
              type: "object",
              properties: {
                ...(rawSchema.properties ?? {}),
                filePath: {
                  type: "string",
                  description: "Optional local .svg file path on this machine (alternative to inline svg)"
                }
              }
            }
          })
        );
        continue;
      }
      out.push(normalizeToolSchema(tool));
    }
    return out;
  };

  const callTool = async (name: string, rawArgs: unknown): Promise<McpToolResult> => {
    const args =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    try {
      if (name === "list_open_documents") {
        const info = await getInfo();
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, documents: info.docs, attachedDocId: attachedDocId ?? null })
            }
          ]
        };
      }
      if (name === "attach_document") {
        const selector =
          typeof args.document === "string"
            ? args.document
            : typeof args.docId === "string"
              ? args.docId
              : typeof args.filePath === "string"
                ? args.filePath
                : "";
        const info = await getInfo();
        const doc = findDoc(info.docs, selector);
        if (!doc) {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: false,
                  error: `No open FISH document matches "${selector}".`,
                  documents: info.docs
                })
              }
            ],
            isError: true
          };
        }
        attachedDocId = doc.id;
        let brief: unknown;
        try {
          const hub = await hubPromise;
          const res = await hubCall(hub.port, hub.token, attachedDocId, "get_brief", {}, clientName);
          if (res.ok) {
            try {
              brief = JSON.parse(res.output);
            } catch {}
          }
        } catch {}
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, attachedDocId, attached: doc, ...(brief !== undefined ? { brief } : {}) })
            }
          ]
        };
      }
      const hub = await hubPromise;
      if (name === "import_asset") {
        const source = typeof args.source === "string" ? args.source : "";
        if (!source.trim()) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: "import_asset requires `source`" }) }],
            isError: true
          };
        }
        const loaded = await loadAssetToDataUrl(source);
        const assetName = typeof args.name === "string" && args.name.trim() ? args.name.trim() : loaded.name;
        const result = await hubCall(
          hub.port,
          hub.token,
          attachedDocId,
          "import_asset",
          {
            ...args,
            dataUrl: loaded.dataUrl,
            name: assetName,
            mime: loaded.mime
          },
          clientName
        );
        return toolResultFromBridge(result);
      }
      if (name === "export_artifact") {
        const format = args.format === "svg" ? "svg" : "png";
        const outputPath = typeof args.outputPath === "string" ? args.outputPath : undefined;
        const pluginArgs: Record<string, unknown> = { ...args, format };
        delete pluginArgs.outputPath;
        const result = await hubCall(hub.port, hub.token, attachedDocId, "export_artifact", pluginArgs, clientName);
        if (!result.ok) return toolResultFromBridge(result);
        let parsed: { format?: string; svg?: string; width?: number; height?: number } = {};
        try {
          parsed = JSON.parse(result.output) as typeof parsed;
        } catch {}
        if (format === "svg") {
          const svg = typeof parsed.svg === "string" ? parsed.svg : "";
          if (!svg) {
            return {
              content: [{ type: "text", text: JSON.stringify({ ok: false, error: "SVG export returned no markup" }) }],
              isError: true
            };
          }
          if (outputPath) {
            const target = path.resolve(process.cwd(), outputPath);
            writeFileAtomic(target, svg);
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: true,
                    format: "svg",
                    path: target,
                    bytes: Buffer.byteLength(svg),
                    ...(result.document ? { document: result.document } : {})
                  })
                }
              ]
            };
          }
          return { content: [{ type: "text", text: svg }] };
        }
        const image = result.images?.[0];
        if (!image) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: "PNG export returned no image" }) }],
            isError: true
          };
        }
        const decoded = decodeDataUrl(image);
        if (!decoded) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: "PNG export returned invalid data" }) }],
            isError: true
          };
        }
        if (outputPath) {
          const target = path.resolve(process.cwd(), outputPath);
          writeFileAtomic(target, decoded.bytes);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  ok: true,
                  format: "png",
                  path: target,
                  bytes: decoded.bytes.length,
                  ...(parsed.width ? { width: parsed.width } : {}),
                  ...(parsed.height ? { height: parsed.height } : {}),
                  ...(result.document ? { document: result.document } : {})
                })
              }
            ]
          };
        }
        const block = dataUrlToImageBlock(image);
        const content: McpContent[] = [
          {
            type: "text",
            text: JSON.stringify({
              ok: true,
              format: "png",
              ...(parsed.width ? { width: parsed.width } : {}),
              ...(parsed.height ? { height: parsed.height } : {}),
              ...(result.document ? { document: result.document } : {})
            })
          }
        ];
        if (block) content.push(block);
        return { content };
      }
      if (name === "import_svg") {
        const filePath =
          typeof args.filePath === "string" && args.filePath.trim()
            ? args.filePath.trim()
            : typeof args.source === "string" && args.source.trim()
              ? args.source.trim()
              : undefined;
        const pluginArgs: Record<string, unknown> = { ...args };
        delete pluginArgs.filePath;
        delete pluginArgs.source;
        if (filePath && (typeof pluginArgs.svg !== "string" || !pluginArgs.svg.trim())) {
          const resolved = path.resolve(process.cwd(), filePath);
          if (!fs.existsSync(resolved)) {
            return {
              content: [{ type: "text", text: JSON.stringify({ ok: false, error: `SVG file not found: ${resolved}` }) }],
              isError: true
            };
          }
          pluginArgs.svg = fs.readFileSync(resolved, "utf8");
          if (typeof pluginArgs.name !== "string" || !pluginArgs.name.trim()) {
            pluginArgs.name = path.basename(resolved, path.extname(resolved));
          }
        }
        const result = await hubCall(hub.port, hub.token, attachedDocId, "import_svg", pluginArgs, clientName);
        return toolResultFromBridge(result);
      }
      if (name === "capture_preview") {
        const outputPath = typeof args.outputPath === "string" && args.outputPath.trim() ? args.outputPath.trim() : undefined;
        const pluginArgs: Record<string, unknown> = { ...args };
        delete pluginArgs.outputPath;
        const result = await hubCall(hub.port, hub.token, attachedDocId, "capture_preview", pluginArgs, clientName);
        if (!result.ok || !outputPath) return toolResultFromBridge(result);
        const image = result.images?.[0];
        const decoded = image ? decodeDataUrl(image) : null;
        if (!decoded) return toolResultFromBridge(result);
        const target = path.resolve(process.cwd(), outputPath);
        writeFileAtomic(target, decoded.bytes);
        let parsed: Record<string, unknown> = {};
        try {
          const rawParsed: unknown = JSON.parse(result.output);
          if (rawParsed && typeof rawParsed === "object" && !Array.isArray(rawParsed)) {
            parsed = rawParsed as Record<string, unknown>;
          }
        } catch {}
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ...parsed,
                path: target,
                bytes: decoded.bytes.length,
                ...(result.document ? { document: result.document } : {})
              })
            }
          ]
        };
      }
      const result = await hubCall(hub.port, hub.token, attachedDocId, name, args, clientName);
      return toolResultFromBridge(result);
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })
          }
        ],
        isError: true
      };
    }
  };

  const handleRequest = async (req: McpRequest): Promise<Record<string, unknown> | null> => {
    const method = typeof req.method === "string" ? req.method : "";
    const id = req.id;
    const isNotification = id === undefined;
    if (!method) return isNotification ? null : formatError(id, -32600, "invalid request");
    if (method.startsWith("notifications/")) return null;
    if (method === "initialize") {
      const info = req.params?.clientInfo as { name?: unknown } | undefined;
      if (info && typeof info.name === "string" && info.name.trim()) clientName = info.name.trim();
      let instructions = DEFAULT_INSTRUCTIONS;
      try {
        const info = await getInfo();
        if (info.instructions) instructions = info.instructions;
      } catch {}
      if (isNotification) return null;
      const protocolVersion =
        typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "2024-11-05";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "fish-mcp-bridge", version: VERSION },
          instructions
        }
      };
    }
    if (method === "ping") {
      return isNotification ? null : { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      if (isNotification) return null;
      return { jsonrpc: "2.0", id, result: { tools: await listTools() } };
    }
    if (method === "tools/call") {
      const params = req.params ?? {};
      const name = typeof params.name === "string" ? params.name : "";
      if (!name) {
        return isNotification ? null : formatError(id, -32602, "tools/call requires a tool name");
      }
      const result = await callTool(name, params.arguments);
      if (isNotification) return null;
      return { jsonrpc: "2.0", id, result };
    }
    return isNotification ? null : formatError(id, -32601, `method not found: ${method}`);
  };

  return { handleRequest, listTools, callTool };
}

export function runMcpStdio(options: McpStdioOptions): void {
  const session = createMcpSession(options);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve();
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    chain = chain.then(async () => {
      let req: McpRequest;
      try {
        req = JSON.parse(trimmed) as McpRequest;
      } catch {
        writeMessage(formatError(null, -32700, "parse error"));
        return;
      }
      try {
        const response = await session.handleRequest(req);
        if (response) writeMessage(response);
      } catch (err) {
        writeMessage(
          formatError(req.id, -32603, err instanceof Error ? err.message : String(err))
        );
      }
    });
  });
  rl.on("close", () => {
    void chain.finally(() => process.exit(0));
  });
}
