import { type DesignElement, type AutoLayout, type ElementSizing, type MaskMode, type SizeMode } from "../types";
import { asNumber, asBoolean, opacityValue, camelCase, canonicalKey, isPlainObject, lengthUnit, pxLength, normalizeVisible, ElementType, NormalizationRepair, ELEMENT_TYPES, type RawComponentBoxes } from "./shared";
import { deepEqual } from "../../deep-equal";
import { MASK_MODES } from "../schema-enums";
import { normalizeEffects } from "./effects";
import type { AuthoredNormalizeHooks } from "./authored-hooks";
import { readBlendMode, reportRefusedBlendMode } from "./blend-mode";
import { normalizeColorFilter, normalizeElementSizing, parseBoundLength, type SizingAxis } from "./text-sizing";
import { readGridPlacement, resolveElementMargin } from "./auto-layout";
import { splitTopLevelWhitespace } from "../length-expr";
import { absorbTransform, settleSkew } from "./transform";
import { absorbWritingMode } from "./writing-mode";
import { CSS_KEY_MAP, FLAT_STYLE_KEYS } from "../css-spelling";
import { REGISTRY_CANONICAL_KEYS } from "../property-runtime";
import { readFlatAutoLayout } from "./flat-layout";
import { toCssLine } from "../layout-flat";
import { absorbFlatText, flatSizeMode } from "./css-absorb";
import { normalizeInteractions } from "../interactions";
import { asCornerRadius, normalizeElementStateStyle, normalizeElementStateTransition } from "./element-states";
import { isSlideHostType, normalizeSlide, SLIDE_HOST_TYPES } from "../slide";
import { applySizingDefaults, resolveCssAutoMode } from "../sizing-defaults";
import { evalLengthExpr, parseDynamicLength } from "../length-expr";
import { ELEMENT_BRANCHES } from "./element-branches";
import { flatKeyHint } from "./key-hints";
import { clampAxis, resolveContentInsets, round2 } from "../../layout/box";

const ALIGN_SELF_VALUES: ReadonlySet<string> = new Set(["start", "center", "end", "stretch", "baseline"]);

export function normalizeMaskMode(raw: unknown): MaskMode | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const key = canonicalKey(raw);
  return (MASK_MODES as readonly string[]).includes(key) ? (key as MaskMode) : undefined;
}

export const CANONICAL_KEYS: ReadonlySet<string> = REGISTRY_CANONICAL_KEYS;

const CANONICAL_KEY_SET: ReadonlySet<string> = new Set([...CANONICAL_KEYS].map(canonicalKey));

const isKnownElementKey = (key: string): boolean =>
  CANONICAL_KEYS.has(key) || (!key.includes("_") && CANONICAL_KEY_SET.has(canonicalKey(key)));

export function unknownElementKey(key: string, type?: ElementType): string | null {
  if (isKnownElementKey(key)) return null;
  const hint = type ? flatKeyHint(key, type) : undefined;
  return hint
    ? `unknown property "${key}" is unsupported (did you mean ${hint}?)`
    : `unknown property "${key}" is unsupported`;
}

function withAliasSpellings(
  raw: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[]
): Record<string, unknown> {
  let out: Record<string, unknown> | undefined;
  for (const key of Object.keys(raw)) {
    if (CANONICAL_KEYS.has(key) || key.includes("_")) continue;
    const value = raw[key];
    for (const spelling of [canonicalKey(key), camelCase(key)]) {
      if (spelling === key || !CANONICAL_KEYS.has(spelling)) continue;
      const held = (out ?? raw)[spelling];
      if (held === undefined) {
        out ??= { ...raw };
        out[spelling] = value;
      } else if (!deepEqual(held, value)) {
        repairs.push({
          kind: "dropped-property",
          path: `${path}/${key}`,
          message: `"${key}" ignored: ${spelling} is already ${JSON.stringify(held)}`
        });
      }
    }
  }
  return out ?? raw;
}

export function inferElementType(el: Record<string, unknown>): ElementType | undefined {
  if (el.booleanOp !== undefined) return "boolean";
  if (Array.isArray(el.children)) return "frame";
  if (
    typeof el.content === "string" ||
    typeof el.text === "string" ||
    typeof el.characters === "string" ||
    isPlainObject(el.style) ||
    typeof el.style === "string"
  ) {
    return "text";
  }
  if (
    typeof el.dx === "number" || typeof el.dy === "number" ||
    isPlainObject(el.from) || isPlainObject(el.to)
  ) {

    const hasArrow = el.arrow || el.arrowhead;
    return hasArrow ? "arrow" : "line";
  }
  if (typeof el.d === "string" || typeof el.pathData === "string" || isPlainObject(el.network)) return "path";
  if (el.fills !== undefined || el.backgroundColor !== undefined || el.background !== undefined) return "rect";
  return undefined;
}

function resolveElementId(
  raw: Record<string, unknown>,
  path: string,
  index: number,
  repairs: NormalizationRepair[],
  idPrefix: string,
  seenIds?: Set<string>
): string {
  const authored = typeof raw.id === "string" && raw.id ? raw.id : undefined;

  if (!seenIds) return authored || `${idPrefix}${index + 1}`;

  if (authored) {
    if (seenIds.has(authored)) {
      repairs.push({
        kind: "document",
        path: `${path}/id`,
        message: `id "${authored}" is already used earlier in this document; ids must be unique`
      });
    } else {
      seenIds.add(authored);
    }
    return authored;
  }

  let candidate = `${idPrefix}${index + 1}`;
  let bump = 0;
  while (seenIds.has(candidate)) {
    bump++;
    candidate = `${idPrefix}${index + 1}_${bump}`;
  }
  seenIds.add(candidate);
  return candidate;
}

const POSITION_ALIASES: Readonly<Record<string, "x" | "y">> = { left: "x", top: "y" };

export const positionAxisOf = (key: string): "x" | "y" | undefined => POSITION_ALIASES[key];

export const isPositionAlias = (key: string): boolean => positionAxisOf(key) !== undefined;

function absorbPositionAliases(
  raw: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[]
): Record<string, unknown> {
  let out: Record<string, unknown> | undefined;
  for (const [alias, axis] of Object.entries(POSITION_ALIASES)) {
    if (raw[alias] === undefined) continue;
    out ??= { ...raw };
    delete out[alias];
    const held = out[axis];
    if (held === undefined) out[axis] = raw[alias];
    else if (!deepEqual(held, raw[alias])) {

      repairs.push({
        kind: "dropped-property",
        path: `${path}/${alias}`,
        message: `"${alias}" ignored: ${axis} is already ${JSON.stringify(held)}`
      });
    }
  }
  return out ?? raw;
}

export function normalizeElement(
  raw: unknown,
  path: string,
  index: number,
  repairs: NormalizationRepair[],
  idPrefix: string,
  parentLayout: AutoLayout | null,
  preserveUnknown: boolean = false,
  seenIds?: Set<string>,
  rawComponentBoxes?: RawComponentBoxes,
  parentSizing?: ElementSizing | null,
  parentBox?: { width: number; height: number; contentWidth?: number; contentHeight?: number },
  authoredHooks?: AuthoredNormalizeHooks
): DesignElement | null {
  if (!isPlainObject(raw)) {
    repairs.push({ kind: "dropped-property", path, message: "element is not an object; dropped" });
    return null;
  }

  let el: Record<string, unknown> = absorbPositionAliases(
    authoredHooks ? withAliasSpellings(raw, path, repairs) : raw,
    path,
    repairs
  );

  const declaredType = typeof el.type === "string" ? el.type.trim() : undefined;

  const canonicalType = declaredType
    ? ELEMENT_TYPES.find((t) => t.toLowerCase() === declaredType.toLowerCase())
    : undefined;
  let type: ElementType | undefined = canonicalType;

  if (!type) {
    const inferred = authoredHooks ? inferElementType(el) : undefined;
    if (inferred) {
      repairs.push({
        kind: "type",
        path: `${path}/type`,
        message: `type "${String(el.type)}" is not a DSL element type; inferred "${inferred}"`
      });
      type = inferred;
    } else {
      repairs.push({
        kind: "type",
        path: `${path}/type`,
        message: `unrecognised element type "${String(el.type)}"; defaulted to "rect"`
      });
      type = "rect";
    }
  }

  const axisLength = (axis: string, value: unknown): number | undefined => {
    if (value === undefined) return undefined;
    const n = pxLength(value);
    if (n === undefined) {
      const unit = lengthUnit(value);
      repairs.push({
        kind: "element",
        path: `${path}/${axis}`,
        message: `${axis} ${JSON.stringify(value)} is not a px length${unit ? ` (carries "${unit}")` : ""}`
      });
    }
    return n;
  };
  const x = axisLength("x", el.x) ?? 0;
  const y = axisLength("y", el.y) ?? 0;

  const authoredWidthRaw = el.width;
  const authoredHeightRaw = el.height;
  const masterBox =
    type === "instance" && rawComponentBoxes && typeof el.componentId === "string"
      ? rawComponentBoxes.get(el.componentId)
      : undefined;
  const widthRaw = authoredWidthRaw !== undefined ? authoredWidthRaw : masterBox?.width;
  const heightRaw = authoredHeightRaw !== undefined ? authoredHeightRaw : masterBox?.height;
  const widthDyn = pxLength(widthRaw) === undefined ? parseDynamicLength(widthRaw) : undefined;
  const heightDyn = pxLength(heightRaw) === undefined ? parseDynamicLength(heightRaw) : undefined;
  let width = Math.max(0, pxLength(widthRaw) ?? (!widthDyn?.hasPercent ? widthDyn?.constantPx : undefined) ?? 0);
  let height = Math.max(0, pxLength(heightRaw) ?? (!heightDyn?.hasPercent ? heightDyn?.constantPx : undefined) ?? 0);

  for (const [axis, rawValue] of [["width", authoredWidthRaw], ["height", authoredHeightRaw]] as const) {
    if (rawValue === undefined) continue;
    const dyn = axis === "width" ? widthDyn : heightDyn;
    if (pxLength(rawValue) === undefined && dyn === undefined && flatSizeMode(rawValue, axis) === undefined) {
      repairs.push({
        kind: "sizing",
        path: `${path}/${axis}`,
        message: `${axis} ${JSON.stringify(rawValue)} is not a px length (belongs in sizing.${axis})`
      });
    }
  }

  const base: Record<string, unknown> = {
    id: resolveElementId(raw, path, index, repairs, idPrefix, seenIds),
    type,
    x,
    y,
    width,
    height
  };

  if (typeof el.name === "string" && el.name) base.name = el.name;

  const rotation = asNumber(el.rotation);
  if (rotation !== undefined) base.rotation = rotation;

  const flipX = asBoolean(el.flipX);
  if (flipX) base.flipX = true;

  const flipY = asBoolean(el.flipY);
  if (flipY) base.flipY = true;

  const rawAny = el as Record<string, unknown>;
  const rotateX = asNumber(rawAny.rotateX);
  if (rotateX !== undefined) base.rotateX = rotateX;
  const rotateY = asNumber(rawAny.rotateY);
  if (rotateY !== undefined) base.rotateY = rotateY;
  const perspective = asNumber(rawAny.perspective);
  if (perspective !== undefined && perspective > 0) base.perspective = perspective;
  const skewX = asNumber(rawAny.skewX);
  if (skewX !== undefined) base.skewX = skewX;
  const skewY = asNumber(rawAny.skewY);
  if (skewY !== undefined) base.skewY = skewY;
  const offsetX = asNumber(rawAny.offsetX);
  if (offsetX !== undefined) base.offsetX = offsetX;
  const offsetY = asNumber(rawAny.offsetY);
  if (offsetY !== undefined) base.offsetY = offsetY;
  const scaleX = asNumber(rawAny.scaleX);
  if (scaleX !== undefined && scaleX >= 0) base.scaleX = Math.min(100, scaleX);
  const scaleY = asNumber(rawAny.scaleY);
  if (scaleY !== undefined && scaleY >= 0) base.scaleY = Math.min(100, scaleY);

  absorbTransform(raw, base, path, repairs);

  settleSkew(base, path, repairs);

  absorbWritingMode(el, base, type, path, repairs);

  const opacity = opacityValue(el.opacity);
  if (opacity !== undefined) base.opacity = opacity;

  if (el.alpha !== undefined) {
    repairs.push({
      kind: "element",
      path: `${path}/alpha`,
      message: `element-level "alpha" is not read; use "opacity" (alpha is a paint-layer property)`
    });
  }

  const visible = normalizeVisible(el, path, repairs);
  if (visible !== undefined) {
    base.visible = visible;
  } else if (type !== "boolean" && typeof el.display === "string" && canonicalKey(el.display) === "none") {
    base.visible = false;
  }

  const boxSizingRaw = el["box-sizing"] ?? (el as Record<string, unknown>).boxSizing;
  if (typeof boxSizingRaw === "string" && boxSizingRaw.trim()) {
    const boxSizing = canonicalKey(boxSizingRaw);
    if (boxSizing !== "border-box") {
      repairs.push({
        kind: "element",
        path: `${path}/box-sizing`,
        message:
          boxSizing === "content-box"
            ? 'box-sizing "content-box" is not supported (the engine always measures border-box); ignored'
            : `box-sizing "${boxSizingRaw}" is not one of border-box | content-box; ignored`
      });
    }
  }

  const locked = asBoolean(el.locked);
  if (locked !== undefined) base.locked = locked;

  const isMask = asBoolean(el.isMask);
  if (isMask !== undefined) base.isMask = isMask;

  const maskModeKey = el["mask-mode"] !== undefined ? "mask-mode" : "maskMode";
  const rawMaskMode = el[maskModeKey];
  const maskMode = normalizeMaskMode(rawMaskMode);
  if (maskMode) base.maskMode = maskMode;
  else if (typeof rawMaskMode === "string" && rawMaskMode.trim()) {
    repairs.push({
      kind: "element",
      path: `${path}/${maskModeKey}`,
      message: `${maskModeKey} "${rawMaskMode}" is not one of ${MASK_MODES.join(" | ")} and was dropped`
    });
  }

  const maskInvert = asBoolean(el["mask-invert"] ?? el.maskInvert);
  if (maskInvert !== undefined) base.maskInvert = maskInvert;

  const blend = readBlendMode(el);
  if (blend.mode) base.blendMode = blend.mode;
  else reportRefusedBlendMode(blend, "element", `${path}/blendMode`, repairs);

  const fillEnabled = asBoolean(el.fillEnabled);
  if (fillEnabled !== undefined) base.fillEnabled = fillEnabled;

  const hasInteractions = el.interactions !== undefined && el.interactions !== null;
  if (hasInteractions) {
    const normalized = normalizeInteractions(el.interactions);
    if (normalized.interactions) base.interactions = normalized.interactions;
    for (const message of normalized.repairs) {
      repairs.push({ kind: "element", path: `${path}/interactions`, message });
    }
  }

  if (type !== "frame" && el.section !== undefined) {
    repairs.push({
      kind: "layout",
      path: `${path}/section`,
      message: `only a frame can be a section; a ${type} has no region to name`
    });
  }

  if (el.slide !== undefined) {
    if (isSlideHostType(type)) {
      const slide = normalizeSlide(el.slide);
      if (slide) base.slide = slide;
    } else {
      repairs.push({
        kind: "dropped-property",
        path: `${path}/slide`,
        message: `slide is only read on a top-level ${SLIDE_HOST_TYPES.join(", ")} and was dropped from this ${type}`
      });
    }
  }

  if (isPlainObject(el.constraints)) {
    const constraints: Record<string, unknown> = {};
    const H_MODES = ["left", "right", "center", "stretch", "scale"];
    const V_MODES = ["top", "bottom", "center", "stretch", "scale"];
    if (typeof el.constraints.horizontal === "string" && H_MODES.includes(el.constraints.horizontal)) {
      constraints.horizontal = el.constraints.horizontal;
    }
    if (typeof el.constraints.vertical === "string" && V_MODES.includes(el.constraints.vertical)) {
      constraints.vertical = el.constraints.vertical;
    }
    const preserve = asBoolean(el.constraints.preserveAspectRatio);
    if (preserve !== undefined) constraints.preserveAspectRatio = preserve;
    if (Object.keys(constraints).length > 0) base.constraints = constraints;
  }

  if (isPlainObject(el.metadata)) base.metadata = el.metadata;

  if (isPlainObject(el.tokenBindings)) {
    const bindings: Record<string, string> = {};
    const cssToRuntimeBinding: Record<string, string> = {};
    for (const [runtime, css] of Object.entries(CSS_KEY_MAP)) {
      if (css !== "(flattened)") cssToRuntimeBinding[css] = runtime;
    }
    for (const [runtime, css] of Object.entries(FLAT_STYLE_KEYS)) {
      cssToRuntimeBinding[css] = runtime;
    }
    for (const [k, v] of Object.entries(el.tokenBindings as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) {
        const mapped = cssToRuntimeBinding[k] ?? (k.includes("-") ? camelCase(k) : k);
        bindings[mapped] = v.trim();
      }
    }
    if (Object.keys(bindings).length > 0) base.tokenBindings = bindings;
  }

  if (typeof el.themeMode === "string" && el.themeMode.trim()) {
    base.themeMode = el.themeMode.trim();
  }

  if (typeof el.numberMode === "string" && el.numberMode.trim()) {
    base.numberMode = el.numberMode.trim();
  }

  el = absorbFlatText(el, type, path, repairs);

  const ownLayout = type === "boolean" ? undefined : readFlatAutoLayout(el, path, repairs, type);
  const elRecord = el as Record<string, unknown>;

  const rawLayoutPosition = typeof el.position === "string" ? el.position : "";
  const layoutPosition = canonicalKey(rawLayoutPosition);
  const isAbsolute = layoutPosition === "absolute";
  if (isAbsolute) {
    base.position = "absolute";
  } else if (layoutPosition && layoutPosition !== "relative" && layoutPosition !== "static" && layoutPosition !== "flow") {
    repairs.push({
      kind: "layout",
      path: `${path}/position`,
      message: `"${rawLayoutPosition}" is not a layout position (expected "absolute")`
    });
  }

  let alignSelfValue: AutoLayout["align"] | undefined;
  const rawAlignSelf = elRecord["align-self"] ?? elRecord.alignSelf;
  if (rawAlignSelf !== undefined) {
    const written = canonicalKey(String(rawAlignSelf));
    const alignSelf = written === "flex-start" ? "start" : written === "flex-end" ? "end" : written;
    if (ALIGN_SELF_VALUES.has(alignSelf)) {
      alignSelfValue = alignSelf as AutoLayout["align"];
      base["align-self"] = toCssLine(alignSelf) as typeof base["align-self"];
    } else {
      repairs.push({
        kind: "layout",
        path: `${path}/align-self`,
        message: `"${String(rawAlignSelf)}" is not a cross-axis alignment (${[...ALIGN_SELF_VALUES].join("|")})`
      });
    }
  }

  alignSelfValue = resolveElementMargin(el, base, {
    parentLayout,
    isAbsolute,
    alignSelfValue,
    path,
    repairs
  });

  const flatSizing: ElementSizing = {};
  for (const [axis, rawValue] of [["width", el.width], ["height", el.height]] as const) {
    if (rawValue === undefined) continue;
    if (pxLength(rawValue) !== undefined) continue;
    const canon = typeof rawValue === "string" ? canonicalKey(rawValue) : "";
    if (canon === "100%") {
      if (parentBox && (!parentLayout || isAbsolute)) {
        flatSizing[`${axis}Expr`] = "100%";
        flatSizing[axis] = "fixed";
      } else {
        flatSizing[axis] = "fill";
        repairs.push({ kind: "sizing", path: `${path}/${axis}`, severity: "info", message: `outer "${axis}" ${JSON.stringify(rawValue)} moved into sizing.${axis} = "fill"` });
      }
      continue;
    }
    const dyn = parseDynamicLength(rawValue);
    if (dyn) {
      if (dyn.hasPercent && dyn.expr) {
        flatSizing[`${axis}Expr`] = dyn.expr;
        flatSizing[axis] = "fixed";
      }
      continue;
    }
    if (canon === "auto") {
      const autoMode = resolveCssAutoMode(
        { type, ownLayout, parentLayout, parentSizing, authoredWidth: undefined, authoredHeight: undefined, isAbsolute, alignSelf: alignSelfValue },
        axis
      );
      flatSizing[axis] = autoMode;
      repairs.push({ kind: "sizing", path: `${path}/${axis}`, severity: "info", message: `outer "${axis}" ${JSON.stringify(rawValue)} moved into sizing.${axis} = "${autoMode}"` });
      continue;
    }
    const mode = flatSizeMode(rawValue, axis);
    if (mode && mode !== "percent") {
      (flatSizing as Record<string, SizeMode>)[axis] = mode;
      repairs.push({ kind: "sizing", path: `${path}/${axis}`, severity: "info", message: `outer "${axis}" ${JSON.stringify(rawValue)} moved into sizing.${axis} = "${mode}"` });
    }
  }
  for (const [boundKey, kebabKey] of [
    ["minWidth", "min-width"],
    ["maxWidth", "max-width"],
    ["minHeight", "min-height"],
    ["maxHeight", "max-height"]
  ] as const) {
    const rawBound = el[boundKey] ?? el[kebabKey];
    if (rawBound === undefined) continue;
    const writtenKey = el[boundKey] !== undefined ? boundKey : kebabKey;
    const parsed = parseBoundLength(rawBound);
    if (!parsed) {
      const unit = lengthUnit(rawBound);
      repairs.push({
        kind: "sizing",
        path: `${path}/${writtenKey}`,
        message: `${writtenKey} ${JSON.stringify(rawBound)} is not a px length or % expression${unit && unit !== "px" ? ` (carries "${unit}")` : ""}`
      });
    } else if (parsed.expr !== undefined) {
      flatSizing[`${boundKey}Expr`] = parsed.expr;
    } else if (parsed.px !== undefined) {
      flatSizing[boundKey] = parsed.px;
    }
  }

  const parsedSizing = normalizeElementSizing(el.sizing, path, repairs);
  const sizing: ElementSizing = { ...flatSizing, ...(parsedSizing ?? {}) };

  if (isPlainObject(el.sizing)) {
    const legacyY = asCornerRadius(el.sizing.borderRadiusY);
    if (legacyY !== undefined && base.borderRadiusY === undefined) base.borderRadiusY = legacyY;
    const legacyExpr = typeof el.sizing.borderRadiusExpr === "string" ? el.sizing.borderRadiusExpr.trim() : undefined;
    if (legacyExpr && base.borderRadiusExpr === undefined) base.borderRadiusExpr = legacyExpr;
  }

  if (parsedSizing) {
    for (const boundKey of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
      const exprKey = `${boundKey}Expr` as const;
      if (parsedSizing[boundKey] !== undefined && parsedSizing[exprKey] === undefined) delete sizing[exprKey];
      if (parsedSizing[exprKey] !== undefined && parsedSizing[boundKey] === undefined) delete sizing[boundKey];
    }
  }

  const refForAxis = (axis: "width" | "height"): number | undefined => {
    if (!parentBox) return undefined;
    if (!parentLayout || isAbsolute) return axis === "width" ? parentBox.width : parentBox.height;
    const pMode = parentSizing?.[axis];
    if (pMode === "fit-content" || pMode === "max-content") return undefined;
    return axis === "width"
      ? (parentBox.contentWidth ?? parentBox.width)
      : (parentBox.contentHeight ?? parentBox.height);
  };
  for (const [boundKey, exprKey, axis] of [
    ["minWidth", "minWidthExpr", "width"],
    ["maxWidth", "maxWidthExpr", "width"],
    ["minHeight", "minHeightExpr", "height"],
    ["maxHeight", "maxHeightExpr", "height"]
  ] as const) {
    const expr = sizing[exprKey];
    if (typeof expr !== "string") continue;
    const ref = refForAxis(axis);
    if (ref === undefined) continue;
    const resolved = evalLengthExpr(expr, ref);
    if (resolved !== undefined) sizing[boundKey] = Math.max(0, round2(resolved));
  }
  for (const [axis, exprKey] of [["width", "widthExpr"], ["height", "heightExpr"]] as const) {
    const expr = sizing[exprKey];
    if (typeof expr !== "string") continue;
    const ref = refForAxis(axis);
    if (ref === undefined) continue;
    const resolved = evalLengthExpr(expr, ref);
    if (resolved !== undefined) {
      const pxVal = Math.max(0, round2(resolved));
      base[axis] = pxVal;
      if (axis === "width") width = pxVal;
      else height = pxVal;
    }
  }

  const declaredWidthMode = sizing.width;
  const declaredHeightMode = sizing.height;
  applySizingDefaults(sizing, {
    type,
    ownLayout,
    parentLayout,
    parentSizing,
    authoredWidth: pxLength(el.width) ?? widthDyn?.constantPx,
    authoredHeight: pxLength(el.height) ?? heightDyn?.constantPx,
    isAbsolute,
    alignSelf: alignSelfValue
  });

  if (type === "text" && declaredWidthMode === undefined && pxLength(el.width) === undefined) {
    const whiteSpace = el.whiteSpace ?? el["white-space"];
    if (typeof whiteSpace === "string" && canonicalKey(whiteSpace) === "nowrap") {
      sizing.width = "max-content";
      repairs.push({
        kind: "sizing",
        path: `${path}/white-space`,
        severity: "info",
        message: `"white-space: nowrap" measured the text as max-content`
      });
    }
  }

  const growKey = elRecord["flex-grow"] !== undefined ? "flex-grow" : elRecord.flexGrow !== undefined ? "flexGrow" : "flex";
  const growRaw = elRecord[growKey];
  let grow: number | undefined;
  let flexBasisPx: number | undefined;
  if (typeof growRaw === "number") {
    grow = growRaw;
  } else if (typeof growRaw === "string") {
    const trimmedFlex = growRaw.trim().toLowerCase();
    if (growKey === "flex" && trimmedFlex === "none") {
      grow = 0;
    } else if (growKey === "flex" && trimmedFlex === "auto") {
      grow = 1;
    } else {
      const tokens = splitTopLevelWhitespace(growRaw.trim());
      const firstNum = tokens[0] !== undefined ? Number(tokens[0]) : NaN;
      if (Number.isFinite(firstNum)) grow = firstNum;
      if (growKey === "flex" && tokens.length >= 3) {
        const basisPx = pxLength(tokens[2]);
        if (basisPx !== undefined && basisPx >= 0) flexBasisPx = basisPx;
      }
    }
  }
  if (grow !== undefined && grow > 0) {
    if (parentLayout && parentLayout.mode !== "grid") {
      const axis: "width" | "height" = parentLayout.direction === "row" ? "width" : "height";
      sizing[axis] = "fill";
      if (grow !== 1) base["flex-grow"] = grow;
    } else {
      repairs.push({
        kind: "layout",
        path: `${path}/${growKey}`,
        message: `"${growKey}" needs a flex parent to fill along; ignored`
      });
    }
  } else if (grow === 0 && flexBasisPx !== undefined && parentLayout && parentLayout.mode !== "grid") {
    const axis: "width" | "height" = parentLayout.direction === "row" ? "width" : "height";
    const authoredMain = axis === "width" ? authoredWidthRaw : authoredHeightRaw;
    const declaredMainMode = axis === "width" ? declaredWidthMode : declaredHeightMode;
    if (authoredMain === undefined && declaredMainMode === undefined) {
      base[axis] = round2(clampAxis({ sizing } as DesignElement, axis, flexBasisPx));
      if (axis === "width") width = base.width as number;
      else height = base.height as number;
      sizing[axis] = "fixed";
    }
  }

  if (Object.keys(sizing).length > 0) base.sizing = sizing;

  const shouldClampAtNormalize = (axis: "width" | "height"): boolean => {
    const mode = sizing[axis];
    if (mode === "fixed") return true;
    if (mode !== undefined) return false;
    const authored = axis === "width" ? authoredWidthRaw !== undefined : authoredHeightRaw !== undefined;
    return !parentLayout || isAbsolute || authored;
  };
  if (shouldClampAtNormalize("width")) {
    base.width = round2(clampAxis({ sizing } as DesignElement, "width", Number(base.width ?? width)));
  }
  if (shouldClampAtNormalize("height")) {
    base.height = round2(clampAxis({ sizing } as DesignElement, "height", Number(base.height ?? height)));
  }

  const aspectRaw = elRecord["aspect-ratio"] ?? elRecord.aspectRatio;
  if (authoredHooks && aspectRaw !== undefined) {
    let ratio: number | undefined;
    if (typeof aspectRaw === "number" && Number.isFinite(aspectRaw) && aspectRaw > 0) {
      ratio = aspectRaw;
    } else if (typeof aspectRaw === "string") {
      const m = /^\s*(\d+(?:\.\d+)?)\s*(?:\/\s*(\d+(?:\.\d+)?))?\s*$/.exec(aspectRaw);
      if (m) {
        const a = Number(m[1]);
        const b = m[2] !== undefined ? Number(m[2]) : 1;
        if (a > 0 && b > 0) ratio = a / b;
      }
    }
    if (ratio !== undefined) {
      if (authoredWidthRaw !== undefined && authoredHeightRaw === undefined) {
        sizing.height = "fixed";
        base.sizing = sizing;
        base.height = round2(clampAxis({ sizing } as DesignElement, "height", Number(base.width) / ratio));
      } else if (authoredHeightRaw !== undefined && authoredWidthRaw === undefined) {
        sizing.width = "fixed";
        base.sizing = sizing;
        base.width = round2(clampAxis({ sizing } as DesignElement, "width", Number(base.height) * ratio));
      }
      base.constraints = { ...((base.constraints as Record<string, unknown> | undefined) ?? {}), preserveAspectRatio: true };
    }
  }

  const insetRaw = elRecord.inset;
  const rightRaw = elRecord.right;
  const bottomRaw = elRecord.bottom;
  if (authoredHooks && (isAbsolute || !parentLayout) && (insetRaw !== undefined || rightRaw !== undefined || bottomRaw !== undefined)) {
    const parseInset = (rawVal: unknown): [number | undefined, number | undefined, number | undefined, number | undefined] => {
      if (typeof rawVal === "number" && Number.isFinite(rawVal)) return [rawVal, rawVal, rawVal, rawVal];
      if (typeof rawVal !== "string") return [undefined, undefined, undefined, undefined];
      const parts = rawVal.trim().split(/\s+/).map((p) => pxLength(p));
      if (parts.some((p) => p === undefined)) return [undefined, undefined, undefined, undefined];
      if (parts.length === 1) return [parts[0], parts[0], parts[0], parts[0]];
      if (parts.length === 2) return [parts[0], parts[1], parts[0], parts[1]];
      if (parts.length === 3) return [parts[0], parts[1], parts[2], parts[1]];
      if (parts.length === 4) return [parts[0], parts[1], parts[2], parts[3]];
      return [undefined, undefined, undefined, undefined];
    };
    const [inTop, inRight, inBottom, inLeft] = parseInset(insetRaw);
    const rawLeft = raw.left ?? raw.x;
    const rawTop = raw.top ?? raw.y;
    const leftPx = rawLeft !== undefined ? pxLength(rawLeft) : inLeft;
    const topPx = rawTop !== undefined ? pxLength(rawTop) : inTop;
    const rightPx = rightRaw !== undefined ? pxLength(rightRaw) : inRight;
    const bottomPx = bottomRaw !== undefined ? pxLength(bottomRaw) : inBottom;
    const nextConstraints: Record<string, unknown> = { ...((base.constraints as Record<string, unknown> | undefined) ?? {}) };

    if (leftPx !== undefined) base.x = round2(leftPx);
    if (topPx !== undefined) base.y = round2(topPx);
    if (parentBox) {
      if (leftPx !== undefined && rightPx !== undefined) {
        if (authoredWidthRaw === undefined) base.width = round2(Math.max(0, parentBox.width - leftPx - rightPx));
        nextConstraints.horizontal = "stretch";
      } else if (rightPx !== undefined) {
        base.x = round2(parentBox.width - rightPx - Number(base.width ?? width));
        nextConstraints.horizontal = "right";
      }
      if (topPx !== undefined && bottomPx !== undefined) {
        if (authoredHeightRaw === undefined) base.height = round2(Math.max(0, parentBox.height - topPx - bottomPx));
        nextConstraints.vertical = "stretch";
      } else if (bottomPx !== undefined) {
        base.y = round2(parentBox.height - bottomPx - Number(base.height ?? height));
        nextConstraints.vertical = "bottom";
      }
    }
    if (Object.keys(nextConstraints).length > 0) base.constraints = nextConstraints;
  }

  const rawScrollBehavior = elRecord.scrollBehavior ?? elRecord["scroll-behavior"];
  if (rawScrollBehavior === "fixed" || rawScrollBehavior === "sticky" || rawScrollBehavior === "scroll") {
    if (rawScrollBehavior !== "scroll") {
      base.scrollBehavior = rawScrollBehavior;
    }
  }

  const placedCell = readGridPlacement(el as Record<string, unknown>, (key, value) => {
    repairs.push({
      kind: "layout",
      path: `${path}/${key}`,
      message: `${key} ${JSON.stringify(value)} is not a CSS grid line range (e.g. "2 / span 2")`
    });
  });
  if (placedCell) base["grid-area"] = placedCell;

  const effects = normalizeEffects(el.effects);

  const backdropFilterRaw = el["backdrop-filter"];
  if (
    authoredHooks &&
    typeof backdropFilterRaw === "string" &&
    backdropFilterRaw.trim() &&
    backdropFilterRaw.trim() !== "none"
  ) {
    const parsed = authoredHooks.parseFilterValue(backdropFilterRaw);
    if (parsed.blur !== undefined && parsed.blur > 0) {
      effects.push({ type: "backdrop-blur", blur: parsed.blur, enabled: true });
      repairs.push({
        kind: "effect",
        path: `${path}/backdrop-filter`,
        severity: "info",
        message: 'CSS "backdrop-filter" blur() converted to effects[].type = "backdrop-blur"'
      });
    }
    const refused = [...(parsed.filter ? Object.keys(parsed.filter) : []), ...parsed.unsupported];
    if (refused.length > 0) {
      repairs.push({
        kind: "effect",
        path: `${path}/backdrop-filter`,
        message: `backdrop-filter functions with no field on the backdrop were skipped: ${[...new Set(refused)].join(", ")}`
      });
    }
  }

  const boxShadowRaw = el.boxShadow ?? (el as Record<string, unknown>)["box-shadow"];
  if (authoredHooks && typeof boxShadowRaw === "string" && boxShadowRaw.trim() && boxShadowRaw.trim() !== "none") {
    const bsEffects = authoredHooks.normalizeBoxShadow(boxShadowRaw);
    if (bsEffects && bsEffects.length) {
      effects.push(...bsEffects);
      if (raw.boxShadow !== undefined || bsEffects.length > 1) {
        repairs.push({
          kind: "effect",
          path: `${path}/boxShadow`,
          severity: "info",
          message: 'CSS "boxShadow" expanded into effects[] (stored bottom-first)'
        });
      }
    }
  }
  if (effects.length > 0) base.effects = effects;

  const rawAdjust = el.adjust ?? (typeof el.filter === "string" ? el.filter : undefined);
  const colorFilter = normalizeColorFilter(rawAdjust, `${path}/adjust`, repairs, "element");
  let baseAdjust = colorFilter;
  const filterRaw = typeof rawAdjust === "string" ? rawAdjust.trim() : "";
  if (authoredHooks && filterRaw && filterRaw !== "none") {
    const parsed = authoredHooks.parseFilterValue(filterRaw);
    if (parsed.filter) {
      baseAdjust = normalizeColorFilter({ ...(baseAdjust || {}), ...parsed.filter }, `${path}/adjust`, repairs, "element");
    }
    if (parsed.blur !== undefined) effects.push({ type: "layer-blur", blur: parsed.blur, enabled: true });
    for (const sh of parsed.shadows) effects.push(authoredHooks.shadowToEffect(sh));
    if (parsed.unsupported.length) {
      repairs.push({
        kind: "effect",
        path: `${path}/adjust`,
        message: `filter functions not expressible in the DSL were skipped: ${parsed.unsupported.join(", ")}`
      });
    }
    if (effects.length > 0) base.effects = effects;
  }
  if (baseAdjust) base.adjust = baseAdjust;

  const readStyleId = (k: string) => {
    const v = el[k];
    return typeof v === "string" ? v.trim() || undefined : v === null ? null : undefined;
  };
  const fillStyleId = readStyleId("fillStyleId");
  if (fillStyleId !== undefined) base.fillStyleId = fillStyleId;
  const strokeStyleId = readStyleId("strokeStyleId");
  if (strokeStyleId !== undefined) base.strokeStyleId = strokeStyleId;
  const effectStyleId = readStyleId("effectStyleId");
  if (effectStyleId !== undefined) base.effectStyleId = effectStyleId;

  const layoutGuideStyleId = readStyleId("layoutGuideStyleId");
  if (typeof layoutGuideStyleId === "string") {
    if (type === "componentSet") {
      repairs.push({
        kind: "layout",
        path: `${path}/layoutGuideStyleId`,
        message:
          'type "componentSet" has no stable box — it is fitted to its variants on load — so a layout guide style cannot be bound to it. Bind it to the variants.'
      });
    } else {
      base.layoutGuideStyleId = layoutGuideStyleId;
    }
  }

  let cachedChildParentBox:
    | { width: number; height: number; contentWidth: number; contentHeight: number }
    | undefined;
  const getChildParentBox = () => {
    if (!cachedChildParentBox) {
      const childParentPadding = ownLayout
        ? resolveContentInsets(base as unknown as DesignElement, ownLayout.padding)
        : [0, 0, 0, 0];
      cachedChildParentBox = {
        width: Number(base.width ?? width),
        height: Number(base.height ?? height),
        contentWidth: Math.max(0, Number(base.width ?? width) - childParentPadding[1] - childParentPadding[3]),
        contentHeight: Math.max(0, Number(base.height ?? height) - childParentPadding[0] - childParentPadding[2])
      };
    }
    return cachedChildParentBox;
  };
  const normalizeChild = (child: unknown, childPath: string, childIndex: number): DesignElement | null =>
    normalizeElement(
      child,
      childPath,
      childIndex,
      repairs,
      `${String(base.id)}_`,
      ownLayout ?? null,
      preserveUnknown,
      seenIds,
      rawComponentBoxes,
      Object.keys(sizing).length > 0 ? sizing : null,
      getChildParentBox(),
      authoredHooks
    );

  ELEMENT_BRANCHES[type]({
    el,
    base,
    path,
    repairs,
    type,
    box: {
      x: Number(base.x ?? x),
      y: Number(base.y ?? y),
      width: Number(base.width ?? width),
      height: Number(base.height ?? height)
    },
    sizing,
    ownLayout,
    normalizeChild,
    authoredHooks
  });
  if (Object.keys(sizing).length > 0) base.sizing = sizing;

  const hoverBox = {
    width: Number(base.width ?? width),
    height: Number(base.height ?? height)
  };
  if (isPlainObject(el.hover)) {
    const hoverInput = authoredHooks ? withAliasSpellings(el.hover, `${path}/hover`, repairs) : el.hover;
    const hover = normalizeElementStateStyle(hoverInput, `${path}/hover`, repairs, hoverBox, authoredHooks);
    if (hover) base.hover = hover;
  }
  if (isPlainObject(el.pressed)) {
    const pressedInput = authoredHooks ? withAliasSpellings(el.pressed, `${path}/pressed`, repairs) : el.pressed;
    const pressed = normalizeElementStateStyle(pressedInput, `${path}/pressed`, repairs, hoverBox, authoredHooks);
    if (pressed) base.pressed = pressed;
  }
  if (el.stateTransition !== undefined && el.stateTransition !== null) {
    const stateTransition = normalizeElementStateTransition(el.stateTransition);
    if (stateTransition) base.stateTransition = stateTransition;
  }
  if (asBoolean(el.followParentState) === true) {
    base.followParentState = true;
  }

  if (el.outline !== undefined && (base as Record<string, unknown>).outline === undefined) {
    repairs.push({
      kind: "dropped-property",
      path: `${path}/outline`,
      message: `outline ${JSON.stringify(el.outline)} is not a text glyph outline ({ d }); CSS's outline ring has no field — use strokes`
    });
  }

  if (preserveUnknown) {
    for (const key of Object.keys(el)) {
      if (!isKnownElementKey(key) && (base as any)[key] === undefined) {
        (base as any)[key] = el[key];
      }
    }
  } else {
    for (const key of Object.keys(el)) {
      const problem = unknownElementKey(key, type);
      if (!problem) continue;

      repairs.push({ kind: "dropped-property", path: `${path}/${key}`, message: problem });
    }
  }

  return base as unknown as DesignElement;
}