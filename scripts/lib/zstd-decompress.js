const ZSTD_MAGIC = 0xfd2fb528;
const SKIPPABLE_MAGIC_MASK = 0xfffffff0;
const SKIPPABLE_MAGIC_BASE = 0x184d2a50;

const LL_DEFAULT = [
  4, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 1, 1, 1, 1, 1,
  -1, -1, -1, -1
];
const ML_DEFAULT = [
  1, 4, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, -1
];
const OF_DEFAULT = [
  1, 1, 1, 1, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1
];

const LL_BASE = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 64, 128,
  256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536
];
const LL_BITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 3, 4, 6, 7, 8, 9, 10, 11, 12,
  13, 14, 15, 16
];
const ML_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
  29, 30, 31, 32, 33, 34, 35, 37, 39, 41, 43, 47, 51, 59, 67, 83, 99, 131, 259, 515, 1027, 2051,
  4099, 8195, 16387, 32771, 65539
];
const ML_BITS = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16
];

function u32le(src, p) {
  return (src[p] | (src[p + 1] << 8) | (src[p + 2] << 16) | (src[p + 3] << 24)) >>> 0;
}

function highBit(v) {
  return 31 - Math.clz32(v);
}

function buildFseTable(norm, log) {
  const size = 1 << log;
  const sym = new Uint8Array(size);
  const nb = new Uint8Array(size);
  const base = new Int32Array(size);
  const symNext = new Uint16Array(norm.length);
  let high = size;
  for (let s = 0; s < norm.length; s++) {
    const c = norm[s];
    if (c === -1) {
      sym[--high] = s;
      symNext[s] = 1;
    } else {
      symNext[s] = c;
    }
  }
  const step = (size >> 1) + (size >> 3) + 3;
  const mask = size - 1;
  let idx = 0;
  for (let s = 0; s < norm.length; s++) {
    const c = norm[s];
    for (let i = 0; i < c; i++) {
      sym[idx] = s;
      do {
        idx = (idx + step) & mask;
      } while (idx >= high);
    }
  }
  for (let i = 0; i < size; i++) {
    const s = sym[i];
    const nextState = symNext[s]++;
    const bits = log - highBit(nextState);
    nb[i] = bits;
    base[i] = (nextState << bits) - size;
  }
  return { log, sym, nb, base };
}

function buildRleFseTable(symbol) {
  return {
    log: 0,
    sym: new Uint8Array([symbol]),
    nb: new Uint8Array([0]),
    base: new Int32Array([0])
  };
}

let preLl = null;
let preMl = null;
let preOf = null;
function initPredefined() {
  if (preLl) return;
  preLl = buildFseTable(LL_DEFAULT, 6);
  preMl = buildFseTable(ML_DEFAULT, 6);
  preOf = buildFseTable(OF_DEFAULT, 5);
}

function readFseNCount(src, pos, end, maxSym, maxLog) {
  let bitPos = 0;
  let buf = 0;
  let cnt = 0;
  let cur = pos;
  const refill = () => {
    while (cnt <= 24 && cur < end) {
      buf = (buf | (src[cur++] << cnt)) >>> 0;
      cnt += 8;
    }
  };
  const consume = (n) => {
    buf >>>= n;
    cnt -= n;
    bitPos += n;
  };
  refill();
  const log = (buf & 15) + 5;
  if (log > maxLog) throw new Error("zstd: FSE log too large");
  consume(4);
  let remaining = (1 << log) + 1;
  let threshold = 1 << log;
  let nbBits = log + 1;
  let previous0 = false;
  const norm = [];
  let s = 0;
  while (remaining > 1 && s <= maxSym) {
    refill();
    if (previous0) {
      let rep = 0;
      while ((buf & 3) === 3) {
        rep += 3;
        consume(2);
        refill();
      }
      rep += buf & 3;
      consume(2);
      for (let i = 0; i < rep && s <= maxSym; i++) {
        norm.push(0);
        s++;
      }
      previous0 = false;
      continue;
    }
    const max = 2 * threshold - 1 - remaining;
    const lowMask = threshold - 1;
    let count;
    if ((buf & lowMask) < max) {
      count = buf & lowMask;
      consume(nbBits - 1);
    } else {
      count = buf & (2 * threshold - 1);
      if (count >= threshold) count -= max;
      consume(nbBits);
    }
    count -= 1;
    remaining -= count < 0 ? -count : count;
    norm.push(count);
    s++;
    previous0 = count === 0;
    while (remaining < threshold) {
      nbBits -= 1;
      threshold >>= 1;
    }
  }
  if (remaining !== 1) throw new Error("zstd: bad FSE table");
  const bytesRead = (bitPos + 7) >> 3;
  return { table: buildFseTable(norm, log), nextPos: pos + bytesRead };
}

function rbsInit(src, start, end) {
  if (end <= start) throw new Error("zstd: empty bitstream");
  const last = src[end - 1];
  if (last === 0) throw new Error("zstd: bad sentinel");
  const totalBits = (end - start - 1) * 8 + highBit(last);
  return { src, start, nextBit: totalBits, rem: totalBits, buf: 0, cnt: 0 };
}

function rbsRefill(bs) {
  while (bs.cnt <= 24 && bs.nextBit > 0) {
    const idx = bs.nextBit - 1;
    const avail = (idx & 7) + 1;
    const b = bs.src[bs.start + (idx >> 3)] & ((1 << avail) - 1);
    bs.buf = ((bs.buf << avail) | b) >>> 0;
    bs.cnt += avail;
    bs.nextBit -= avail;
  }
}

function rbsRead(bs, n) {
  if (n === 0) return 0;
  if (n > 24) {
    const hi = rbsRead(bs, n - 16);
    return hi * 65536 + rbsRead(bs, 16);
  }
  if (bs.cnt < n) rbsRefill(bs);
  if (bs.cnt < n) throw new Error("zstd: bitstream underflow");
  bs.cnt -= n;
  const v = (bs.buf >>> bs.cnt) & ((1 << n) - 1);
  bs.buf = bs.cnt ? bs.buf & ((1 << bs.cnt) - 1) : 0;
  bs.rem -= n;
  return v;
}

function buildHufTable(weights) {
  let sum = 0;
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w > 11) throw new Error("zstd: bad Huffman weight");
    if (w > 0) sum += 1 << (w - 1);
  }
  if (sum === 0) throw new Error("zstd: empty Huffman weights");
  const maxBits = highBit(sum) + 1;
  const left = (1 << maxBits) - sum;
  if (left <= 0 || (left & (left - 1)) !== 0) throw new Error("zstd: bad Huffman sum");
  const lastW = highBit(left) + 1;
  const totalSyms = weights.length + 1;
  const lens = new Uint8Array(totalSyms);
  const rank = new Uint32Array(maxBits + 1);
  for (let i = 0; i < weights.length; i++) {
    const w = weights[i];
    if (w > 0) {
      const l = maxBits + 1 - w;
      lens[i] = l;
      rank[l]++;
    }
  }
  const lastL = maxBits + 1 - lastW;
  lens[weights.length] = lastL;
  rank[lastL]++;
  const size = 1 << maxBits;
  const table = new Uint16Array(size);
  let cur = 0;
  for (let l = maxBits; l >= 1; l--) {
    const span = 1 << (maxBits - l);
    for (let s = 0; s < totalSyms; s++) {
      if (lens[s] === l) {
        table.fill(s | (l << 8), cur, cur + span);
        cur += span;
      }
    }
  }
  return { maxBits, table };
}

function readHufTree(src, pos, end) {
  const header = src[pos++];
  const weights = [];
  let nextPos = pos;
  if (header >= 128) {
    const count = header - 127;
    const bytes = (count + 1) >> 1;
    if (pos + bytes > end) throw new Error("zstd: truncated Huffman weights");
    for (let i = 0; i < count; i++) {
      const b = src[pos + (i >> 1)];
      weights.push((i & 1) === 0 ? b >> 4 : b & 15);
    }
    nextPos = pos + bytes;
  } else {
    const wEnd = pos + header;
    if (wEnd > end) throw new Error("zstd: truncated Huffman FSE");
    const fse = readFseNCount(src, pos, wEnd, 255, 6);
    const { table } = fse;
    const bs = rbsInit(src, fse.nextPos, wEnd);
    let s1 = rbsRead(bs, table.log);
    let s2 = rbsRead(bs, table.log);
    for (;;) {
      weights.push(table.sym[s1]);
      const nb1 = table.nb[s1];
      if (bs.rem < nb1) {
        weights.push(table.sym[s2]);
        break;
      }
      s1 = table.base[s1] + rbsRead(bs, nb1);
      weights.push(table.sym[s2]);
      const nb2 = table.nb[s2];
      if (bs.rem < nb2) {
        weights.push(table.sym[s1]);
        break;
      }
      s2 = table.base[s2] + rbsRead(bs, nb2);
    }
    nextPos = wEnd;
  }
  return { huf: buildHufTable(weights), nextPos };
}

function decodeHufStream(src, start, end, huf, out, outStart, outLen) {
  const bs = rbsInit(src, start, end);
  const { maxBits, table } = huf;
  const mask = (1 << maxBits) - 1;
  let op = outStart;
  const oEnd = outStart + outLen;
  while (op < oEnd) {
    if (bs.cnt < maxBits) rbsRefill(bs);
    const idx =
      bs.cnt >= maxBits
        ? (bs.buf >>> (bs.cnt - maxBits)) & mask
        : (bs.buf << (maxBits - bs.cnt)) & mask;
    const entry = table[idx];
    const bits = entry >> 8;
    if (bits > bs.rem) throw new Error("zstd: Huffman underflow");
    out[op++] = entry & 255;
    bs.cnt -= bits;
    bs.rem -= bits;
    bs.buf = bs.cnt ? bs.buf & ((1 << bs.cnt) - 1) : 0;
  }
  if (bs.rem !== 0) throw new Error("zstd: Huffman trailing bits");
}

function decodeLiterals(src, pos, end, prevHuf) {
  const b0 = src[pos];
  const type = b0 & 3;
  const fmt = (b0 >> 2) & 3;
  let huf = prevHuf;
  if (type === 0 || type === 1) {
    let regen;
    let hdr;
    if (fmt === 0 || fmt === 2) {
      regen = b0 >> 3;
      hdr = 1;
    } else if (fmt === 1) {
      regen = (b0 | (src[pos + 1] << 8)) >> 4;
      hdr = 2;
    } else {
      regen = (b0 | (src[pos + 1] << 8) | (src[pos + 2] << 16)) >> 4;
      hdr = 3;
    }
    const p = pos + hdr;
    if (type === 0) {
      if (p + regen > end) throw new Error("zstd: truncated raw literals");
      return { lit: src.subarray(p, p + regen), huf, nextPos: p + regen };
    }
    if (p >= end) throw new Error("zstd: truncated RLE literal");
    const lit = new Uint8Array(regen);
    lit.fill(src[p]);
    return { lit, huf, nextPos: p + 1 };
  }
  let regen;
  let comp;
  let hdr;
  if (fmt === 0 || fmt === 1) {
    const v = b0 | (src[pos + 1] << 8) | (src[pos + 2] << 16);
    regen = (v >> 4) & 0x3ff;
    comp = v >>> 14;
    hdr = 3;
  } else if (fmt === 2) {
    const v = u32le(src, pos);
    regen = (v >>> 4) & 0x3fff;
    comp = v >>> 18;
    hdr = 4;
  } else {
    const v = u32le(src, pos);
    regen = (v >>> 4) & 0x3ffff;
    comp = ((v >>> 22) & 0x3ff) | (src[pos + 4] << 10);
    hdr = 5;
  }
  const litStart = pos + hdr;
  const litEnd = litStart + comp;
  if (litEnd > end) throw new Error("zstd: truncated compressed literals");
  let dataStart = litStart;
  if (type === 2) {
    const res = readHufTree(src, litStart, litEnd);
    huf = res.huf;
    dataStart = res.nextPos;
  } else if (!huf) {
    throw new Error("zstd: missing Huffman table");
  }
  const out = new Uint8Array(regen);
  if (fmt === 0) {
    decodeHufStream(src, dataStart, litEnd, huf, out, 0, regen);
  } else {
    if (dataStart + 6 > litEnd) throw new Error("zstd: truncated jump table");
    const s1 = src[dataStart] | (src[dataStart + 1] << 8);
    const s2 = src[dataStart + 2] | (src[dataStart + 3] << 8);
    const s3 = src[dataStart + 4] | (src[dataStart + 5] << 8);
    const p1 = dataStart + 6;
    const p2 = p1 + s1;
    const p3 = p2 + s2;
    const p4 = p3 + s3;
    if (p4 > litEnd) throw new Error("zstd: bad jump table");
    const q = (regen + 3) >> 2;
    decodeHufStream(src, p1, p2, huf, out, 0, q);
    decodeHufStream(src, p2, p3, huf, out, q, q);
    decodeHufStream(src, p3, p4, huf, out, q * 2, q);
    decodeHufStream(src, p4, litEnd, huf, out, q * 3, regen - q * 3);
  }
  return { lit: out, huf, nextPos: litEnd };
}

function readSeqTable(src, pos, end, mode, prev, predef, maxSym, maxLog) {
  if (mode === 0) return { table: predef, nextPos: pos };
  if (mode === 1) return { table: buildRleFseTable(src[pos]), nextPos: pos + 1 };
  if (mode === 2) return readFseNCount(src, pos, end, maxSym, maxLog);
  if (!prev) throw new Error("zstd: missing repeat FSE table");
  return { table: prev, nextPos: pos };
}

export function zstdDecompress(src) {
  if (!(src instanceof Uint8Array) || src.length === 0) throw new Error("zstd: invalid input");
  initPredefined();
  const chunks = [];
  let totalOut = 0;
  let pos = 0;
  while (pos < src.length) {
    if (pos + 4 > src.length) throw new Error("zstd: truncated frame header");
    const magic = u32le(src, pos);
    pos += 4;
    if (((magic & SKIPPABLE_MAGIC_MASK) >>> 0) === SKIPPABLE_MAGIC_BASE) {
      if (pos + 4 > src.length) throw new Error("zstd: truncated skippable frame");
      const skip = u32le(src, pos);
      pos += 4 + skip;
      if (pos > src.length) throw new Error("zstd: truncated skippable payload");
      continue;
    }
    if (magic !== ZSTD_MAGIC) throw new Error("zstd: bad magic");
    if (pos >= src.length) throw new Error("zstd: truncated frame descriptor");
    const fhd = src[pos++];
    const fcsFlag = (fhd >> 6) & 3;
    const singleSeg = (fhd >> 5) & 1;
    if ((fhd >> 3) & 1) throw new Error("zstd: reserved bit set");
    const hasChecksum = (fhd >> 2) & 1;
    const dictFlag = fhd & 3;
    if (!singleSeg) pos += 1;
    const dictBytes = dictFlag === 3 ? 4 : dictFlag;
    for (let i = 0; i < dictBytes; i++) {
      if (src[pos++] !== 0) throw new Error("zstd: dictionaries unsupported");
    }
    let fcs = -1;
    if (fcsFlag === 0) {
      if (singleSeg) fcs = src[pos++];
    } else if (fcsFlag === 1) {
      fcs = (src[pos] | (src[pos + 1] << 8)) + 256;
      pos += 2;
    } else if (fcsFlag === 2) {
      fcs = u32le(src, pos);
      pos += 4;
    } else {
      fcs = u32le(src, pos) + u32le(src, pos + 4) * 4294967296;
      pos += 8;
    }
    let out = new Uint8Array(fcs >= 0 ? fcs : 4096);
    let outPos = 0;
    const ensure = (n) => {
      if (outPos + n <= out.length) return;
      let cap = out.length || 4096;
      while (cap < outPos + n) cap *= 2;
      const grown = new Uint8Array(cap);
      grown.set(out.subarray(0, outPos));
      out = grown;
    };
    let rep1 = 1;
    let rep2 = 4;
    let rep3 = 8;
    let huf = null;
    let llT = null;
    let ofT = null;
    let mlT = null;
    let last = 0;
    do {
      if (pos + 3 > src.length) throw new Error("zstd: truncated block header");
      const bh = src[pos] | (src[pos + 1] << 8) | (src[pos + 2] << 16);
      pos += 3;
      last = bh & 1;
      const bType = (bh >> 1) & 3;
      const bSize = bh >>> 3;
      if (bType === 0) {
        if (pos + bSize > src.length) throw new Error("zstd: truncated raw block");
        ensure(bSize);
        out.set(src.subarray(pos, pos + bSize), outPos);
        outPos += bSize;
        pos += bSize;
      } else if (bType === 1) {
        if (pos >= src.length) throw new Error("zstd: truncated RLE block");
        ensure(bSize);
        out.fill(src[pos++], outPos, outPos + bSize);
        outPos += bSize;
      } else if (bType === 2) {
        const bEnd = pos + bSize;
        if (bEnd > src.length) throw new Error("zstd: truncated compressed block");
        const lr = decodeLiterals(src, pos, bEnd, huf);
        huf = lr.huf;
        const lit = lr.lit;
        let sp = lr.nextPos;
        let litPos = 0;
        const nb0 = src[sp++];
        let numSeq;
        if (nb0 === 0) {
          numSeq = 0;
        } else if (nb0 < 128) {
          numSeq = nb0;
        } else if (nb0 < 255) {
          numSeq = ((nb0 - 128) << 8) + src[sp++];
        } else {
          numSeq = src[sp] + (src[sp + 1] << 8) + 0x7f00;
          sp += 2;
        }
        if (numSeq > 0) {
          const modes = src[sp++];
          const rLl = readSeqTable(src, sp, bEnd, (modes >> 6) & 3, llT, preLl, 35, 9);
          llT = rLl.table;
          const rOf = readSeqTable(src, rLl.nextPos, bEnd, (modes >> 4) & 3, ofT, preOf, 31, 8);
          ofT = rOf.table;
          const rMl = readSeqTable(src, rOf.nextPos, bEnd, (modes >> 2) & 3, mlT, preMl, 52, 9);
          mlT = rMl.table;
          const bs = rbsInit(src, rMl.nextPos, bEnd);
          let llS = rbsRead(bs, llT.log);
          let ofS = rbsRead(bs, ofT.log);
          let mlS = rbsRead(bs, mlT.log);
          for (let i = 0; i < numSeq; i++) {
            const ofCode = ofT.sym[ofS];
            const mlCode = mlT.sym[mlS];
            const llCode = llT.sym[llS];
            const ofExtra = rbsRead(bs, ofCode);
            const ofVal = (ofCode < 31 ? 1 << ofCode : 2147483648) + ofExtra;
            const ml = ML_BASE[mlCode] + rbsRead(bs, ML_BITS[mlCode]);
            const ll = LL_BASE[llCode] + rbsRead(bs, LL_BITS[llCode]);
            if (i + 1 < numSeq) {
              llS = llT.base[llS] + rbsRead(bs, llT.nb[llS]);
              mlS = mlT.base[mlS] + rbsRead(bs, mlT.nb[mlS]);
              ofS = ofT.base[ofS] + rbsRead(bs, ofT.nb[ofS]);
            }
            let offset;
            if (ofVal > 3) {
              offset = ofVal - 3;
              rep3 = rep2;
              rep2 = rep1;
              rep1 = offset;
            } else if (ll > 0) {
              if (ofVal === 1) {
                offset = rep1;
              } else if (ofVal === 2) {
                offset = rep2;
                rep2 = rep1;
                rep1 = offset;
              } else {
                offset = rep3;
                rep3 = rep2;
                rep2 = rep1;
                rep1 = offset;
              }
            } else if (ofVal === 1) {
              offset = rep2;
              rep2 = rep1;
              rep1 = offset;
            } else if (ofVal === 2) {
              offset = rep3;
              rep3 = rep2;
              rep2 = rep1;
              rep1 = offset;
            } else {
              offset = rep1 - 1;
              if (offset <= 0) throw new Error("zstd: invalid offset");
              rep3 = rep2;
              rep2 = rep1;
              rep1 = offset;
            }
            if (litPos + ll > lit.length) throw new Error("zstd: literal overrun");
            ensure(ll + ml);
            if (ll > 0) {
              out.set(lit.subarray(litPos, litPos + ll), outPos);
              litPos += ll;
              outPos += ll;
            }
            if (offset > outPos) throw new Error("zstd: offset before start");
            let from = outPos - offset;
            for (let k = 0; k < ml; k++) out[outPos++] = out[from++];
          }
          if (bs.rem !== 0) throw new Error("zstd: sequence trailing bits");
        }
        const tail = lit.length - litPos;
        if (tail > 0) {
          ensure(tail);
          out.set(lit.subarray(litPos), outPos);
          outPos += tail;
        }
        pos = bEnd;
      } else {
        throw new Error("zstd: reserved block type");
      }
    } while (!last);
    if (fcs >= 0 && outPos !== fcs) throw new Error("zstd: content size mismatch");
    if (hasChecksum) {
      if (pos + 4 > src.length) throw new Error("zstd: truncated checksum");
      pos += 4;
    }
    const frameOut = outPos === out.length ? out : out.subarray(0, outPos);
    chunks.push(frameOut);
    totalOut += frameOut.length;
  }
  if (chunks.length === 1) return chunks[0];
  const merged = new Uint8Array(totalOut);
  let at = 0;
  for (const c of chunks) {
    merged.set(c, at);
    at += c.length;
  }
  return merged;
}
