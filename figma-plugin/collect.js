
var FISH_EXPORT_FORMAT = "fish.figma.export";
var FISH_EXPORT_VERSION = 1;

var UNREADABLE_BY_TYPE = {
  FRAME: ["preserveRatio"],
  COMPONENT: ["preserveRatio"],
  COMPONENT_SET: ["preserveRatio"],
  INSTANCE: ["preserveRatio"]
};

function isMixed(value) {
  return value === figma.mixed || typeof value === "symbol";
}

function put(out, key, value) {
  if (value === undefined || value === null) return out;
  if (typeof value === "symbol") return out;
  out[key] = value;
  return out;
}

function round(n) {
  return Math.round(n * 100) / 100;
}

function allEqual(values) {
  for (var i = 1; i < values.length; i++) {
    if (values[i] !== values[0]) return false;
  }
  return true;
}

var NODE_TYPES = {
  POLYGON: "REGULAR_POLYGON"
};


function collectPaint(paint) {
  if (!paint || typeof paint !== "object") return null;
  if (isMixed(paint)) return null;

  var out = { type: paint.type };
  put(out, "visible", paint.visible);
  put(out, "opacity", paint.opacity);
  put(out, "blendMode", paint.blendMode);
  put(out, "color", paint.color);

  if (paint.type === "IMAGE") {
    put(out, "imageRef", paint.imageHash);
    put(out, "scaleMode", paint.scaleMode);
    put(out, "rotation", paint.rotation);
    put(out, "imageTransform", paint.imageTransform);
    if (paint.filters && typeof paint.filters === "object") out.filters = paint.filters;
    return out.imageRef ? out : null;
  }

  if (paint.type === "VIDEO") {
    put(out, "videoRef", paint.videoHash);
    put(out, "scaleMode", paint.scaleMode);
    put(out, "rotation", paint.rotation);
    if (paint.filters && typeof paint.filters === "object") out.filters = paint.filters;
    return out;
  }

  if (typeof paint.type === "string" && paint.type.indexOf("GRADIENT_") === 0) {
    put(out, "gradientStops", paint.gradientStops);
    put(out, "gradientTransform", paint.gradientTransform);
    return out;
  }

  return out;
}

function collectPaints(paints) {
  if (!Array.isArray(paints) || isMixed(paints)) return undefined;
  var out = [];
  for (var i = 0; i < paints.length; i++) {
    var paint = collectPaint(paints[i]);
    if (paint) out.push(paint);
  }
  return out.length > 0 ? out : undefined;
}

function collectIndividualStrokeWeights(node) {
  var sides = ["strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight"];
  var weights = [];
  for (var i = 0; i < sides.length; i++) {
    var w = node[sides[i]];
    if (typeof w !== "number") return undefined;
    weights.push(w);
  }
  var distinct = {};
  for (var j = 0; j < weights.length; j++) distinct[weights[j]] = true;
  if (Object.keys(distinct).length <= 1) return undefined;
  return { top: weights[0], right: weights[1], bottom: weights[2], left: weights[3] };
}

function collectLayoutGrids(node) {
  var grids = node.layoutGrids;
  if (!Array.isArray(grids) || isMixed(grids) || grids.length === 0) return undefined;
  var out = [];
  for (var i = 0; i < grids.length; i++) {
    var g = grids[i];
    if (!g || typeof g !== "object") continue;
    var one = {};
    put(one, "pattern", g.pattern);
    put(one, "visible", g.visible);
    put(one, "alignment", g.alignment);
    put(one, "gutterSize", g.gutterSize);
    put(one, "offset", g.offset);
    put(one, "count", g.count);
    put(one, "sectionSize", g.sectionSize);
    put(one, "color", g.color);
    out.push(one);
  }
  return out.length > 0 ? out : undefined;
}

function collectCornerRadii(node) {
  var sides = ["topLeftRadius", "topRightRadius", "bottomRightRadius", "bottomLeftRadius"];
  var radii = [];
  for (var i = 0; i < sides.length; i++) {
    var r = node[sides[i]];
    if (typeof r !== "number") return undefined;
    radii.push(r);
  }
  return allEqual(radii) ? undefined : radii;
}

var EFFECT_FIELDS = [
  "lightIntensity",
  "lightAngle",
  "refraction",
  "depth",
  "dispersion",
  "splay",
  "noiseSizeVector",
  "clipToShape"
];

function collectEffects(effects) {
  if (!Array.isArray(effects) || isMixed(effects)) return undefined;
  var out = [];
  for (var i = 0; i < effects.length; i++) {
    var e = effects[i];
    if (!e || typeof e !== "object") continue;
    var mapped = { type: e.type };
    put(mapped, "visible", e.visible);
    put(mapped, "blendMode", e.blendMode);
    put(mapped, "color", e.color);
    put(mapped, "radius", e.radius);
    put(mapped, "spread", e.spread);
    if (e.offset) mapped.offset = { x: e.offset.x, y: e.offset.y };
    for (var f = 0; f < EFFECT_FIELDS.length; f++) put(mapped, EFFECT_FIELDS[f], e[EFFECT_FIELDS[f]]);
    out.push(mapped);
  }
  return out.length > 0 ? out : undefined;
}

function collectVectorPaths(paths) {
  if (!Array.isArray(paths)) return undefined;
  var out = [];
  for (var i = 0; i < paths.length; i++) {
    var p = paths[i];
    if (p && typeof p.data === "string") out.push({ path: p.data, windingRule: p.windingRule });
  }
  return out.length > 0 ? out : undefined;
}

function collectAlias(value) {
  if (!value || typeof value !== "object" || typeof value.id !== "string") return null;
  return { type: "VARIABLE_ALIAS", id: value.id };
}

function collectBoundVariables(node) {
  var raw = node.boundVariables;
  if (!raw || typeof raw !== "object") return undefined;
  var out = {};
  var kept = 0;
  for (var key in raw) {
    if (Array.isArray(raw[key])) {
      var list = [];
      var any = false;
      for (var i = 0; i < raw[key].length; i++) {
        var alias = collectAlias(raw[key][i]);
        if (alias) any = true;
        list.push(alias);
      }
      if (!any) continue;
      out[key] = list;
      kept += 1;
      continue;
    }
    var single = collectAlias(raw[key]);
    if (!single) continue;
    out[key] = single;
    kept += 1;
  }
  return kept > 0 ? out : undefined;
}

function collectGridTrack(track) {
  if (!track || typeof track !== "object") return null;
  if (isMixed(track.type)) return null;
  if (track.type !== "FLEX" && track.type !== "FIXED" && track.type !== "HUG") return null;
  var out = { type: track.type };
  put(out, "value", track.value);
  return out;
}


function collectLineHeight(style) {
  if (!style || !style.lineHeight || isMixed(style.lineHeight)) return {};
  var out = {};
  if (style.lineHeight.unit === "PIXELS") out.lineHeightPx = round(style.lineHeight.value);
  else if (style.lineHeight.unit === "PERCENT") out.lineHeightPercent = round(style.lineHeight.value);
  return out;
}

function collectLetterSpacing(style) {
  if (!style || !style.letterSpacing || isMixed(style.letterSpacing)) return undefined;
  if (style.letterSpacing.unit === "PIXELS") return round(style.letterSpacing.value);
  if (style.letterSpacing.unit === "PERCENT" && typeof style.fontSize === "number") {
    return round((style.fontSize * style.letterSpacing.value) / 100);
  }
  return undefined;
}

var FONT_STYLE_ITALIC = /italic|oblique/i;

function collectTypeStyle(props) {
  if (!props) return undefined;
  var out = {};
  var name = props.fontName;
  if (name && !isMixed(name)) {
    put(out, "fontFamily", name.family);
    put(out, "fontPostScriptName", name.postScriptName);
    if (FONT_STYLE_ITALIC.test(name.style || "")) out.italic = true;
  }
  if (typeof props.fontWeight === "number" && !isMixed(props.fontWeight)) out.fontWeight = props.fontWeight;
  else if (name && !isMixed(name) && /bold/i.test(name.style || "")) out.fontWeight = 700;
  put(out, "fontSize", props.fontSize);
  var spacing = collectLetterSpacing(props);
  if (spacing !== undefined) out.letterSpacing = spacing;
  var merged = collectLineHeight(props);
  for (var key in merged) out[key] = merged[key];
  put(out, "textAlignHorizontal", props.textAlignHorizontal);
  put(out, "textAlignVertical", props.textAlignVertical);
  put(out, "textCase", props.textCase);
  put(out, "textDecoration", props.textDecoration);
  return out;
}

var STYLE_TYPES = { PAINT: "PAINT", FILL: "PAINT", TEXT: "TEXT", EFFECT: "EFFECT", GRID: "GRID" };

function collectStyleDef(style) {
  if (!style || typeof style.id !== "string") return null;
  var type = STYLE_TYPES[String(style.type || style.styleType || "")];
  if (!type) return null;

  var out = { id: style.id, styleType: type };
  put(out, "key", style.key);
  put(out, "name", style.name);
  if (style.remote === true) out.remote = true;

  if (type === "PAINT") {
    var paints = collectStylePaints(style.paints);
    if (paints) out.paints = paints;
  } else if (type === "EFFECT") {
    var effects = collectStyleEffects(style.effects);
    if (effects) out.effects = effects;
  } else if (type === "TEXT") {
    var typeStyle = collectTypeStyle(style);
    if (typeStyle) {
      for (var key in typeStyle) out[key] = typeStyle[key];
    }
    var ink = collectStylePaints(style.fills);
    if (ink) out.fills = ink;
  } else if (type === "GRID") {
    var grids = collectLayoutGrids(style);
    if (grids) out.layoutGrids = grids;
  }

  var bound = collectBoundVariables(style);
  if (bound) out.boundVariables = bound;
  return out;
}

function collectVariableValue(value) {
  if (value === null || value === undefined || isMixed(value)) return undefined;
  var kind = typeof value;
  if (kind === "boolean" || kind === "number" || kind === "string") return value;
  if (kind !== "object") return undefined;
  if (value.type === "VARIABLE_ALIAS" && typeof value.id === "string") {
    return { type: "VARIABLE_ALIAS", id: value.id };
  }
  if (typeof value.r === "number" && typeof value.g === "number" && typeof value.b === "number") {
    var color = { r: value.r, g: value.g, b: value.b };
    if (typeof value.a === "number") color.a = value.a;
    return color;
  }
  return undefined;
}

function collectVariable(variable) {
  if (!variable || typeof variable !== "object") return null;
  var id;
  try {
    id = variable.id;
  } catch (err) {
    return null;
  }
  if (typeof id !== "string" || !id) return null;

  var out = { id: id };
  try {
    put(out, "name", variable.name);
    put(out, "key", variable.key);
    if (variable.remote === true) out.remote = true;
    put(out, "resolvedType", variable.resolvedType);
    put(out, "variableCollectionId", variable.variableCollectionId);
    var rawValues = variable.valuesByMode;
    if (rawValues && typeof rawValues === "object") {
      var values = {};
      var count = 0;
      for (var modeId in rawValues) {
        if (!Object.prototype.hasOwnProperty.call(rawValues, modeId)) continue;
        var v = collectVariableValue(rawValues[modeId]);
        if (v !== undefined) {
          values[modeId] = v;
          count += 1;
        }
      }
      if (count > 0) out.valuesByMode = values;
    }
  } catch (err) {
  }
  return out;
}

function collectVariables(list) {
  if (!Array.isArray(list)) return undefined;
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var entry = collectVariable(list[i]);
    if (entry) out.push(entry);
  }
  return out.length > 0 ? out : undefined;
}

function collectVariableCollection(collection) {
  if (!collection || typeof collection !== "object") return null;
  var id;
  try {
    id = collection.id;
  } catch (err) {
    return null;
  }
  if (typeof id !== "string" || !id) return null;

  var out = { id: id };
  try {
    put(out, "name", collection.name);
    put(out, "key", collection.key);
    if (collection.remote === true) out.remote = true;
    put(out, "defaultModeId", collection.defaultModeId);
    if (Array.isArray(collection.modes) && collection.modes.length > 0) {
      var modes = [];
      for (var m = 0; m < collection.modes.length; m++) {
        var mode = collection.modes[m];
        if (!mode || typeof mode.modeId !== "string" || !mode.modeId) continue;
        var entry = { modeId: mode.modeId };
        put(entry, "name", mode.name);
        modes.push(entry);
      }
      if (modes.length > 0) out.modes = modes;
    }
  } catch (err) {
  }
  return out;
}

function collectVariableCollections(list) {
  if (!Array.isArray(list)) return undefined;
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var entry = collectVariableCollection(list[i]);
    if (entry) out.push(entry);
  }
  return out.length > 0 ? out : undefined;
}

function collectStyles(styles) {
  if (!Array.isArray(styles)) return undefined;
  var out = [];
  for (var i = 0; i < styles.length; i++) {
    var def = collectStyleDef(styles[i]);
    if (def) out.push(def);
  }
  return out.length > 0 ? out : undefined;
}

function collectStylePaints(paints) {
  if (!Array.isArray(paints) || isMixed(paints)) return undefined;
  var out = [];
  for (var i = 0; i < paints.length; i++) {
    var paint = collectPaint(paints[i]);
    if (!paint) continue;
    var bound = paints[i] && paints[i].boundVariables;
    var alias = bound && bound.color ? collectAlias(bound.color) : null;
    if (alias) paint.boundVariables = { color: alias };
    out.push(paint);
  }
  return out.length > 0 ? out : undefined;
}

var EFFECT_TOKEN_FIELDS = ["radius", "spread"];

function collectStyleEffects(effects) {
  var out = collectEffects(effects);
  if (!out) return undefined;
  for (var i = 0; i < out.length; i++) {
    var bound = effects[i] && effects[i].boundVariables;
    if (!bound) continue;
    var aliases = {};
    var color = collectAlias(bound.color);
    if (color) aliases.color = color;
    for (var k = 0; k < EFFECT_TOKEN_FIELDS.length; k++) {
      var alias = collectAlias(bound[EFFECT_TOKEN_FIELDS[k]]);
      if (alias) aliases[EFFECT_TOKEN_FIELDS[k]] = alias;
    }
    if (Object.keys(aliases).length > 0) out[i].boundVariables = aliases;
  }
  return out;
}

var STYLE_CHANNELS = [
  ["fill", "fillStyleId"],
  ["stroke", "strokeStyleId"],
  ["text", "textStyleId"],
  ["effect", "effectStyleId"],
  ["grid", "gridStyleId"]
];

function collectStyleChannels(node) {
  var out = null;
  for (var i = 0; i < STYLE_CHANNELS.length; i++) {
    var id = node[STYLE_CHANNELS[i][1]];
    if (typeof id !== "string" || !id) continue;
    out = out || {};
    out[STYLE_CHANNELS[i][0]] = id;
  }
  return out;
}

var SEGMENT_FIELDS = [
  "fontName",
  "fontWeight",
  "fontSize",
  "letterSpacing",
  "lineHeight",
  "textAlignHorizontal",
  "textAlignVertical",
  "textCase",
  "textDecoration"
];

function sameStyle(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function collectTextOverrides(textNode, nodeStyle) {
  if (typeof textNode.getStyledTextSegments !== "function") return {};
  var segments;
  try {
    segments = textNode.getStyledTextSegments(SEGMENT_FIELDS) || [];
  } catch (err) {
    return {};
  }
  if (segments.length <= 1) return {};

  var characters = textNode.characters || "";
  var table = {};
  var overrides = [];
  for (var i = 0; i < characters.length; i++) overrides.push(0);

  for (var s = 0; s < segments.length; s++) {
    var segment = segments[s];
    var style = collectTypeStyle(segment);
    if (!style || sameStyle(style, nodeStyle)) continue;
    var key = null;
    for (var existing in table) {
      if (sameStyle(table[existing], style)) {
        key = Number(existing);
        break;
      }
    }
    if (key === null) {
      key = Object.keys(table).length + 1;
      table[key] = style;
    }
    for (var c = segment.start; c < segment.end && c < overrides.length; c++) overrides[c] = key;
  }

  if (Object.keys(table).length === 0) return {};
  return { characterStyleOverrides: overrides, styleOverrideTable: table };
}


function collectTransition(tr) {
  if (!tr || typeof tr !== "object" || isMixed(tr)) return undefined;
  if (typeof tr.type !== "string") return undefined;
  var out = { type: tr.type };
  put(out, "direction", tr.direction);
  put(out, "duration", tr.duration);
  if (tr.easing && typeof tr.easing === "object" && typeof tr.easing.type === "string") {
    out.easing = { type: tr.easing.type };
  }
  put(out, "matchLayers", tr.matchLayers);
  return out;
}

function collectAction(action) {
  if (!action || typeof action !== "object" || isMixed(action)) return null;
  if (typeof action.type !== "string") return null;
  var out = { type: action.type };
  put(out, "url", action.url);
  if (typeof action.destinationId === "string" || action.destinationId === null) {
    out.destinationId = action.destinationId;
  }
  put(out, "navigation", action.navigation);
  put(out, "preserveScrollPosition", action.preserveScrollPosition);
  put(out, "resetScrollPosition", action.resetScrollPosition);
  put(out, "resetVideoPosition", action.resetVideoPosition);
  put(out, "resetInteractiveComponents", action.resetInteractiveComponents);
  if (action.overlayRelativePosition && typeof action.overlayRelativePosition === "object") {
    var relX = action.overlayRelativePosition.x;
    var relY = action.overlayRelativePosition.y;
    if (typeof relX === "number" && isFinite(relX) && typeof relY === "number" && isFinite(relY)) {
      out.overlayRelativePosition = { x: relX, y: relY };
    }
  }
  var transition = collectTransition(action.transition);
  if (transition) out.transition = transition;
  return out;
}

function collectTrigger(trigger) {
  if (!trigger || typeof trigger !== "object" || isMixed(trigger)) return undefined;
  if (typeof trigger.type !== "string") return undefined;
  var out = { type: trigger.type };
  put(out, "timeout", trigger.timeout);
  put(out, "delay", trigger.delay);
  put(out, "device", trigger.device);
  if (Array.isArray(trigger.keyCodes)) out.keyCodes = trigger.keyCodes.slice();
  return out;
}

function collectReactions(nodeOrList) {
  var raw;
  try {
    raw = Array.isArray(nodeOrList) ? nodeOrList : nodeOrList && nodeOrList.reactions;
  } catch (err) {
    return undefined;
  }
  if (!Array.isArray(raw) || isMixed(raw) || raw.length === 0) return undefined;
  var out = [];
  for (var i = 0; i < raw.length; i++) {
    var r = raw[i];
    if (!r || typeof r !== "object" || isMixed(r)) continue;
    var entry = {};
    var trigger = collectTrigger(r.trigger);
    if (trigger) entry.trigger = trigger;
    var list = Array.isArray(r.actions) ? r.actions : r.action && typeof r.action === "object" ? [r.action] : [];
    var actions = [];
    for (var j = 0; j < list.length; j++) {
      var act = collectAction(list[j]);
      if (act) actions.push(act);
    }
    if (actions.length > 0) entry.actions = actions;
    if (entry.trigger || entry.actions) out.push(entry);
  }
  return out.length > 0 ? out : undefined;
}

function collectExplicitVariableModes(node) {
  var raw = node && node.explicitVariableModes;
  if (!raw || typeof raw !== "object" || isMixed(raw)) return undefined;
  var out = {};
  var count = 0;
  for (var ek in raw) {
    if (typeof raw[ek] === "string" && raw[ek]) {
      out[ek] = raw[ek];
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function collectVariantProperties(node) {
  var raw;
  try {
    raw = node.variantProperties;
  } catch (err) {
    return undefined;
  }
  if (!raw || typeof raw !== "object" || isMixed(raw)) return undefined;
  var out = {};
  var count = 0;
  for (var vk in raw) {
    if (typeof raw[vk] === "string") {
      out[vk] = raw[vk];
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function collectNode(node, ctx) {
  if (!node || typeof node !== "object") return null;
  var options = ctx || {};

  var out = { id: node.id, type: NODE_TYPES[node.type] || node.type };
  put(out, "name", node.name);
  put(out, "visible", node.visible);
  put(out, "opacity", node.opacity);
  put(out, "blendMode", node.blendMode);

  var box = node.absoluteBoundingBox;
  if (box) {
    out.absoluteBoundingBox = { x: box.x, y: box.y, width: box.width, height: box.height };
    out.size = { x: node.width, y: node.height };
  }

  put(out, "rotation", node.rotation);
  put(out, "relativeTransform", node.relativeTransform);

  if (node.constraints) {
    out.constraints = { horizontal: node.constraints.horizontal, vertical: node.constraints.vertical };
  }
  try {
    var tar = node.targetAspectRatio;
    if (tar && typeof tar === "object" && typeof tar.x === "number" && typeof tar.y === "number" && tar.x > 0 && tar.y > 0) {
      out.preserveRatio = true;
    } else if (node.preserveRatio === true || node.constrainProportions === true) {
      out.preserveRatio = true;
    }
  } catch (err) {
  }
  put(out, "isMask", node.isMask);
  put(out, "maskType", node.maskType);
  put(out, "clipsContent", node.clipsContent);
  if (typeof node.overflowDirection === "string" && node.overflowDirection !== "NONE") {
    out.overflowDirection = node.overflowDirection;
  }
  if (typeof node.scrollBehavior === "string" && node.scrollBehavior !== "SCROLLS") {
    out.scrollBehavior = node.scrollBehavior;
  }
  if (node.isFixed === true) out.isFixed = true;
  if (typeof node.overlayPositionType === "string" && node.overlayPositionType !== "CENTER") {
    out.overlayPositionType = node.overlayPositionType;
  }
  if (node.overlayBackground && typeof node.overlayBackground === "object" && node.overlayBackground.type === "SOLID_COLOR") {
    out.overlayBackground = { type: "SOLID_COLOR", color: node.overlayBackground.color };
  }
  if (node.overlayBackgroundInteraction === "CLOSE_ON_CLICK_OUTSIDE") {
    out.overlayBackgroundInteraction = "CLOSE_ON_CLICK_OUTSIDE";
  }

  if (node.type === "SLIDE") {
    if (typeof node.getSlideTransition === "function") {
      try {
        var transition = node.getSlideTransition();
        var styled = transition && transition.style && transition.style !== "NONE";
        var timed = transition && transition.timing && transition.timing.type === "AFTER_DELAY";
        if (styled || timed) out.slideTransition = transition;
      } catch (err) {
      }
    }
    if (node.isSkippedSlide === true) out.isSkippedSlide = true;
  }

  var fills = collectPaints(node.fills);
  if (fills) out.fills = fills;
  var strokes = collectPaints(node.strokes);
  if (strokes) out.strokes = strokes;
  put(out, "strokeWeight", node.strokeWeight);
  put(out, "strokeAlign", node.strokeAlign);
  put(out, "strokeCap", node.strokeCap);
  put(out, "strokeJoin", node.strokeJoin);
  var dashes = Array.isArray(node.dashPattern) ? node.dashPattern : node.strokeDashes;
  if (Array.isArray(dashes) && dashes.length > 0) out.strokeDashes = dashes;
  var individual = collectIndividualStrokeWeights(node);
  if (individual) out.individualStrokeWeights = individual;

  var effects = collectEffects(node.effects);
  if (effects) out.effects = effects;

  var radius = collectCornerRadii(node);
  if (radius) out.rectangleCornerRadii = radius;
  else if (typeof node.cornerRadius === "number" && !isMixed(node.cornerRadius)) {
    out.cornerRadius = node.cornerRadius;
  }
  put(out, "cornerSmoothing", node.cornerSmoothing);

  var layoutGrids = collectLayoutGrids(node);
  if (layoutGrids) out.layoutGrids = layoutGrids;

  var fillGeometry = collectVectorPaths(node.fillGeometry);
  if (fillGeometry) out.fillGeometry = fillGeometry;
  var strokeGeometry = collectVectorPaths(node.strokeGeometry);
  if (strokeGeometry) out.strokeGeometry = strokeGeometry;
  put(out, "fillWeight", node.fillWeight);

  if (node.type === "TEXT") {
    out.characters = node.characters || "";
    var style = collectTypeStyle(node);
    if (style) out.style = style;
    put(out, "textAutoResize", node.textAutoResize);
    put(out, "textTruncation", node.textTruncation);
    put(out, "maxLines", node.maxLines);
    if (
      node.hyperlink &&
      !isMixed(node.hyperlink) &&
      typeof node.hyperlink.type === "string" &&
      typeof node.hyperlink.value === "string"
    ) {
      out.hyperlink = { type: node.hyperlink.type, value: node.hyperlink.value };
    }
    var overrides = collectTextOverrides(node, style);
    if (overrides.characterStyleOverrides) out.characterStyleOverrides = overrides.characterStyleOverrides;
    if (overrides.styleOverrideTable) out.styleOverrideTable = overrides.styleOverrideTable;
  }

  if (node.type === "ELLIPSE" && node.arcData && typeof node.arcData === "object" && !isMixed(node.arcData)) {
    var arc = node.arcData;
    var sa = typeof arc.startingAngle === "number" && isFinite(arc.startingAngle) ? arc.startingAngle : 0;
    var ea = typeof arc.endingAngle === "number" && isFinite(arc.endingAngle) ? arc.endingAngle : Math.PI * 2;
    var ir = typeof arc.innerRadius === "number" && isFinite(arc.innerRadius) ? arc.innerRadius : 0;
    if (ir > 0 || Math.abs(ea - sa - Math.PI * 2) > 1e-4) {
      out.arcData = { startingAngle: sa, endingAngle: ea, innerRadius: ir };
    }
  }

  var hasAutoLayout = Boolean(node.layoutMode && node.layoutMode !== "NONE");
  if (hasAutoLayout) {
    out.layoutMode = node.layoutMode;
    put(out, "itemSpacing", node.itemSpacing);
    put(out, "counterAxisSpacing", node.counterAxisSpacing);
    put(out, "paddingTop", node.paddingTop);
    put(out, "paddingRight", node.paddingRight);
    put(out, "paddingBottom", node.paddingBottom);
    put(out, "paddingLeft", node.paddingLeft);
    put(out, "primaryAxisAlignItems", node.primaryAxisAlignItems);
    put(out, "counterAxisAlignItems", node.counterAxisAlignItems);
    put(out, "primaryAxisAlignContent", node.primaryAxisAlignContent);
    if (typeof node.counterAxisAlignContent === "string" && node.counterAxisAlignContent !== "AUTO") {
      out.counterAxisAlignContent = node.counterAxisAlignContent;
    }
    put(out, "primaryAxisSizingMode", node.primaryAxisSizingMode);
    put(out, "counterAxisSizingMode", node.counterAxisSizingMode);
    put(out, "layoutWrap", node.layoutWrap);
  }

  if (node.layoutAlign && node.layoutAlign !== "INHERIT") out.layoutAlign = node.layoutAlign;
  if (typeof node.layoutGrow === "number" && node.layoutGrow > 0) out.layoutGrow = node.layoutGrow;
  if (typeof node.layoutPositioning === "string" && node.layoutPositioning !== "AUTO") {
    out.layoutPositioning = node.layoutPositioning;
  }
  if (
    node.layoutSizingHorizontal === "HUG" ||
    node.layoutSizingHorizontal === "FILL" ||
    (hasAutoLayout && node.layoutSizingHorizontal === "FIXED")
  ) {
    out.layoutSizingHorizontal = node.layoutSizingHorizontal;
  }
  if (
    node.layoutSizingVertical === "HUG" ||
    node.layoutSizingVertical === "FILL" ||
    (hasAutoLayout && node.layoutSizingVertical === "FIXED")
  ) {
    out.layoutSizingVertical = node.layoutSizingVertical;
  }
  put(out, "minWidth", node.minWidth);
  put(out, "maxWidth", node.maxWidth);
  put(out, "minHeight", node.minHeight);
  put(out, "maxHeight", node.maxHeight);

  if (node.layoutMode === "GRID") {
    put(out, "gridRowCount", node.gridRowCount);
    put(out, "gridColumnCount", node.gridColumnCount);
    put(out, "gridRowGap", node.gridRowGap);
    put(out, "gridColumnGap", node.gridColumnGap);
    put(out, "gridAutoTracks", node.gridAutoTracks);
    put(out, "gridItemsPositioning", node.gridItemsPositioning);
    if (Array.isArray(node.gridRowSizes) && node.gridRowSizes.length > 0) {
      out.gridRowSizes = node.gridRowSizes.map(collectGridTrack).filter(Boolean);
    }
    if (Array.isArray(node.gridColumnSizes) && node.gridColumnSizes.length > 0) {
      out.gridColumnSizes = node.gridColumnSizes.map(collectGridTrack).filter(Boolean);
    }
    if (!out.gridRowSizes) delete out.gridRowSizes;
    if (!out.gridColumnSizes) delete out.gridColumnSizes;
  }

  put(out, "gridChildHorizontalAlign", node.gridChildHorizontalAlign);
  put(out, "gridChildVerticalAlign", node.gridChildVerticalAlign);
  put(out, "gridColumnSpan", node.gridColumnSpan);
  put(out, "gridRowSpan", node.gridRowSpan);
  put(out, "gridColumnAnchorIndex", node.gridColumnAnchorIndex);
  put(out, "gridRowAnchorIndex", node.gridRowAnchorIndex);

  if (node.type === "INSTANCE") {
    var componentId = (options.componentIds || {})[node.id];
    if (componentId) out.componentId = componentId;
  }

  if (node.type === "COMPONENT") {
    var vp = collectVariantProperties(node);
    if (vp) out.variantProperties = vp;
  }

  if (node.type === "COMPONENT_SET") {
    try {
      var defs = node.componentPropertyDefinitions;
      if (defs && typeof defs === "object" && !isMixed(defs)) {
        var vDefs = {};
        var vCount = 0;
        for (var dk in defs) {
          var def = defs[dk];
          if (def && def.type === "VARIANT") {
            var copied = { type: "VARIANT" };
            if (def.defaultValue !== undefined) copied.defaultValue = def.defaultValue;
            if (Array.isArray(def.variantOptions)) copied.variantOptions = def.variantOptions.slice();
            vDefs[dk] = copied;
            vCount += 1;
          }
        }
        if (vCount > 0) out.componentPropertyDefinitions = vDefs;
      }
    } catch (err) {
    }
  }

  var evm = collectExplicitVariableModes(node);
  if (evm) out.explicitVariableModes = evm;

  var reactions = collectReactions(node);
  if (reactions) out.reactions = reactions;

  var bound = collectBoundVariables(node);
  if (bound) out.boundVariables = bound;

  var styles = collectStyleChannels(node);
  if (styles) out.styles = styles;

  if (Array.isArray(node.children) && node.children.length > 0) {
    var children = [];
    for (var i = 0; i < node.children.length; i++) {
      var child = collectNode(node.children[i], options);
      if (child) children.push(child);
    }
    if (children.length > 0) out.children = children;
  }

  return out;
}

function buildExport(groups, meta) {
  var info = meta || {};
  var canvases = [];
  for (var g = 0; g < (groups || []).length; g++) {
    var group = groups[g] || {};
    var children = [];
    var nodes = group.nodes || [];
    for (var i = 0; i < nodes.length; i++) {
      var node = collectNode(nodes[i], info.ctx);
      if (node) children.push(node);
    }
    var canvas = {
      id: group.id || "fish:" + (g + 1),
      name: group.name || "Page " + (g + 1),
      type: "CANVAS",
      backgroundColor: group.backgroundColor,
      children: children
    };
    if (Array.isArray(group.flowStartingPoints) && group.flowStartingPoints.length > 0) {
      canvas.flowStartingPoints = group.flowStartingPoints;
    }
    if (group.prototypeBackground) canvas.prototypeBackground = group.prototypeBackground;
    canvases.push(canvas);
  }

  var out = {
    format: FISH_EXPORT_FORMAT,
    version: FISH_EXPORT_VERSION,
    source: {
      plugin: "FISH Export",
      api: typeof figma !== "undefined" && figma.apiVersion ? figma.apiVersion : "1.0.0",
      scope: info.scope || "selection",
      exportedAt: info.exportedAt || null
    },
    document: {
      id: info.documentId || "fish:0",
      name: info.documentName || "Figma export",
      type: "DOCUMENT",
      children: canvases
    },
    images: info.images || {},
    unreadable: info.unreadable || {}
  };

  if (info.variables && info.variables.length > 0) out.variables = info.variables;
  if (info.variableCollections && info.variableCollections.length > 0) {
    out.variableCollections = info.variableCollections;
  }
  var variableDefs = collectVariables(info.variables);
  if (variableDefs) out.variables = variableDefs;
  var collectionDefs = collectVariableCollections(info.variableCollections);
  if (collectionDefs) out.variableCollections = collectionDefs;
  var styleDefs = collectStyles(info.styles);
  if (styleDefs) out.styles = styleDefs;
  return out;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    FISH_EXPORT_FORMAT: FISH_EXPORT_FORMAT,
    FISH_EXPORT_VERSION: FISH_EXPORT_VERSION,
    UNREADABLE_BY_TYPE: UNREADABLE_BY_TYPE,
    collectNode: collectNode,
    collectPaint: collectPaint,
    collectPaints: collectPaints,
    collectEffects: collectEffects,
    collectIndividualStrokeWeights: collectIndividualStrokeWeights,
    collectCornerRadii: collectCornerRadii,
    collectVectorPaths: collectVectorPaths,
    collectGridTrack: collectGridTrack,
    collectLayoutGrids: collectLayoutGrids,
    collectAlias: collectAlias,
    collectBoundVariables: collectBoundVariables,
    collectVariable: collectVariable,
    collectVariables: collectVariables,
    collectVariableCollection: collectVariableCollection,
    collectVariableCollections: collectVariableCollections,
    collectStyleDef: collectStyleDef,
    collectStyles: collectStyles,
    collectTypeStyle: collectTypeStyle,
    collectLineHeight: collectLineHeight,
    collectLetterSpacing: collectLetterSpacing,
    collectTextOverrides: collectTextOverrides,
    collectReactions: collectReactions,
    collectExplicitVariableModes: collectExplicitVariableModes,
    buildExport: buildExport
  };
}
