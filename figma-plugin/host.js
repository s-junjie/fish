
figma.showUI(__html__, { width: 380, height: 460, themeColors: true });

var lastArchive = null;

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

figma.ui.onmessage = async function (message) {
  var msg = message || {};
  try {
    if (msg.type === "scopes") {
      figma.ui.postMessage(await describeScopes());
      return;
    }
    if (msg.type === "export") {
      await runExport(msg.scope, msg.images !== false);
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
      figma.closePlugin();
    }
  } catch (err) {
    figma.ui.postMessage({ type: "failed", message: String((err && err.message) || err) });
  }
};

async function resolveScope(scope) {
  if (scope === "file") await figma.loadAllPagesAsync();
  else if (figma.root.children.length > 1) await figma.loadAllPagesAsync();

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

async function describeScopes() {
  if (figma.root.children.length > 1) await figma.loadAllPagesAsync();

  var scopes = [];
  var ids = ["selection", "page", "file"];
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
  return { type: "scopes", scopes: scopes, deck: isSlidesDeck() };
}

function countUnder(nodes) {
  var total = 0;
  for (var i = 0; i < nodes.length; i++) {
    var found = nodes[i].findAll ? nodes[i].findAll(function () { return true; }) : [];
    total += found.length + 1;
  }
  return total;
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

async function prepareExport(scope, withImages) {
  var groups = await resolveScope(scope);
  var nodes = [];
  for (var g = 0; g < groups.length; g++) nodes = nodes.concat(groups[g].nodes);
  var componentIds = await resolveComponentIds(nodes);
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
    unreadable: unreadableOf(nodes)
  });

  var imageBytes = {};
  var imageCount = 0;
  if (withImages) {
    var refs = collectImageHashes(envelope.document);
    var posters = videoPosterRefs(nodes);
    var total = refs.length + posters.length;
    var done = 0;
    for (var i = 0; i < refs.length; i++) {
      var bytes = await readImage(refs[i]);
      done += 1;
      figma.ui.postMessage({ type: "progress", done: done, total: total });
      if (!bytes) continue;
      imageBytes[refs[i]] = bytes;
      envelope.images[refs[i]] = "pending";
      imageCount += 1;
    }
    for (var p = 0; p < posters.length; p++) {
      var poster = await readVideoPoster(posters[p].node);
      done += 1;
      figma.ui.postMessage({ type: "progress", done: done, total: total });
      if (!poster) continue;
      imageBytes[posters[p].ref] = poster;
      envelope.images[posters[p].ref] = "pending";
      imageCount += 1;
    }
  }
  return { envelope: envelope, imageBytes: imageBytes, imageCount: imageCount };
}

async function runExport(scope, withImages) {
  var prepared = await prepareExport(scope, withImages);
  var archive = buildBundle(prepared.envelope, prepared.imageBytes);
  lastArchive = { bytes: archive, imageCount: prepared.imageCount, doneType: "exported" };
  postArchive(function (message) { figma.ui.postMessage(message); }, archive, prepared.imageCount);
}

async function runCopy(scope, withImages) {
  var prepared = await prepareExport(scope, withImages);
  var text = buildCopyText(prepared.envelope, prepared.imageBytes);
  if (text.length > COPY_TEXT_LIMIT) {
    return { type: "copy-too-big", size: text.length, limit: COPY_TEXT_LIMIT };
  }
  var bytes = utf8(text);
  lastArchive = { bytes: bytes, imageCount: prepared.imageCount, doneType: "copied" };
  postArchive(function (message) { figma.ui.postMessage(message); }, bytes, prepared.imageCount, 0, POST_CHUNK, "copied");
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

async function resolveComponentIds(nodes) {
  var ids = {};
  var every = [];
  for (var i = 0; i < nodes.length; i++) {
    var found = nodes[i].type === "INSTANCE" ? [nodes[i]] : nodes[i].findAll ? nodes[i].findAll(function (n) { return n.type === "INSTANCE"; }) : [];
    for (var j = 0; j < found.length; j++) every.push(found[j]);
  }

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
  (function walk(node) {
    if (!node) return;
    var paints = [].concat(node.fills || [], node.strokes || []);
    for (var i = 0; i < paints.length; i++) {
      var ref = paints[i] && paints[i].imageRef;
      if (ref && !refs[ref]) {
        refs[ref] = true;
        order.push(ref);
      }
    }
    var children = node.children || [];
    for (var c = 0; c < children.length; c++) walk(children[c]);
  })(root);
  return order;
}

async function readImage(hash) {
  var image = figma.getImageByHash(hash);
  if (!image) return null;
  return await image.getBytesAsync();
}

function countUnreadable(nodes) {
  var counts = {};
  for (var i = 0; i < nodes.length; i++) {
    var found = UNREADABLE_BY_TYPE[nodes[i].type] ? [nodes[i]] : [];
    var nested = nodes[i].findAll ? nodes[i].findAll(function (n) { return true; }) : [];
    var all = found.concat(nested);
    for (var j = 0; j < all.length; j++) {
      var lost = UNREADABLE_BY_TYPE[all[j].type];
      if (!lost) continue;
      for (var k = 0; k < lost.length; k++) {
        counts[lost[k]] = (counts[lost[k]] || 0) + 1;
      }
    }
  }
  return counts;
}

function countVideoFills(nodes) {
  var total = 0;
  for (var i = 0; i < nodes.length; i++) {
    var root = nodes[i];
    var nested = root.findAll ? root.findAll(function () { return true; }) : [];
    var all = [root].concat(nested);
    for (var j = 0; j < all.length; j++) {
      var fills = all[j].fills;
      if (!Array.isArray(fills) || isMixed(fills)) continue;
      for (var k = 0; k < fills.length; k++) {
        if (fills[k] && fills[k].type === "VIDEO" && fills[k].visible !== false) total += 1;
      }
    }
  }
  return total;
}

function unreadableOf(nodes) {
  var counts = countUnreadable(nodes);
  var video = countVideoFills(nodes);
  if (video > 0) counts.videoBytes = video;
  return counts;
}

function videoPosterRefs(nodes) {
  var seen = {};
  var out = [];
  for (var i = 0; i < nodes.length; i++) {
    var nested = nodes[i].findAll ? nodes[i].findAll(function () { return true; }) : [];
    var all = [nodes[i]].concat(nested);
    for (var j = 0; j < all.length; j++) {
      var fills = all[j].fills;
      if (!Array.isArray(fills) || isMixed(fills)) continue;
      for (var k = 0; k < fills.length; k++) {
        var fill = fills[k];
        if (!fill || fill.type !== "VIDEO" || fill.visible === false) continue;
        if (!fill.videoHash || seen[fill.videoHash]) continue;
        seen[fill.videoHash] = true;
        out.push({ ref: fill.videoHash, node: all[j] });
      }
    }
  }
  return out;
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
