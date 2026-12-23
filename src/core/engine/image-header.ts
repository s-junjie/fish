export interface ImageDimensions {
  width: number;
  height: number;
}

const HEADER_PROBE_BYTES = 65536;

export async function probeImageDimensions(blob: Blob): Promise<ImageDimensions | null> {
  try {
    const slice = blob.slice(0, Math.min(blob.size, HEADER_PROBE_BYTES));
    const buf = await slice.arrayBuffer();
    return parseImageHeader(new Uint8Array(buf));
  } catch {
    return null;
  }
}

export function parseImageHeader(bytes: Uint8Array): ImageDimensions | null {
  const len = bytes.length;
  if (len < 12) return null;

  if (
    len >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const width = readU32BE(bytes, 16);
    const height = readU32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (len >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    const width = bytes[6] | (bytes[7] << 8);
    const height = bytes[8] | (bytes[9] << 8);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (
    len >= 30 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return parseWebPHeader(bytes);
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return parseJpegHeader(bytes);
  }

  return null;
}

function parseWebPHeader(bytes: Uint8Array): ImageDimensions | null {
  const len = bytes.length;
  const c0 = bytes[12];
  const c1 = bytes[13];
  const c2 = bytes[14];
  const c3 = bytes[15];

  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x58 && len >= 30) {
    const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
    const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x20 && len >= 30) {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
    const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (c0 === 0x56 && c1 === 0x50 && c2 === 0x38 && c3 === 0x4c && len >= 25) {
    if (bytes[20] !== 0x2f) return null;
    const b0 = bytes[21];
    const b1 = bytes[22];
    const b2 = bytes[23];
    const b3 = bytes[24];
    const width = 1 + (b0 | ((b1 & 0x3f) << 8));
    const height = 1 + ((b1 >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
    return width > 0 && height > 0 ? { width, height } : null;
  }

  return null;
}

function parseExifOrientation(bytes: Uint8Array, start: number, end: number): number {
  if (
    start + 14 > end ||
    bytes[start] !== 0x45 ||
    bytes[start + 1] !== 0x78 ||
    bytes[start + 2] !== 0x69 ||
    bytes[start + 3] !== 0x66 ||
    bytes[start + 4] !== 0x00 ||
    bytes[start + 5] !== 0x00
  ) {
    return 1;
  }
  const tiff = start + 6;
  const little = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
  const big = bytes[tiff] === 0x4d && bytes[tiff + 1] === 0x4d;
  if (!little && !big) return 1;
  const readU16 = (off: number) =>
    little ? bytes[off] | (bytes[off + 1] << 8) : (bytes[off] << 8) | bytes[off + 1];
  const readU32 = (off: number) =>
    little
      ? (bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16) | (bytes[off + 3] << 24)) >>> 0
      : readU32BE(bytes, off);

  if (readU16(tiff + 2) !== 42) return 1;
  const ifdOff = tiff + readU32(tiff + 4);
  if (ifdOff + 2 > end) return 1;
  const entryCount = readU16(ifdOff);
  for (let i = 0; i < entryCount; i++) {
    const entry = ifdOff + 2 + i * 12;
    if (entry + 12 > end) break;
    if (readU16(entry) === 0x0112) {
      return readU16(entry + 8);
    }
  }
  return 1;
}

function parseJpegHeader(bytes: Uint8Array): ImageDimensions | null {
  const len = bytes.length;
  let offset = 2;
  let orientation = 1;
  while (offset + 4 <= len) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < len && bytes[offset] === 0xff) offset += 1;
    if (offset >= len) break;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > len) break;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2) break;
    if (marker === 0xe1 && orientation === 1) {
      const segEnd = Math.min(len, offset + segLen);
      orientation = parseExifOrientation(bytes, offset + 2, segEnd);
    }
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (offset + 7 > len) return null;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width <= 0 || height <= 0) return null;
      return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
    }
    offset += segLen;
  }
  return null;
}

function readU32BE(bytes: Uint8Array, off: number): number {
  return ((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3]) >>> 0;
}
