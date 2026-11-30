
var FISH_BUNDLE_MANIFEST = "export.json";

var CRC_TABLE = null;

function utf8(text) {
  var bytes = [];
  for (var i = 0; i < text.length; i++) {
    var code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      var low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(bytes);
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

function crc32(bytes) {
  var table = crcTable();
  var crc = 0xffffffff;
  for (var i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  return {
    time: ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff,
    date: (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff
  };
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

    var header = new Uint8Array(30 + name.length);
    var view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, stamp.time, true);
    view.setUint16(12, stamp.date, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, entry.bytes.length, true);
    view.setUint32(22, entry.bytes.length, true);
    view.setUint16(26, name.length, true);
    header.set(name, 30);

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
    dir.setUint32(20, entry.bytes.length, true);
    dir.setUint32(24, entry.bytes.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    directory.set(name, 46);

    parts.push(header, entry.bytes);
    central.push(directory);
    offset += header.length + entry.bytes.length;
  }

  var centralSize = 0;
  for (var c = 0; c < central.length; c++) centralSize += central[c].length;

  var end = new Uint8Array(22);
  var endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, central.length, true);
  endView.setUint16(10, central.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  var total = parts.reduce(function (sum, part) { return sum + part.length; }, 0) + centralSize + end.length;
  var out = new Uint8Array(total);
  var at = 0;
  for (var i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; }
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

function decodeBase64(text) {
  var binary = atob(text);
  var bytes = new Uint8Array(binary.length);
  for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

var POST_CHUNK = 3 * 1024 * 1024;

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
    COPY_TEXT_LIMIT: COPY_TEXT_LIMIT,
    createArchiveReceiver: createArchiveReceiver,
    decodeBase64: decodeBase64,
    postArchive: postArchive,
    encodeBase64: encodeBase64,
    utf8: utf8,
    buildStoredZip: buildStoredZip,
    buildBundle: buildBundle,
    buildCopyText: buildCopyText,
    assetPath: assetPath,
    imageExt: imageExt,
    crc32: crc32
  };
}
