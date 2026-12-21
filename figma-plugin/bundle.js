
var FISH_BUNDLE_MANIFEST = "export.json";

var CRC_TABLE = null;

function utf8Length(text) {
  var len = 0;
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      var low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        len += 4;
        i++;
        continue;
      }
    }
    if (code < 0x80) len += 1;
    else if (code < 0x800) len += 2;
    else len += 3;
  }
  return len;
}

function utf8(text) {
  var out = new Uint8Array(utf8Length(text));
  var at = 0;
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      var low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) out[at++] = code;
    else if (code < 0x800) {
      out[at++] = 0xc0 | (code >> 6);
      out[at++] = 0x80 | (code & 0x3f);
    } else if (code < 0x10000) {
      out[at++] = 0xe0 | (code >> 12);
      out[at++] = 0x80 | ((code >> 6) & 0x3f);
      out[at++] = 0x80 | (code & 0x3f);
    } else {
      out[at++] = 0xf0 | (code >> 18);
      out[at++] = 0x80 | ((code >> 12) & 0x3f);
      out[at++] = 0x80 | ((code >> 6) & 0x3f);
      out[at++] = 0x80 | (code & 0x3f);
    }
  }
  return out;
}

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  var table = new Uint32Array(256);
  for (var i = 0; i < 256; i++) {
    var c = i;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  CRC_TABLE = table;
  return table;
}

function crc32Update(crc, bytes) {
  var table = crcTable();
  for (var i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

function crc32(bytes) {
  return (crc32Update(0xffffffff, bytes) ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff,
    date: (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff
  };
}

function makeZipLocalHeader(name, crc, size, stamp) {
  var header = new Uint8Array(30 + name.length);
  var view = new DataView(header.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, stamp.time, true);
  view.setUint16(12, stamp.date, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, name.length, true);
  header.set(name, 30);
  return header;
}

function makeZipCentralHeader(name, crc, size, offset, stamp) {
  var directory = new Uint8Array(46 + name.length);
  var dir = new DataView(directory.buffer);
  dir.setUint32(0, 0x02014b50, true);
  dir.setUint16(4, 20, true);
  dir.setUint16(6, 20, true);
  dir.setUint16(8, 0, true);
  dir.setUint16(10, 0, true);
  dir.setUint16(12, stamp.time, true);
  dir.setUint16(14, stamp.date, true);
  dir.setUint32(16, crc, true);
  dir.setUint32(20, size, true);
  dir.setUint32(24, size, true);
  dir.setUint16(28, name.length, true);
  dir.setUint32(42, offset, true);
  directory.set(name, 46);
  return directory;
}

function makeZipEndRecord(count, centralSize, offset) {
  var end = new Uint8Array(22);
  var endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, count, true);
  endView.setUint16(10, count, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return end;
}

function buildStoredZip(entries, now) {
  var stamp = dosDateTime(now || new Date());
  var parts = [];
  var central = [];
  var offset = 0;

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    var name = utf8(entry.path);
    var crc = crc32(entry.bytes);
    var header = makeZipLocalHeader(name, crc, entry.bytes.length, stamp);
    var directory = makeZipCentralHeader(name, crc, entry.bytes.length, offset, stamp);
    parts.push(header, entry.bytes);
    central.push(directory);
    offset += header.length + entry.bytes.length;
  }

  var centralSize = 0;
  for (var c = 0; c < central.length; c++) centralSize += central[c].length;
  var end = makeZipEndRecord(central.length, centralSize, offset);

  var total = offset + centralSize + end.length;
  var out = new Uint8Array(total);
  var at = 0;
  for (var p = 0; p < parts.length; p++) { out.set(parts[p], at); at += parts[p].length; }
  for (var j = 0; j < central.length; j++) { out.set(central[j], at); at += central[j].length; }
  out.set(end, at);
  return out;
}

function imageExt(bytes) {
  if (bytes && bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes && bytes.length > 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "gif";
  return "png";
}

var IMAGE_MIMES = { png: "image/png", jpg: "image/jpeg", gif: "image/gif" };

function assetPath(ref, bytes) {
  return "assets/" + ref + "." + imageExt(bytes);
}

function buildBundle(envelope, imageBytes) {
  var entries = [];
  for (var ref in envelope.images) {
    var bytes = imageBytes[ref];
    if (!bytes) continue;
    envelope.images[ref] = assetPath(ref, bytes);
    entries.push({ path: envelope.images[ref], bytes: bytes });
  }

  var manifest = utf8(JSON.stringify(envelope));
  entries.unshift({ path: FISH_BUNDLE_MANIFEST, bytes: manifest });
  return buildStoredZip(entries);
}

var COPY_TEXT_LIMIT = 8 * 1024 * 1024;

function buildCopyText(envelope, imageBytes) {
  for (var ref in envelope.images) {
    var bytes = imageBytes[ref];
    if (!bytes) {
      delete envelope.images[ref];
      continue;
    }
    envelope.images[ref] = "data:" + IMAGE_MIMES[imageExt(bytes)] + ";base64," + encodeBase64(bytes);
  }
  return JSON.stringify(envelope);
}

function createArchiveReceiver(post) {
  var pieces = {};
  var total = 0;
  var asked = -1;

  function accept(msg) {
    total = msg.total || total;
    if (typeof msg.chunk !== "string" || typeof msg.offset !== "number") return;
    if (pieces[msg.offset]) return;
    pieces[msg.offset] = decodeBase64(msg.chunk);
  }

  function firstGap() {
    var at = 0;
    while (at < total && pieces[at]) at += pieces[at].length;
    return at;
  }

  return {
    chunk: accept,

    exported: function (msg) {
      var size = msg.size || total;
      var gap = firstGap();
      if (gap < size) {
        if (asked !== gap) {
          asked = gap;
          post({ type: "archive-need", from: gap });
        }
        return null;
      }

      var out = [];
      var at = 0;
      while (at < size) {
        out.push(pieces[at]);
        at += pieces[at].length;
      }
      return out;
    },

    received: function () {
      var n = 0;
      for (var key in pieces) n += pieces[key].length;
      return { bytes: n, total: total, parts: Object.keys(pieces).length };
    },

    reset: function () {
      pieces = {};
      total = 0;
      asked = -1;
    }
  };
}

function createBundleReceiver(now) {
  var stamp = dosDateTime(now || new Date());
  var zipParts = [];
  var centralParts = [];
  var offset = 0;
  var totalEntries = 0;
  var completedEntries = 0;
  var receivedBytes = 0;
  var current = null;

  function reset(nextNow) {
    stamp = dosDateTime(nextNow || new Date());
    zipParts = [];
    centralParts = [];
    offset = 0;
    totalEntries = 0;
    completedEntries = 0;
    receivedBytes = 0;
    current = null;
  }

  function begin(msg) {
    reset();
    totalEntries = (msg && msg.totalEntries) || 0;
  }

  function beginEntry(path) {
    current = {
      path: path,
      chunks: [],
      crc: 0xffffffff,
      size: 0
    };
  }

  function pushBytes(bytes) {
    if (!current || !bytes || bytes.length === 0) return;
    current.chunks.push(bytes);
    current.crc = crc32Update(current.crc, bytes);
    current.size += bytes.length;
    receivedBytes += bytes.length;
  }

  function endEntry() {
    if (!current) return;
    var name = utf8(current.path);
    var crc = (current.crc ^ 0xffffffff) >>> 0;
    var header = makeZipLocalHeader(name, crc, current.size, stamp);
    var directory = makeZipCentralHeader(name, crc, current.size, offset, stamp);
    zipParts.push(header);
    for (var i = 0; i < current.chunks.length; i++) zipParts.push(current.chunks[i]);
    centralParts.push(directory);
    offset += header.length + current.size;
    completedEntries += 1;
    current = null;
  }

  return {
    begin: begin,

    entryBegin: function (msg) {
      if (msg && typeof msg.path === "string") beginEntry(msg.path);
    },

    entryChunk: function (msg) {
      if (msg && typeof msg.chunk === "string") pushBytes(decodeBase64(msg.chunk));
    },

    entryEnd: function () {
      endEntry();
    },

    textBegin: function (msg) {
      if (msg && typeof msg.path === "string") beginEntry(msg.path);
    },

    textChunk: function (msg) {
      if (msg && typeof msg.text === "string") pushBytes(utf8(msg.text));
    },

    textEnd: function () {
      endEntry();
    },

    finish: function () {
      if (current) endEntry();
      var centralSize = 0;
      for (var c = 0; c < centralParts.length; c++) centralSize += centralParts[c].length;
      var end = makeZipEndRecord(centralParts.length, centralSize, offset);
      var parts = zipParts.concat(centralParts, [end]);
      var size = offset + centralSize + end.length;
      return { parts: parts, size: size, entries: centralParts.length };
    },

    received: function () {
      return { bytes: receivedBytes, entries: completedEntries, totalEntries: totalEntries };
    },

    reset: reset
  };
}

function decodeBase64(text) {
  var binary = atob(text);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

var POST_CHUNK = 3 * 1024 * 1024;
var STREAM_CHUNK = 512 * 1024;
var TEXT_CHUNK = 512 * 1024;

function postArchive(post, archive, imageCount, from, chunkSize, doneType) {
  var size = chunkSize || POST_CHUNK;
  var parts = Math.ceil(archive.length / size);
  var start = from || 0;
  if (start === 0) {
    post({ type: "archive-begin", total: archive.length, parts: parts });
  }
  for (var offset = start; offset < archive.length; offset += size) {
    post({
      type: "archive-chunk",
      offset: offset,
      total: archive.length,
      chunk: encodeBase64(archive.subarray(offset, Math.min(offset + size, archive.length)))
    });
  }
  post({ type: doneType || "exported", images: imageCount, size: archive.length, parts: parts });
}

function encodeBase64(bytes) {
  var CHUNK = 0x8000;
  var binary = "";
  for (var i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FISH_BUNDLE_MANIFEST: FISH_BUNDLE_MANIFEST,
    POST_CHUNK: POST_CHUNK,
    STREAM_CHUNK: STREAM_CHUNK,
    TEXT_CHUNK: TEXT_CHUNK,
    COPY_TEXT_LIMIT: COPY_TEXT_LIMIT,
    createArchiveReceiver: createArchiveReceiver,
    createBundleReceiver: createBundleReceiver,
    decodeBase64: decodeBase64,
    postArchive: postArchive,
    encodeBase64: encodeBase64,
    utf8: utf8,
    buildStoredZip: buildStoredZip,
    buildBundle: buildBundle,
    buildCopyText: buildCopyText,
    assetPath: assetPath,
    imageExt: imageExt,
    crc32: crc32,
    crc32Update: crc32Update
  };
}
