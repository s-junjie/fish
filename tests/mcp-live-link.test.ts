import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Duplex } from "node:stream";
import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { PluginHostContext, PluginTransactionHandle } from "../src/core/plugins/plugin-contract";
import { dismissMcpBootstrap, isBridgeHosted, mcpBootstrapState, saveDocumentToBridge } from "../src/core/plugins/mcp-bootstrap";
import { runMcpToolCall } from "../src/plugins/agent/transport/mcp-tool-runner";
import { acceptWebSocket } from "../packages/fish-mcp-bridge/src/ws";
import { loadAssetToDataUrl } from "../packages/fish-mcp-bridge/src/local-assets";
import { ensureFileHosted, readHostedHtml, writeHostedHtml } from "../packages/fish-mcp-bridge/src/file-host";
import { localCatalogJson, localPluginFile } from "../packages/fish-mcp-bridge/src/plugins";

class MemorySocket extends Duplex {
  readonly written: Buffer[] = [];
  override _read() {}
  override _write(chunk: Buffer | string, _enc: BufferEncoding, cb: (err?: Error | null) => void) {
    this.written.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
    cb();
  }
}

function encodeClientFrame(opcode: number, payload: Buffer, fin = true): Buffer {
  const mask = crypto.randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | len]);
  } else {
    header = Buffer.alloc(4);
    header[0] = (fin ? 0x80 : 0) | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function makeHostContext(overrides: Partial<PluginHostContext> = {}) {
  let doc: DesignDocument = createEmptyDocument();
  const commits: DesignDocument[] = [];
  const previews: DesignDocument[] = [];
  let txCanceled = 0;
  let saveCalls = 0;

  const tx: PluginTransactionHandle = {
    preview: (next) => {
      previews.push(next);
    },
    commit: (next) => {
      doc = next;
      commits.push(next);
    },
    cancel: () => {
      txCanceled += 1;
    }
  };

  const host: PluginHostContext = {
    ui: {
      Button: (() => null) as unknown as PluginHostContext["ui"]["Button"],
      SegmentedControl: (() => null) as unknown as PluginHostContext["ui"]["SegmentedControl"],
      checkerboardStyle: {},
      injectStyles: () => {}
    },
    docRef: {
      get current() {
        return doc;
      },
      set current(next: DesignDocument) {
        doc = next;
      }
    },
    primarySelected: null,
    selectedIds: new Set<string>(),
    commitSnapshot: (next) => {
      doc = next;
      commits.push(next);
    },
    beginTransaction: () => tx,
    select: () => {},
    focusElements: () => {},
    notify: () => {},
    locale: "en",
    dropTopLeft: () => ({ x: 0, y: 0 }),
    saveToBridge: async () => {
      saveCalls += 1;
      return { ok: true };
    },
    ...overrides
  };

  return {
    host,
    getDoc: () => doc,
    commits,
    previews,
    getTxCanceled: () => txCanceled,
    getSaveCalls: () => saveCalls
  };
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("packages/fish-mcp-bridge/src/ws", () => {
  it("completes handshake, decodes masked & fragmented frames, and replies to pings", async () => {
    const sock = new MemorySocket();
    const key = "dGhlIHNhbXBsZSBub25jZQ==";
    const req = {
      headers: { upgrade: "websocket", "sec-websocket-key": key }
    } as unknown as IncomingMessage;
    const conn = acceptWebSocket(req, sock);
    expect(conn).not.toBeNull();
    const handshake = Buffer.concat(sock.written).toString("utf8");
    expect(handshake).toContain("101 Switching Protocols");
    expect(handshake).toContain("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");

    const received: string[] = [];
    conn!.onMessage((text) => received.push(text));

    sock.push(encodeClientFrame(1, Buffer.from("hello"), false));
    sock.push(encodeClientFrame(0, Buffer.from(" world"), true));
    await new Promise((r) => setTimeout(r, 10));
    expect(received).toEqual(["hello world"]);

    const beforePong = sock.written.length;
    sock.push(encodeClientFrame(9, Buffer.from("hi"), true));
    await new Promise((r) => setTimeout(r, 10));
    expect(sock.written.length).toBeGreaterThan(beforePong);
    expect(sock.written[sock.written.length - 1][0]).toBe(0x8a);

    conn!.send("x".repeat(200));
    const last = sock.written[sock.written.length - 1];
    expect(last[0]).toBe(0x81);
    expect(last[1]).toBe(126);
    expect(last.readUInt16BE(2)).toBe(200);

    let closed = false;
    conn!.onClose(() => {
      closed = true;
    });
    sock.push(encodeClientFrame(8, Buffer.alloc(0), true));
    await new Promise((r) => setTimeout(r, 10));
    expect(closed).toBe(true);
    expect(conn!.isOpen()).toBe(false);
  });
});

describe("packages/fish-mcp-bridge/src/local-assets", () => {
  it("loads local PNG files to data URLs and rejects unsupported extensions", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "fish-mcp-asset-"));
    tempDirs.push(dir);
    const pngPath = path.join(dir, "sample.png");
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await fsp.writeFile(pngPath, bytes);

    const loaded = await loadAssetToDataUrl(pngPath);
    expect(loaded.mime).toBe("image/png");
    expect(loaded.name).toBe("sample.png");
    expect(loaded.dataUrl).toBe(`data:image/png;base64,${bytes.toString("base64")}`);

    const passthrough = await loadAssetToDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=");
    expect(passthrough.mime).toBe("image/svg+xml");

    const txtPath = path.join(dir, "notes.txt");
    await fsp.writeFile(txtPath, "hello");
    await expect(loadAssetToDataUrl(txtPath)).rejects.toThrow("unsupported asset extension");
    await expect(loadAssetToDataUrl("   ")).rejects.toThrow("empty");
  });
});

describe("packages/fish-mcp-bridge/src/file-host & plugins", () => {
  it("creates hosted file from local template and writes back atomically", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "fish-mcp-host-"));
    tempDirs.push(dir);
    const tpl = path.join(dir, "blank.fish.html");
    const target = path.join(dir, "nested", "work.fish.html");
    await fsp.writeFile(tpl, '<!doctype html><script id="design-doc">{}</script>', "utf8");

    const prev = process.env.FISH_BLANK_TEMPLATE;
    process.env.FISH_BLANK_TEMPLATE = tpl;
    try {
      const first = await ensureFileHosted(target);
      expect(first.created).toBe(true);
      expect(await readHostedHtml(target)).toContain('id="design-doc"');

      const second = await ensureFileHosted(target);
      expect(second.created).toBe(false);

      const updated = '<!doctype html><script id="design-doc">{"name":"Live"}</script>';
      const writtenBytes = await writeHostedHtml(target, updated);
      expect(writtenBytes).toBe(Buffer.byteLength(updated, "utf8"));
      expect(await readHostedHtml(target)).toBe(updated);
    } finally {
      if (prev === undefined) delete process.env.FISH_BLANK_TEMPLATE;
      else process.env.FISH_BLANK_TEMPLATE = prev;
    }
  });

  it("rejects path traversal in localPluginFile and scans local catalog when built", () => {
    expect(localPluginFile("../etc", "1.0.0")).toBeNull();
    expect(localPluginFile("fish.agent", "../1.0.0")).toBeNull();
    if (fs.existsSync(path.resolve("dist-plugins/fish.agent/1.0.0/plugin.js"))) {
      const catalog = localCatalogJson();
      expect(catalog).not.toBeNull();
      expect(catalog!).toContain("fish.agent");
      expect(localPluginFile("fish.agent", "1.0.0")).toContain("plugin.js");
    }
  });
});

describe("mcp-tool-runner", () => {
  it("commits edit_canvas inside one transaction and triggers saveToBridge", async () => {
    const env = makeHostContext();
    const activeTools: Array<string | null> = [];
    const res = await runMcpToolCall(
      env.host,
      "edit_canvas",
      { dsl: "#card frame 'Card' { width: 240px; height: 120px; background: #111111; }" },
      "Claude Code",
      { onActiveTool: (tool) => activeTools.push(tool) }
    );
    expect(res.ok).toBe(true);
    expect(res.mutating).toBe(true);
    expect(env.commits.length).toBe(1);
    expect(env.getSaveCalls()).toBe(1);
    expect(activeTools).toEqual(["edit_canvas", null]);
    expect(env.getDoc().pages[0].children.some((el) => el.id === "card")).toBe(true);
  });

  it("queues mutating edits while the user is dragging on canvas", async () => {
    let dragging = true;
    const env = makeHostContext({ isCanvasDragging: () => dragging });
    setTimeout(() => {
      dragging = false;
    }, 60);
    const started = Date.now();
    const res = await runMcpToolCall(
      env.host,
      "edit_canvas",
      { dsl: "#box rect 'Box' { width: 80px; height: 80px; background: #2563EB; }" },
      "Cursor"
    );
    expect(res.ok).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
    expect(env.commits.length).toBe(1);
  });

  it("imports and dedupes assets into #fish-assets and rejects non-image payloads", async () => {
    const env = makeHostContext();
    const bad = await runMcpToolCall(env.host, "import_asset", { dataUrl: "text/plain" }, undefined);
    expect(bad.ok).toBe(false);

    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const first = await runMcpToolCall(env.host, "import_asset", { dataUrl, name: "hero.png" }, undefined);
    expect(first.ok).toBe(true);
    const firstParsed = JSON.parse(first.output) as { assetId: string; name: string };
    expect(firstParsed.assetId).toBeTruthy();
    expect(firstParsed.name).toBe("hero.png");
    expect(env.getSaveCalls()).toBe(1);

    const second = await runMcpToolCall(env.host, "import_asset", { dataUrl, name: "hero.png" }, undefined);
    expect(second.ok).toBe(true);
    const secondParsed = JSON.parse(second.output) as { assetId: string; reused?: boolean };
    expect(secondParsed.assetId).toBe(firstParsed.assetId);
    expect(secondParsed.reused).toBe(true);
  });

  it("exports PNG and SVG artifacts and collects capture_preview images", async () => {
    const env = makeHostContext({
      exportCanvasPng: vi.fn(async () => "data:image/png;base64,AAAA"),
      exportCanvasSvg: vi.fn(async () => "<svg width=\"100\" height=\"100\"></svg>")
    });

    const png = await runMcpToolCall(env.host, "export_artifact", { format: "png", scale: 2 }, undefined);
    expect(png.ok).toBe(true);
    expect(png.images).toEqual(["data:image/png;base64,AAAA"]);

    const svg = await runMcpToolCall(env.host, "export_artifact", { format: "svg" }, undefined);
    expect(svg.ok).toBe(true);
    expect(JSON.parse(svg.output).svg).toContain("<svg");

    const preview = await runMcpToolCall(env.host, "capture_preview", {}, undefined);
    expect(preview.ok).toBe(true);
    expect(preview.images).toEqual(["data:image/png;base64,AAAA"]);
  });
});

describe("mcp-bootstrap state helpers", () => {
  it("treats non-hosted sessions as no-op for bridge saves and supports dismiss", async () => {
    expect(isBridgeHosted()).toBe(false);
    const res = await saveDocumentToBridge(createEmptyDocument());
    expect(res.ok).toBe(true);
    mcpBootstrapState.value = { endpoint: "127.0.0.1:41937", token: "abc", status: "pending" };
    dismissMcpBootstrap();
    expect(mcpBootstrapState.peek()).toBeNull();
  });
});
