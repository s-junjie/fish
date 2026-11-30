import { COMMENTS_BLOCK_RE } from "../comments/comments-bridge";
import { DOC_BLOCK_RE } from "./container";
import { FILE_ID_META_RE } from "./file-identity";

const CHUNK = 2 * 1024 * 1024;
const CARRY = 4096;
const DOC_OPEN = /<script\s+id=["']design-doc["'][^>]*>/i;
const COMMENTS_OPEN = /<script\s+id=["']fish-comments["'][^>]*>/i;
const SCRIPT_CLOSE = "</script>";

export interface HtmlSlices {
  fileId: string | undefined;
  payloadText: string;
  commentsText: string | undefined;
}

export interface ReadableHtml {
  size?: number;
  slice?: (start?: number, end?: number) => Blob;
  text: () => Promise<string>;
}

export async function readHtmlSlices(file: ReadableHtml): Promise<HtmlSlices | undefined> {
  if (typeof file.slice !== "function" || typeof file.size !== "number") {
    return slicesFromText(await file.text());
  }
  const decoder = new TextDecoder();
  let pending = "";
  let fileId: string | undefined;
  let payload: string | undefined;
  let comments: string | undefined;
  let block: "none" | "doc" | "comments" = "none";
  let parts: string[] = [];

  const carryOnly = () => {
    pending = pending.slice(Math.max(0, pending.length - CARRY));
  };

  const pump = () => {
    for (;;) {
      if (block === "none") {
        if (fileId === undefined) {
          const meta = FILE_ID_META_RE.exec(pending);
          if (meta) fileId = meta[1];
        }
        const doc = DOC_OPEN.exec(pending);
        const cmt = COMMENTS_OPEN.exec(pending);
        const next =
          doc && (!cmt || doc.index < cmt.index)
            ? { end: doc.index + doc[0].length, kind: "doc" as const }
            : cmt
              ? { end: cmt.index + cmt[0].length, kind: "comments" as const }
              : null;
        if (!next) {
          carryOnly();
          return;
        }
        pending = pending.slice(next.end);
        block = next.kind;
        parts = [];
        continue;
      }
      const close = pending.indexOf(SCRIPT_CLOSE);
      if (close < 0) {
        const keep = Math.max(0, pending.length - CARRY);
        parts.push(pending.slice(0, keep));
        pending = pending.slice(keep);
        return;
      }
      parts.push(pending.slice(0, close));
      pending = pending.slice(close + SCRIPT_CLOSE.length);
      if (block === "doc") payload = parts.join("");
      else comments = parts.join("");
      block = "none";
      parts = [];
    }
  };

  const size = file.size;
  for (let pos = 0; pos < size; pos += CHUNK) {
    const chunk = file.slice(pos, Math.min(pos + CHUNK, size));
    pending += decoder.decode(await chunk.arrayBuffer(), { stream: true });
    pump();
  }
  pending += decoder.decode();
  pump();
  if (payload === undefined) return undefined;
  return { fileId, payloadText: payload, commentsText: comments };
}

function slicesFromText(text: string): HtmlSlices | undefined {
  const payload = DOC_BLOCK_RE.exec(text)?.[1];
  if (payload === undefined) return undefined;
  return {
    fileId: FILE_ID_META_RE.exec(text)?.[1],
    payloadText: payload,
    commentsText: COMMENTS_BLOCK_RE.exec(text)?.[1]
  };
}
