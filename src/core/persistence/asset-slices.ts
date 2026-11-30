import type { DesignDocument } from "../dsl/types";
import { assetMarker, isAssetMarker, registerSlicedAssets, slicedAssetFor } from "../assets/asset-source";
import type { SlicedAsset } from "../assets/asset-source";
import type { ReadableHtml } from "./slice-read";

const CHUNK = 2 * 1024 * 1024;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const COMMA = 0x2c;
const COLON = 0x3a;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const SPACE = 0x20;
const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const OVERLAP = 16;
const DIGEST_EDGE = 4096;

const ATTRS = ['id="fish-assets"', "id='fish-assets'"].map((text) => new TextEncoder().encode(text));

export interface AssetSlice {
  id: string;
  digest: string;
  entry: string;
  prefix: string;
  start: number;
  end: number;
}

export interface AssetSliceIndex {
  assets: Map<string, AssetSlice>;
  rawUris: Map<string, { start: number; end: number }>;
}

type Phase = "attr" | "brace" | "entry" | "key" | "colon" | "value" | "prefix" | "payload" | "skip";

function endsWithOddBackslashes(
  buf: Uint8Array,
  from: number,
  to: number,
  escapedAtFrom: boolean
): boolean {
  let count = 0;
  for (let i = to - 1; i >= from && buf[i] === BACKSLASH; i -= 1) {
    count += 1;
  }
  const odd = (count & 1) === 1;
  return count === to - from && escapedAtFrom ? !odd : odd;
}

function findUnescapedQuote(
  buf: Uint8Array,
  from: number,
  escapedAtFrom: boolean
): { index: number; escapedAtEnd: boolean } {
  let pos = from;
  for (;;) {
    const hit = buf.indexOf(QUOTE, pos);
    if (hit < 0) {
      return { index: -1, escapedAtEnd: endsWithOddBackslashes(buf, from, buf.length, escapedAtFrom) };
    }
    if (!endsWithOddBackslashes(buf, from, hit, escapedAtFrom)) {
      return { index: hit, escapedAtEnd: false };
    }
    pos = hit + 1;
  }
}

function findBytes(buf: Uint8Array, needle: Uint8Array, from: number): number {
  const last = buf.length - needle.length;
  let i = from;
  while (i <= last) {
    const hit = buf.indexOf(needle[0], i);
    if (hit < 0 || hit > last) return -1;
    let same = true;
    for (let k = 1; k < needle.length; k += 1) {
      if (buf[hit + k] !== needle[k]) {
        same = false;
        break;
      }
    }
    if (same) return hit;
    i = hit + 1;
  }
  return -1;
}

export async function readAssetSlices(file: ReadableHtml): Promise<AssetSliceIndex | null> {
  if (typeof file.slice !== "function" || typeof file.size !== "number") return null;
  const read = (start?: number, end?: number): Blob => file.slice!(start, end);
  const size = file.size;
  const decoder = new TextDecoder();
  const assets = new Map<string, AssetSlice>();
  const rawUris = new Map<string, { start: number; end: number }>();

  let win = new Uint8Array(0);
  let winStart = 0;
  let at = 0;
  let phase: Phase = "attr";
  let id = "";
  let keyStart = 0;
  let prefix = "";
  let valueStart = 0;
  let payloadStart = 0;
  let started = false;
  let escaped = false;

  const load = async (keep: number): Promise<boolean> => {
    const tail = keep > 0 ? win.subarray(Math.max(0, win.length - keep)) : new Uint8Array(0);
    winStart += win.length - tail.length;
    const next = winStart + tail.length;
    if (next >= size) return false;
    const blob = read(next, Math.min(next + CHUNK, size));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    win = new Uint8Array(tail.length + bytes.length);
    win.subarray(0, tail.length).set(tail);
    win.set(bytes, tail.length);
    at = 0;
    return bytes.length > 0;
  };

  const text = (from: number, to: number): string => decoder.decode(win.subarray(from, to));

  for (;;) {
    const b = win[at];
    if (phase === "attr") {
      let hit = -1;
      let len = 0;
      for (const attr of ATTRS) {
        const idx = findBytes(win, attr, at);
        if (idx >= 0 && (hit < 0 || idx < hit)) {
          hit = idx;
          len = attr.length;
        }
      }
      if (hit < 0) {
        if (!(await load(OVERLAP))) return null;
        continue;
      }
      at = hit + len;
      phase = "brace";
      continue;
    }

    if (phase === "brace") {
      const idx = win.indexOf(OPEN_BRACE, at);
      if (idx < 0) {
        if (!(await load(0))) return null;
        continue;
      }
      started = true;
      at = idx + 1;
      phase = "entry";
      continue;
    }

    if (b === undefined) {
      if (!(await load(0))) break;
      continue;
    }

    if (phase === "entry") {
      if (b === SPACE || b === LF || b === CR || b === TAB || b === COMMA) {
        at += 1;
        continue;
      }
      if (b === CLOSE_BRACE) break;
      if (b !== QUOTE) break;
      id = "";
      keyStart = winStart + at;
      escaped = false;
      at += 1;
      phase = "key";
      continue;
    }

    if (phase === "key") {
      const found = findUnescapedQuote(win, at, escaped);
      if (found.index < 0) {
        if (id.length < 512) id += text(at, win.length);
        escaped = found.escapedAtEnd;
        if (!(await load(0))) return null;
        continue;
      }
      const keyEnd = winStart + found.index + 1;
      if (keyEnd - keyStart <= 514) {
        try {
          const parsedKey = JSON.parse(await read(keyStart, keyEnd).text());
          if (typeof parsedKey === "string") id = parsedKey;
        } catch {
          if (id.length < 512) id += text(at, found.index);
        }
      } else if (id.length < 512) {
        id += text(at, found.index);
      }
      escaped = false;
      at = found.index + 1;
      phase = "colon";
      continue;
    }

    if (phase === "colon") {
      if (b === SPACE || b === LF || b === CR || b === TAB) {
        at += 1;
        continue;
      }
      if (b !== COLON) break;
      at += 1;
      phase = "value";
      continue;
    }

    if (phase === "value") {
      if (b === SPACE || b === LF || b === CR || b === TAB) {
        at += 1;
        continue;
      }
      if (b !== QUOTE) break;
      valueStart = winStart + at;
      at += 1;
      prefix = "";
      escaped = false;
      phase = "prefix";
      continue;
    }

    if (phase === "prefix") {
      const comma = win.indexOf(COMMA, at);
      const foundQuote = findUnescapedQuote(win, at, escaped);
      if (foundQuote.index >= 0 && (comma < 0 || foundQuote.index < comma)) {
        if (id) rawUris.set(id, { start: valueStart, end: winStart + foundQuote.index + 1 });
        at = foundQuote.index + 1;
        id = "";
        escaped = false;
        phase = "entry";
        continue;
      }
      if (comma < 0) {
        if (prefix.length < 128) prefix += text(at, win.length);
        escaped = foundQuote.escapedAtEnd;
        if (!(await load(0))) return null;
        continue;
      }
      prefix += text(at, comma + 1);
      escaped = false;
      at = comma + 1;
      phase = prefix.startsWith("data:") && prefix.includes(";base64,") ? "payload" : "skip";
      if (phase === "payload") payloadStart = winStart + at;
      continue;
    }

    if (phase === "skip") {
      const found = findUnescapedQuote(win, at, escaped);
      if (found.index < 0) {
        escaped = found.escapedAtEnd;
        if (!(await load(0))) return null;
        continue;
      }
      if (id) rawUris.set(id, { start: valueStart, end: winStart + found.index + 1 });
      escaped = false;
      at = found.index + 1;
      id = "";
      prefix = "";
      phase = "entry";
      continue;
    }

    const found = findUnescapedQuote(win, at, escaped);
    if (found.index < 0) {
      escaped = found.escapedAtEnd;
      if (!(await load(0))) return null;
      continue;
    }
    if (id) assets.set(id, { id, digest: "", entry: id, prefix, start: payloadStart, end: winStart + found.index });
    escaped = false;
    at = found.index + 1;
    id = "";
    prefix = "";
    phase = "entry";
  }

  if (!started) return null;
  for (const [id, asset] of assets) {
    const digest = await payloadDigest(read, asset);
    assets.set(id, { ...asset, digest, entry: `${id}#${digest}` });
  }
  return { assets, rawUris };
}

function fnv(bytes: Uint8Array, seed: number): number {
  let hash = seed;
  for (let i = 0; i < bytes.length; i += 1) hash = Math.imul(hash ^ bytes[i], 16777619);
  return hash >>> 0;
}

async function payloadDigest(
  read: (start?: number, end?: number) => Blob,
  asset: AssetSlice
): Promise<string> {
  const head = new Uint8Array(await read(asset.start, Math.min(asset.start + DIGEST_EDGE, asset.end)).arrayBuffer());
  const tail = new Uint8Array(await read(Math.max(asset.start, asset.end - DIGEST_EDGE), asset.end).arrayBuffer());
  const hash = fnv(tail, fnv(head, 0x811c9dc5));
  return `${hash.toString(36)}${(asset.end - asset.start).toString(36)}`;
}

export async function attachAssetSlices(file: ReadableHtml, doc: DesignDocument): Promise<DesignDocument> {
  const index = await readAssetSlices(file);
  if (!index || (index.assets.size === 0 && index.rawUris.size === 0)) return doc;
  const entries = new Map<string, SlicedAsset>();
  for (const [, slice] of index.assets) {
    if (!slice.prefix.startsWith("data:image/")) continue;
    entries.set(slice.entry, {
      file: { slice: (a?: number, b?: number) => file.slice!(a, b) },
      prefix: slice.prefix,
      start: slice.start,
      end: slice.end
    });
  }
  if (entries.size > 0) registerSlicedAssets(entries);
  if (!doc.assets?.length) return doc;
  let changed = false;
  const assets = await Promise.all(
    doc.assets.map(async (ref) => {
      if (isAssetMarker(ref.uri ?? "")) return ref;
      const slice = index.assets.get(ref.id);
      if (slice) {
        if (slice.prefix.startsWith("data:image/")) {
          const marker = assetMarker(ref.id, slice.digest);
          if (slicedAssetFor(marker)) {
            changed = true;
            return { ...ref, uri: marker };
          }
          if (!ref.uri) {
            const uri = slice.prefix + (await file.slice!(slice.start, slice.end).text());
            changed = true;
            return { ...ref, uri };
          }
          return ref;
        }
        if (!ref.uri) {
          const uri = slice.prefix + (await file.slice!(slice.start, slice.end).text());
          changed = true;
          return { ...ref, uri };
        }
        return ref;
      }
      const raw = index.rawUris.get(ref.id);
      if (raw && !ref.uri) {
        try {
          const uri = JSON.parse(await file.slice!(raw.start, raw.end).text());
          if (typeof uri === "string" && uri) {
            changed = true;
            return { ...ref, uri };
          }
        } catch {}
      }
      return ref;
    })
  );
  return changed ? { ...doc, assets } : doc;
}
