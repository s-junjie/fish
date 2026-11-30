
export const FISH_BUNDLE_MANIFEST = "export.json";

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;

export type BundleImageIndex = Record<string, string>;


let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}


interface ZipEntry {
  path: string;
  bytes: Uint8Array;
  crc: number;
}

function dosDateTime(date: Date): { time: number; date: number } {
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff,
    date: (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff
  };
}

export function buildStoredZip(entries: Array<{ path: string; bytes: Uint8Array }>, now = new Date()): Blob {
  const { time, date } = dosDateTime(now);
  const prepared: ZipEntry[] = entries.map((e) => ({ path: e.path, bytes: e.bytes, crc: crc32(e.bytes) }));

  const encoder = new TextEncoder();
  const chunks: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of prepared) {
    const name = encoder.encode(entry.path);
    const header = new Uint8Array(30 + name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, LOCAL_HEADER, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, time, true);
    view.setUint16(12, date, true);
    view.setUint32(14, entry.crc, true);
    view.setUint32(18, entry.bytes.length, true);
    view.setUint32(22, entry.bytes.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    header.set(name, 30);

    chunks.push(header as BlobPart, entry.bytes as BlobPart);

    const directory = new Uint8Array(46 + name.length);
    const dir = new DataView(directory.buffer);
    dir.setUint32(0, CENTRAL_HEADER, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, time, true);
    dir.setUint16(14, date, true);
    dir.setUint32(16, entry.crc, true);
    dir.setUint32(20, entry.bytes.length, true);
    dir.setUint32(24, entry.bytes.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    directory.set(name, 46);
    central.push(directory);

    offset += header.length + entry.bytes.length;
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, END_OF_CENTRAL, true);
  endView.setUint16(8, central.length, true);
  endView.setUint16(10, central.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  return new Blob([...chunks, ...(central as BlobPart[]), end as BlobPart], { type: "application/zip" });
}


export class FigmaBundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FigmaBundleError";
  }
}

export function looksLikeZip(bytes: Uint8Array): boolean {
  return ZIP_MAGIC.every((b, i) => bytes[i] === b);
}

function readCentralDirectory(view: DataView): Array<{ path: string; offset: number; size: number; crc: number }> {
  let end = -1;
  const floor = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= floor; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new FigmaBundleError("That archive has no directory — it is truncated or not a zip.");

  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const out: Array<{ path: string; offset: number; size: number; crc: number }> = [];

  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== CENTRAL_HEADER) {
      throw new FigmaBundleError("That archive's directory is damaged.");
    }
    if (view.getUint16(at + 10, true) !== 0) {
      throw new FigmaBundleError("That archive is compressed — re-export it with the FISH Export plugin.");
    }
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    out.push({
      path: decoder.decode(new Uint8Array(view.buffer, at + 46, nameLength)),
      offset: view.getUint32(at + 42, true),
      size,
      crc: view.getUint32(at + 16, true)
    });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return out;
}

export async function readStoredZip(file: Blob): Promise<Map<string, Uint8Array>> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  if (!looksLikeZip(buffer)) throw new FigmaBundleError("That file is not a zip archive.");
  const view = new DataView(buffer.buffer);

  const out = new Map<string, Uint8Array>();
  for (const entry of readCentralDirectory(view)) {
    if (view.getUint32(entry.offset, true) !== LOCAL_HEADER) {
      throw new FigmaBundleError(`"${entry.path}" points at the wrong place in the archive.`);
    }
    const nameLength = view.getUint16(entry.offset + 26, true);
    const extraLength = view.getUint16(entry.offset + 28, true);
    const start = entry.offset + 30 + nameLength + extraLength;
    const bytes = buffer.slice(start, start + entry.size);
    if (crc32(bytes) !== entry.crc) {
      throw new FigmaBundleError(`"${entry.path}" is damaged — the download did not finish.`);
    }
    out.set(entry.path, bytes);
  }
  return out;
}


export interface ParsedFigmaBundle {
  manifest: unknown;
  images: Map<string, Blob>;
  missing: string[];
}

export async function readFigmaBundle(file: Blob): Promise<ParsedFigmaBundle> {
  const entries = await readStoredZip(file);
  const manifestBytes = entries.get(FISH_BUNDLE_MANIFEST);
  if (!manifestBytes) {
    throw new FigmaBundleError(`That archive has no ${FISH_BUNDLE_MANIFEST} — it is not a FISH export.`);
  }

  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const index = (manifest as { images?: BundleImageIndex }).images ?? {};

  const images = new Map<string, Blob>();
  const missing: string[] = [];
  for (const [ref, path] of Object.entries(index)) {
    const bytes = entries.get(path);
    if (!bytes) {
      missing.push(ref);
      continue;
    }
    images.set(ref, new Blob([bytes as BlobPart], { type: guessMime(path) }));
  }

  return { manifest, images, missing };
}

function guessMime(path: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  if (ext === "svg") return "image/svg+xml";
  return "image/png";
}
