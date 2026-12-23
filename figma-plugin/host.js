
figma.showUI(__html__, { width: 380, height: 460, themeColors: true });

var lastArchive = null;
var pendingAck = null;

var SCOPES = {
  selection: function () {
    return [pageGroup(figma.currentPage, figma.currentPage.selection.slice())];
  },
  page: function () {
    return [pageGroup(figma.currentPage, figma.currentPage.children.slice())];
  },
  file: function () {
    return figma.root.children.map(function (page) {
      return pageGroup(page, page.children.slice());
    });
  }
};

function collectFlowStartingPoints(page) {
  var raw = page && page.flowStartingPoints;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var pt = raw[i];
    if (pt && typeof pt.nodeId === "string" && pt.nodeId) {
      var entry = { nodeId: pt.nodeId };
      if (typeof pt.name === "string" && pt.name) entry.name = pt.name;
      out.push(entry);
    }
  }
  return out.length > 0 ? out : undefined;
}

function pageGroup(page, nodes) {
  var group = { id: page.id, name: page.name, nodes: nodes, backgroundColor: pageBackground(page) };
  var flows = collectFlowStartingPoints(page);
  if (flows) group.flowStartingPoints = flows;
  var protoBg = solidPaintColor(page && page.prototypeBackgrounds);
  if (protoBg) group.prototypeBackground = protoBg;
  return group;
}

function waitAck(useAck) {
  if (!useAck) return Promise.resolve();
  return new Promise(function (resolve) {
    pendingAck = resolve;
  });
}

figma.ui.onmessage = async function (message) {
  var msg = message || {};
  try {
    if (msg.type === "bundle-ack") {
      if (pendingAck) {
        var resume = pendingAck;
        pendingAck = null;
        resume();
      }
      return;
    }
    if (msg.type === "scopes") {
      figma.ui.postMessage(await describeScopes());
      return;
    }
    if (msg.type === "export") {
      await runExport(msg.scope, msg.images !== false, msg.ack === true);
      return;
    }
    if (msg.type === "copy") {
      var copyMessage = await runCopy(msg.scope, msg.images !== false);
      if (copyMessage) figma.ui.postMessage(copyMessage);
      return;
    }
    if (msg.type === "archive-need" && lastArchive !== null) {
      postArchive(
        function (message) { figma.ui.postMessage(message); },
        lastArchive.bytes,
        lastArchive.imageCount,
        msg.from || 0,
        POST_CHUNK,
        lastArchive.doneType
      );
      return;
    }
    if (msg.type === "close") {
      pendingAck = null;
      lastArchive = null;
      figma.closePlugin();
    }
  } catch (err) {
    pendingAck = null;
    figma.ui.postMessage({ type: "failed", message: String((err && err.message) || err) });
  }
};

async function resolveScope(scope) {
  if (scope === "file" && typeof figma.loadAllPagesAsync === "function") {
    await figma.loadAllPagesAsync();
  }

  if (scope !== "selection" && isSlidesDeck()) return [pageGroup(figma.currentPage, slideRoots())];

  var pick = SCOPES[scope] || SCOPES.selection;
  var groups = pick();
  var total = 0;
  for (var i = 0; i < groups.length; i++) total += groups[i].nodes.length;
  if (total === 0) {
    throw new Error("There is nothing on this page to export — select a frame, or pick another scope.");
  }
  return groups;
}

function isSlidesDeck() {
  if (figma.editorType !== "slides") return false;
  var children = figma.currentPage.children || [];
  for (var i = 0; i < children.length; i++) {
    if (children[i].type === "SLIDE_GRID") return true;
  }
  return false;
}

function slideRoots() {
  if (typeof figma.getCanvasGrid !== "function") return [];
  var grid = figma.getCanvasGrid() || [];
  var slides = [];
  for (var r = 0; r < grid.length; r++) {
    for (var c = 0; c < grid[r].length; c++) {
      var cell = grid[r][c];
      if (cell && cell.type === "SLIDE") slides.push(cell);
    }
  }
  if (slides.length === 0) {
    throw new Error("This deck has no slides to export yet.");
  }
  return slides;
}

function walkNodes(roots, visit) {
  var stack = [];
  for (var i = roots.length - 1; i >= 0; i--) {
    if (roots[i]) stack.push(roots[i]);
  }
  while (stack.length > 0) {
    var node = stack.pop();
    visit(node);
    var children = node.children;
    if (Array.isArray(children) && children.length > 0) {
      for (var c = children.length - 1; c >= 0; c--) {
        if (children[c]) stack.push(children[c]);
      }
    }
  }
}

function countUnder(nodes) {
  var total = 0;
  walkNodes(nodes, function () { total += 1; });
  return total;
}

function describeFileScope() {
  if (isSlidesDeck()) {
    try {
      var slides = slideRoots();
      return {
        id: "file",
        unit: "slide",
        count: countUnder(slides),
        pages: 1,
        empty: slides.length === 0
      };
    } catch (err) {
      return { id: "file", unit: "slide", count: 0, pages: 0, empty: true };
    }
  }

  var pages = figma.root.children || [];
  if (pages.length === 0) {
    return { id: "file", unit: "layer", count: 0, pages: 0, empty: true };
  }

  var total = 0;
  var hasRootNodes = false;
  try {
    for (var i = 0; i < pages.length; i++) {
      var kids = pages[i].children;
      if (!Array.isArray(kids)) {
        return { id: "file", unit: "layer", count: null, pages: pages.length, empty: false };
      }
      if (kids.length > 0) {
        hasRootNodes = true;
        total += countUnder(kids);
      }
    }
  } catch (err) {
    // Dynamic-page plugins throw when reading `children` on unloaded pages.
    // Avoid calling `loadAllPagesAsync()` here so opening the plugin on a large
    // multi-page file does not pull every page into memory before export.
    return { id: "file", unit: "layer", count: null, pages: pages.length, empty: false };
  }

  return {
    id: "file",
    unit: "layer",
    count: total,
    pages: hasRootNodes ? pages.length : 0,
    empty: !hasRootNodes
  };
}

async function describeScopes() {
  var scopes = [];
  var ids = ["selection", "page"];
  for (var i = 0; i < ids.length; i++) {
    var groups;
    try {
      groups = await resolveScope(ids[i]);
    } catch (err) {
      scopes.push({ id: ids[i], unit: "layer", count: 0, pages: 0, empty: true });
      continue;
    }
    var nodes = [];
    for (var g = 0; g < groups.length; g++) nodes = nodes.concat(groups[g].nodes);
    var deck = isSlidesDeck() && ids[i] !== "selection";
    scopes.push({
      id: ids[i],
      unit: deck ? "slide" : "layer",
      count: countUnder(nodes),
      pages: groups.length,
      empty: nodes.length === 0
    });
  }
  scopes.push(describeFileScope());
  return { type: "scopes", scopes: scopes, deck: isSlidesDeck() };
}

async function resolveVariables() {
  if (!figma.variables || typeof figma.variables.getLocalVariablesAsync !== "function") return null;
  try {
    var variables = await figma.variables.getLocalVariablesAsync();
    var collections = await figma.variables.getLocalVariableCollectionsAsync();
    if (!variables || variables.length === 0) return null;
    return { variables: variables, collections: collections || [] };
  } catch (err) {
    return null;
  }
}

async function resolveStyles() {
  var readers = [
    "getLocalPaintStylesAsync",
    "getLocalTextStylesAsync",
    "getLocalEffectStylesAsync",
    "getLocalGridStylesAsync"
  ];
  var styles = [];
  for (var i = 0; i < readers.length; i++) {
    if (typeof figma[readers[i]] !== "function") continue;
    try {
      var list = await figma[readers[i]]();
      if (Array.isArray(list)) styles = styles.concat(list);
    } catch (err) {
    }
  }
  return styles.length > 0 ? styles : null;
}

function hasAspectRatioProperty(node) {
  try {
    return Boolean(
      node &&
      typeof node === "object" &&
      (node.targetAspectRatio !== undefined ||
        node.preserveRatio !== undefined ||
        node.constrainProportions !== undefined)
    );
  } catch (err) {
    return false;
  }
}

function scanNodes(nodes) {
  var instances = [];
  var counts = {};
  var videoCount = 0;
  var seenVideo = {};
  var posters = [];

  walkNodes(nodes, function (node) {
    if (node.type === "INSTANCE") instances.push(node);

    var lost = UNREADABLE_BY_TYPE[node.type];
    if (lost) {
      for (var k = 0; k < lost.length; k++) {
        if (lost[k] === "preserveRatio" && hasAspectRatioProperty(node)) continue;
        counts[lost[k]] = (counts[lost[k]] || 0) + 1;
      }
    }

    var fills = node.fills;
    if (Array.isArray(fills) && !isMixed(fills)) {
      for (var f = 0; f < fills.length; f++) {
        var fill = fills[f];
        if (!fill || fill.type !== "VIDEO" || fill.visible === false) continue;
        videoCount += 1;
        if (fill.videoHash && !seenVideo[fill.videoHash]) {
          seenVideo[fill.videoHash] = true;
          posters.push({ ref: fill.videoHash, node: node });
        }
      }
    }
  });

  if (videoCount > 0) counts.videoBytes = videoCount;
  return { instances: instances, unreadable: counts, posters: posters };
}

async function buildExportEnvelope(scope) {
  var groups = await resolveScope(scope);
  var nodes = [];
  for (var g = 0; g < groups.length; g++) nodes = nodes.concat(groups[g].nodes);
  var scan = scanNodes(nodes);
  var componentIds = await resolveComponentIds(scan.instances);
  var design = await resolveVariables();
  var styleDefs = await resolveStyles();
  var envelope = buildExport(groups, {
    scope: scope,
    documentId: figma.root.id,
    documentName: figma.root.name,
    exportedAt: new Date().toISOString(),
    ctx: { componentIds: componentIds },
    images: {},
    variables: design ? design.variables : undefined,
    variableCollections: design ? design.collections : undefined,
    styles: styleDefs || undefined,
    unreadable: scan.unreadable
  });
  return { envelope: envelope, posters: scan.posters };
}

async function streamBytesEntry(path, bytes, useAck) {
  figma.ui.postMessage({ type: "bundle-entry-begin", path: path, size: bytes.length });
  for (var offset = 0; offset < bytes.length; offset += STREAM_CHUNK) {
    var end = Math.min(offset + STREAM_CHUNK, bytes.length);
    figma.ui.postMessage({
      type: "bundle-entry-chunk",
      path: path,
      chunk: encodeBase64(bytes.subarray(offset, end))
    });
    if (useAck) await waitAck(true);
  }
  figma.ui.postMessage({ type: "bundle-entry-end", path: path });
  if (useAck) await waitAck(true);
}

async function streamTextEntry(path, text, useAck) {
  figma.ui.postMessage({ type: "bundle-text-begin", path: path });
  var offset = 0;
  while (offset < text.length) {
    var end = Math.min(offset + TEXT_CHUNK, text.length);
    if (end < text.length) {
      var code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    }
    figma.ui.postMessage({
      type: "bundle-text-chunk",
      path: path,
      text: text.slice(offset, end)
    });
    offset = end;
    if (useAck) await waitAck(true);
  }
  figma.ui.postMessage({ type: "bundle-text-end", path: path });
  if (useAck) await waitAck(true);
}

async function runExport(scope, withImages, useAck) {
  lastArchive = null;
  var built = await buildExportEnvelope(scope);
  var envelope = built.envelope;
  var posters = withImages ? built.posters : [];
  built = null;

  var refs = withImages ? collectImageHashes(envelope.document) : [];
  var total = refs.length + posters.length;
  var done = 0;
  var imageCount = 0;

  figma.ui.postMessage({ type: "bundle-begin", totalEntries: 1 + total });

  for (var i = 0; i < refs.length; i++) {
    var bytes = await readImage(refs[i]);
    done += 1;
    figma.ui.postMessage({ type: "progress", done: done, total: total });
    if (!bytes) continue;
    var path = assetPath(refs[i], bytes);
    envelope.images[refs[i]] = path;
    await streamBytesEntry(path, bytes, useAck);
    bytes = null;
    imageCount += 1;
  }

  for (var p = 0; p < posters.length; p++) {
    var poster = await readVideoPoster(posters[p].node);
    done += 1;
    figma.ui.postMessage({ type: "progress", done: done, total: total });
    if (!poster) continue;
    var posterPath = assetPath(posters[p].ref, poster);
    envelope.images[posters[p].ref] = posterPath;
    await streamBytesEntry(posterPath, poster, useAck);
    poster = null;
    imageCount += 1;
  }

  posters = null;
  refs = null;

  var json = JSON.stringify(envelope);
  envelope = null;
  await streamTextEntry(FISH_BUNDLE_MANIFEST, json, useAck);
  json = null;

  figma.ui.postMessage({ type: "exported", images: imageCount, streamed: true });
}

async function runCopy(scope, withImages) {
  lastArchive = null;
  var built = await buildExportEnvelope(scope);
  var envelope = built.envelope;
  var posters = withImages ? built.posters : [];
  built = null;

  var baseLength = JSON.stringify(envelope).length;
  if (baseLength > COPY_TEXT_LIMIT) {
    return { type: "copy-too-big", size: baseLength, limit: COPY_TEXT_LIMIT };
  }

  var imageBytes = {};
  var imageCount = 0;
  var estimatedSize = baseLength;
  if (withImages) {
    var refs = collectImageHashes(envelope.document);
    var total = refs.length + posters.length;
    var done = 0;
    for (var i = 0; i < refs.length; i++) {
      var bytes = await readImage(refs[i]);
      done += 1;
      figma.ui.postMessage({ type: "progress", done: done, total: total });
      if (!bytes) continue;
      estimatedSize += Math.ceil((bytes.length * 4) / 3) + refs[i].length + 40;
      if (estimatedSize > COPY_TEXT_LIMIT) {
        imageBytes = null;
        return { type: "copy-too-big", size: estimatedSize, limit: COPY_TEXT_LIMIT };
      }
      imageBytes[refs[i]] = bytes;
      envelope.images[refs[i]] = "pending";
      imageCount += 1;
    }
    for (var p = 0; p < posters.length; p++) {
      var poster = await readVideoPoster(posters[p].node);
      done += 1;
      figma.ui.postMessage({ type: "progress", done: done, total: total });
      if (!poster) continue;
      estimatedSize += Math.ceil((poster.length * 4) / 3) + posters[p].ref.length + 40;
      if (estimatedSize > COPY_TEXT_LIMIT) {
        imageBytes = null;
        return { type: "copy-too-big", size: estimatedSize, limit: COPY_TEXT_LIMIT };
      }
      imageBytes[posters[p].ref] = poster;
      envelope.images[posters[p].ref] = "pending";
      imageCount += 1;
    }
  }

  var text = buildCopyText(envelope, imageBytes);
  imageBytes = null;
  envelope = null;
  if (text.length > COPY_TEXT_LIMIT) {
    return { type: "copy-too-big", size: text.length, limit: COPY_TEXT_LIMIT };
  }
  var bytes = utf8(text);
  text = null;
  lastArchive = { bytes: bytes, imageCount: imageCount, doneType: "copied" };
  postArchive(function (message) { figma.ui.postMessage(message); }, bytes, imageCount, 0, POST_CHUNK, "copied");
  return undefined;
}


function solidPaintColor(paints) {
  var list = paints || [];
  for (var i = 0; i < list.length; i++) {
    var paint = list[i];
    if (paint && paint.type === "SOLID" && paint.visible !== false && paint.color) {
      var a = paint.opacity === undefined ? 1 : paint.opacity;
      var alpha = (paint.color.a === undefined ? 1 : paint.color.a) * a;
      return { r: paint.color.r, g: paint.color.g, b: paint.color.b, a: alpha };
    }
  }
  return undefined;
}

function pageBackground(page) {
  return solidPaintColor(page && page.backgrounds);
}

async function resolveComponentIds(every) {
  var ids = {};
  for (var k = 0; k < every.length; k++) {
    if (k % 50 === 0 || k === every.length - 1) {
      figma.ui.postMessage({ type: "progress", done: k, total: every.length, stage: "components" });
    }
    var main = await every[k].getMainComponentAsync();
    if (main) ids[every[k].id] = main.id;
  }
  return ids;
}

function collectImageHashes(root) {
  var refs = {};
  var order = [];
  walkNodes([root], function (node) {
    var paints = [].concat(node.fills || [], node.strokes || []);
    for (var i = 0; i < paints.length; i++) {
      var ref = paints[i] && paints[i].imageRef;
      if (ref && !refs[ref]) {
        refs[ref] = true;
        order.push(ref);
      }
    }
  });
  return order;
}

async function readImage(hash) {
  var image = figma.getImageByHash(hash);
  if (!image) return null;
  return await image.getBytesAsync();
}

async function readVideoPoster(node) {
  try {
    return await node.exportAsync({ format: "PNG" });
  } catch (err) {
    return null;
  }
}

if (typeof figma.on === "function") {
  figma.on("selectionchange", function () {
    describeScopes().then(function (message) {
      figma.ui.postMessage(message);
    });
  });
}

describeScopes().then(function (message) {
  figma.ui.postMessage(message);
});
