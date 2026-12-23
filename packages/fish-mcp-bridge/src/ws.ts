import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

export interface WsConn {
  send: (text: string) => void;
  close: () => void;
  isOpen: () => boolean;
  onMessage: (cb: (text: string) => void) => void;
  onClose: (cb: () => void) => void;
}

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME = 256 * 1024 * 1024;

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export function acceptWebSocket(req: IncomingMessage, socket: Duplex, head?: Buffer): WsConn | null {
  const key = req.headers["sec-websocket-key"];
  const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
  if (typeof key !== "string" || !key || upgrade !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return null;
  }
  const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    [
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      ""
    ].join("\r\n")
  );

  let open = true;
  const messageHandlers: Array<(text: string) => void> = [];
  const closeHandlers: Array<() => void> = [];
  let buffer: Buffer = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
  let fragments: Buffer[] = [];

  const emitClose = () => {
    if (!open) return;
    open = false;
    for (const cb of closeHandlers) {
      try {
        cb();
      } catch {}
    }
  };

  const sendRaw = (opcode: number, payload: Buffer) => {
    if (!open) return;
    try {
      socket.write(encodeFrame(opcode, payload));
    } catch {
      emitClose();
    }
  };

  const close = () => {
    if (!open) return;
    sendRaw(8, Buffer.alloc(0));
    open = false;
    try {
      socket.end();
    } catch {}
    for (const cb of closeHandlers) {
      try {
        cb();
      } catch {}
    }
  };

  const handleFrame = (fin: boolean, opcode: number, payload: Buffer) => {
    if (opcode === 8) {
      close();
      return;
    }
    if (opcode === 9) {
      sendRaw(10, payload);
      return;
    }
    if (opcode === 10) return;
    if (opcode === 0) {
      fragments.push(payload);
      if (!fin) return;
      const full = Buffer.concat(fragments);
      fragments = [];
      const text = full.toString("utf8");
      for (const cb of messageHandlers) cb(text);
      return;
    }
    if (opcode === 1 || opcode === 2) {
      if (!fin) {
        fragments = [payload];
        return;
      }
      const text = payload.toString("utf8");
      for (const cb of messageHandlers) cb(text);
    }
  };

  const drain = () => {
    while (open && buffer.length >= 2) {
      const b0 = buffer[0];
      const b1 = buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buffer.length < 4) return;
        len = buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buffer.length < 10) return;
        const big = buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME)) {
          close();
          return;
        }
        len = Number(big);
        offset = 10;
      }
      if (len > MAX_FRAME) {
        close();
        return;
      }
      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + len) return;
      let payload = buffer.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = buffer.subarray(offset, offset + 4);
        const copy = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i += 1) copy[i] = payload[i] ^ mask[i & 3];
        payload = copy;
      }
      buffer = buffer.subarray(offset + maskLen + len);
      handleFrame(fin, opcode, payload);
    }
  };

  socket.on("data", (chunk: Buffer) => {
    buffer = buffer.length > 0 ? Buffer.concat([buffer, chunk]) : chunk;
    drain();
  });
  socket.on("close", emitClose);
  socket.on("end", emitClose);
  socket.on("error", emitClose);
  if (buffer.length > 0) queueMicrotask(drain);

  return {
    send: (text: string) => sendRaw(1, Buffer.from(text, "utf8")),
    close,
    isOpen: () => open,
    onMessage: (cb) => {
      messageHandlers.push(cb);
    },
    onClose: (cb) => {
      closeHandlers.push(cb);
    }
  };
}
