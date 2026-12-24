import { numberModeOf, themeOf } from "../token-value";
import type { Variables } from "./resolve-values";
import { backgroundLayers, paintFromBackgroundImage, parseCssColor, type ParsedShadow } from "./css-values";
import { canonicalKey, isPlainObject, type NormalizationRepair } from "./shared";
import {
  buildTokenRefTable,
  colorOf,
  createTokenVarResolver,
  finishColorSlot,
  finishNumberSlot,
  lookupToken,
  numberOf,
  parseTokenRef,
  reportSlotError,
  resolveSlotRef,
  resolveTokenRef,
  type ShorthandModes,
  type TokenRefTable,
  type TokenSlotContext
} from "./token-var-bridge";

export {
  buildTokenRefTable,
  createTokenVarResolver,
  lookupToken,
  parseTokenRef,
  resolveTokenRef,
  type ShorthandModes,
  type TokenRefTable
};

export interface TokenShorthandHelpers {
  expandFourSides: <T>(items: T[]) => [T, T, T, T];
  hasBoxSideLonghands: (el: Record<string, unknown>, box: "padding" | "margin") => boolean;
  splitTopLevelWhitespace: (raw: string) => string[];
  cornerRadiusInput: (el: Record<string, unknown>) => unknown;
  parseBorderShorthand: (raw: string) => { width?: number; style?: string; color?: string } | undefined;
  parseRadiusString: (raw: string, box?: { width: number; height: number }) => unknown;
  parseBoxShadows: (raw: string) => ParsedShadow[];
  bindNumberToken: (el: Record<string, unknown>, property: string, tokenId: string, value: number) => Record<string, unknown>;
  withoutNumberBinding: (bindings: Record<string, string> | undefined, prop: string) => Record<string, string> | undefined;
  writeNumberValue: (el: Record<string, unknown>, prop: string, value: number) => Record<string, unknown>;
  numberTokenPropValue: (prop: string, value: number) => number | `${number}px`;
  CORNER_SLOTS: Record<string, number>;
  PADDING_SLOTS: Record<string, number>;
}

const COLOR_ALIASES: ReadonlyArray<readonly [string, "fills"]> = [
  ["background-color", "fills"],
  ["background", "fills"],
  ["color", "fills"]
];

const COLOR_STACKS: readonly string[] = ["fills", "strokes", "effects"];

const NUMBER_SLOTS: Readonly<Record<string, string>> = {
  gap: "gap",
  "row-gap": "row-gap",
  "column-gap": "column-gap",
  padding: "padding",
  width: "width",
  height: "height",
  "border-radius": "borderRadius",
  radius: "borderRadius",
  "corner-radius": "borderRadius",
  "border-top-left-radius": "borderTopLeftRadius",
  "border-top-right-radius": "borderTopRightRadius",
  "border-bottom-right-radius": "borderBottomRightRadius",
  "border-bottom-left-radius": "borderBottomLeftRadius",
  "stroke-width": "strokeWidth",
  "border-width": "strokeWidth",
  "font-size": "fontSize",
  "line-height": "lineHeight",
  "letter-spacing": "letterSpacing"
};

const TYPE_SLOTS: ReadonlySet<string> = new Set(["fontSize", "lineHeight", "letterSpacing"]);

const PADDING_SIDE_PROPS: Readonly<Record<string, string>> = {
  top: "paddingTop",
  t: "paddingTop",
  right: "paddingRight",
  r: "paddingRight",
  bottom: "paddingBottom",
  b: "paddingBottom",
  left: "paddingLeft",
  l: "paddingLeft"
};

const PADDING_TUPLE_BINDINGS = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"] as const;

const REFUSED_NUMBER_SLOTS: Readonly<Record<string, string>> = {
  "border-top-width": "a per-side stroke weight is an input alias; bind `strokeWidth`",
  "border-right-width": "a per-side stroke weight is an input alias; bind `strokeWidth`",
  "border-bottom-width": "a per-side stroke weight is an input alias; bind `strokeWidth`",
  "border-left-width": "a per-side stroke weight is an input alias; bind `strokeWidth`"
};

export const TOKEN_SHORTHAND_KEYS = {
  color: [...COLOR_ALIASES.map(([key]) => key), "border-color", ...COLOR_STACKS],
  number: Object.keys(NUMBER_SLOTS)
} as const;

export const TOKEN_SHORTHAND_BINDINGS: Readonly<Record<string, string>> = NUMBER_SLOTS;

function applyToPaint(
  entry: unknown,
  ctx: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[]
): unknown {
  if (typeof entry === "string") {
    const resolved = resolveSlotRef(entry, ctx.table, ctx.vars);
    if (!resolved) return entry;
    const applied = finishColorSlot(resolved, ctx, path, repairs);
    return applied ? { type: "solid", color: applied.color, tokenId: applied.token.id } : undefined;
  }
  if (!isPlainObject(entry)) return entry;

  let out: Record<string, unknown> | null = null;
  const edit = () => (out ??= { ...entry });

  const colorResolved = resolveSlotRef(entry.color, ctx.table, ctx.vars);
  if (colorResolved) {
    const applied = finishColorSlot(colorResolved, ctx, `${path}/color`, repairs);
    if (!applied) return undefined;
    edit().color = applied.color;
    edit().tokenId = applied.token.id;
  } else {
    const bound = lookupToken(entry.tokenId, ctx.table);
    if (bound) {
      const color = colorOf(bound, ctx);
      edit().tokenId = bound.id;
      if (color !== undefined) edit().color = color;
    }
  }

  if (isPlainObject(entry.paint)) {
    const rewrittenPaint = applyToPaint(entry.paint, ctx, `${path}/paint`, repairs);
    if (rewrittenPaint === undefined) return undefined;
    if (rewrittenPaint !== entry.paint) edit().paint = rewrittenPaint;
  }

  const stops = entry.stops;
  if (
    Array.isArray(stops) &&
    stops.some((stop) => isPlainObject(stop) && (resolveSlotRef(stop.color, ctx.table, ctx.vars) || stop.tokenId))
  ) {
    edit().stops = stops.map((stop, index) => {
      if (!isPlainObject(stop)) return stop;
      const resolved = resolveSlotRef(stop.color, ctx.table, ctx.vars);
      if (resolved) {
        const applied = finishColorSlot(resolved, ctx, `${path}/stops/${index}`, repairs);
        return applied ? { ...stop, color: applied.color, tokenId: applied.token.id } : stop;
      }
      const bound = lookupToken(stop.tokenId, ctx.table);
      if (bound) {
        const color = colorOf(bound, ctx);
        return { ...stop, tokenId: bound.id, ...(color !== undefined ? { color } : {}) };
      }
      return stop;
    });
  }

  return out ?? entry;
}

function applyToSpans(
  spans: unknown[],
  mode: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[]
): unknown[] {
  let changed = false;
  const nextSpans = spans.map((span, index) => {
    if (!isPlainObject(span) || !isPlainObject(span.style)) return span;
    const rawStyle = span.style as Record<string, unknown>;
    let nextStyle: Record<string, unknown> | null = null;
    const editStyle = () => (nextStyle ??= { ...rawStyle });

    for (const [styleKey, styleVal] of Object.entries(rawStyle)) {
      const canon = canonicalKey(styleKey);
      const isColor = canon === "color" || canon === "fill";
      const isNum = canon === "font-size" || canon === "size" || canon === "letter-spacing";
      if (!isColor && !isNum) continue;
      const resolved = resolveSlotRef(styleVal, mode.table, mode.vars);
      if (!resolved) continue;
      const itemPath = `${path}/spans/${index}/style/${styleKey}`;
      if (isColor) {
        const applied = finishColorSlot(resolved, mode, itemPath, repairs);
        if (!applied) delete editStyle()[styleKey];
        else editStyle()[styleKey] = applied.color;
      } else {
        const applied = finishNumberSlot(resolved, mode, itemPath, repairs);
        if (!applied) delete editStyle()[styleKey];
        else editStyle()[styleKey] = applied.value;
      }
    }

    if (!nextStyle) return span;
    changed = true;
    if (Object.keys(nextStyle).length === 0) {
      const { style: _empty, ...rest } = span;
      return rest;
    }
    return { ...span, style: nextStyle };
  });
  return changed ? nextSpans : spans;
}

function applyToStyleEntry(
  entry: Record<string, unknown>,
  base: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[],
  numberTokenPropValue: TokenShorthandHelpers["numberTokenPropValue"]
): Record<string, unknown> {
  let out = entry;
  const edit = () => (out === entry ? (out = { ...entry }) : out);

  for (const stack of ["paints", "fills", "strokes", "effects"] as const) {
    const arr = entry[stack];
    if (!Array.isArray(arr)) continue;
    let stackChanged = false;
    const next: unknown[] = [];
    arr.forEach((item, index) => {
      const rewritten = applyToPaint(item, base, `${path}/${stack}/${index}`, repairs);
      if (rewritten === undefined) {
        stackChanged = true;
        return;
      }
      if (rewritten !== item) stackChanged = true;
      next.push(rewritten);
    });
    if (stackChanged) edit()[stack] = next;
  }

  const styleType = entry.styleType ?? entry.type;
  if (styleType === "text" && isPlainObject(entry.style)) {
    const rawStyle = entry.style as Record<string, unknown>;
    let nextStyle: Record<string, unknown> | null = null;
    const editStyle = () => (nextStyle ??= { ...rawStyle });
    for (const [key, val] of Object.entries(rawStyle)) {
      const canon = canonicalKey(key);
      const target = canon === "font-size" || canon === "size"
        ? "fontSize"
        : canon === "line-height"
          ? "lineHeight"
          : canon === "letter-spacing"
            ? "letterSpacing"
            : undefined;
      if (!target) continue;
      const resolved = resolveSlotRef(val, base.table, base.vars);
      if (!resolved) continue;
      const applied = finishNumberSlot(resolved, base, `${path}/style/${key}`, repairs);
      if (!applied) {
        delete editStyle()[key];
        continue;
      }
      const draftStyle = editStyle();
      if (key !== target) delete draftStyle[key];
      draftStyle[target] = numberTokenPropValue(target, applied.value);
      const prevBindings = isPlainObject(draftStyle.tokenBindings)
        ? (draftStyle.tokenBindings as Record<string, string>)
        : {};
      draftStyle.tokenBindings = { ...prevBindings, [target]: applied.token.id };
    }
    if (nextStyle) edit().style = nextStyle;
  }

  return out;
}

function splitTopCommas(raw: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of raw) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function parseGradientLayerWithTokens(
  layer: string,
  width: number,
  height: number,
  ctx: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[],
  splitTopLevelWhitespace: (raw: string) => string[]
): { paint: Record<string, unknown>; bound: boolean } | null {
  const m = /^(linear-gradient|radial-gradient|conic-gradient)\(([\s\S]*)\)$/i.exec(layer.trim());
  if (!m) return null;
  const fnName = m[1].toLowerCase();
  const parts = splitTopCommas(m[2]);
  if (parts.length < 2) return null;

  let bound = false;
  const stopTokenIds: Array<string | undefined> = [];
  const rewrittenParts: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const tokens = splitTopLevelWhitespace(part);
    if (tokens.length === 0) {
      rewrittenParts.push(part);
      continue;
    }
    const first = tokens[0];
    const resolved = resolveSlotRef(first, ctx.table, ctx.vars);
    if (resolved) {
      const applied = finishColorSlot(resolved, ctx, `${path}/stops/${stopTokenIds.length}`, repairs);
      if (!applied) return null;
      bound = true;
      const rest = tokens.slice(1);
      const offsetCount = Math.max(1, rest.length);
      for (let k = 0; k < offsetCount; k++) stopTokenIds.push(applied.token.id);
      rewrittenParts.push(rest.length > 0 ? `${applied.color} ${rest.join(" ")}` : applied.color);
    } else {
      const isPreamble =
        i === 0 &&
        ((fnName === "linear-gradient" && /^(?:-?[\d.]+deg|to\s)/i.test(part)) ||
          (fnName === "radial-gradient" && parseCssColor(first) === null && first.toLowerCase() !== "transparent") ||
          (fnName === "conic-gradient" && /^(?:from|at)\s/i.test(part)));
      if (!isPreamble) {
        const rest = tokens.slice(1);
        const offsetCount = Math.max(1, rest.length);
        for (let k = 0; k < offsetCount; k++) stopTokenIds.push(undefined);
      }
      rewrittenParts.push(part);
    }
  }

  const parsed = paintFromBackgroundImage(`${fnName}(${rewrittenParts.join(", ")})`, width, height);
  if (!parsed) return null;
  const out = { ...(parsed as unknown as Record<string, unknown>) };
  if (bound && Array.isArray(out.stops)) {
    out.stops = (out.stops as Array<Record<string, unknown>>).map((stop, idx) =>
      stopTokenIds[idx] ? { ...stop, tokenId: stopTokenIds[idx] } : stop
    );
  }
  return { paint: out, bound };
}

function parseBackgroundWithTokens(
  raw: string,
  width: number,
  height: number,
  ctx: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[],
  splitTopLevelWhitespace: (raw: string) => string[]
): Array<Record<string, unknown>> | null {
  const layers = backgroundLayers(raw);
  if (layers.length === 0) return null;
  let anyBound = false;
  const topFirst: Array<Record<string, unknown>> = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    const solidResolved = resolveSlotRef(layer, ctx.table, ctx.vars);
    if (solidResolved) {
      const applied = finishColorSlot(solidResolved, ctx, `${path}/${i}`, repairs);
      if (!applied) return null;
      anyBound = true;
      topFirst.push({ type: "solid", color: applied.color, tokenId: applied.token.id });
      continue;
    }
    const grad = parseGradientLayerWithTokens(layer, width, height, ctx, `${path}/${i}`, repairs, splitTopLevelWhitespace);
    if (grad) {
      if (grad.bound) anyBound = true;
      topFirst.push(grad.paint);
      continue;
    }
    const cssCol = parseCssColor(layer);
    if (cssCol) {
      topFirst.push({
        type: "solid",
        color: cssCol.color,
        ...(cssCol.opacity !== undefined ? { opacity: cssCol.opacity } : {})
      });
      continue;
    }
    return null;
  }
  if (!anyBound) return null;
  return topFirst.reverse();
}

function applyToCanvas(
  rawCanvas: unknown,
  ctx: TokenSlotContext,
  path: string,
  repairs: NormalizationRepair[]
): unknown {
  if (!isPlainObject(rawCanvas)) return rawCanvas;
  let out: Record<string, unknown> | null = null;
  const edit = () => (out ??= { ...rawCanvas });
  for (const key of ["background", "backgroundColor"] as const) {
    if (rawCanvas[key] === undefined) continue;
    const next = applyToPaint(rawCanvas[key], ctx, `${path}/${key}`, repairs);
    if (next !== rawCanvas[key]) {
      edit()[key] = next;
    }
  }
  return out ?? rawCanvas;
}

export function createTokenShorthand(h: TokenShorthandHelpers) {
  function applyToElement(
    el: Record<string, unknown>,
    ctx: TokenSlotContext,
    path: string,
    repairs: NormalizationRepair[]
  ): Record<string, unknown> {
    let out = el;
    const edit = () => (out === el ? (out = { ...el }) : out);

    const byCanon = new Map<string, string>();
    for (const key of Object.keys(el)) {
      const canon = canonicalKey(key);
      if (!byCanon.has(canon)) byCanon.set(canon, key);
    }

    const mode: TokenSlotContext =
      (typeof el.themeMode === "string" && el.themeMode) || (typeof el.numberMode === "string" && el.numberMode)
        ? {
            ...ctx,
            theme: typeof el.themeMode === "string" && el.themeMode ? el.themeMode : ctx.theme,
            numberMode: typeof el.numberMode === "string" && el.numberMode ? el.numberMode : ctx.numberMode
          }
        : ctx;

    for (const [key, target] of COLOR_ALIASES) {
      const own = byCanon.get(key);
      if (own === undefined) continue;
      const rawVal = el[own];
      const resolved = resolveSlotRef(rawVal, mode.table, mode.vars);
      if (resolved) {
        if (el.fills !== undefined) {
          repairs.push({
            kind: "token",
            path: `${path}/${own}`,
            severity: "info",
            message: `"${own}" ignored: fills is already set`
          });
          continue;
        }
        const applied = finishColorSlot(resolved, mode, `${path}/${own}`, repairs);
        if (!applied) {
          delete edit()[own];
          continue;
        }
        const draft = edit();
        delete draft[own];
        (draft as Record<string, unknown>)[target] = [{ type: "solid", color: applied.color, tokenId: applied.token.id }];
        break;
      }
      if (
        key !== "color" &&
        el.fills === undefined &&
        typeof rawVal === "string" &&
        (rawVal.includes("var(") || rawVal.includes("$"))
      ) {
        const parsedStack = parseBackgroundWithTokens(
          rawVal,
          typeof el.width === "number" ? el.width : 100,
          typeof el.height === "number" ? el.height : 100,
          mode,
          `${path}/${own}`,
          repairs,
          h.splitTopLevelWhitespace
        );
        if (parsedStack) {
          const draft = edit();
          delete draft[own];
          (draft as Record<string, unknown>)[target] = parsedStack;
          break;
        }
      }
    }

    const borderColorKey = byCanon.get("border-color");
    const borderColorResolved = borderColorKey ? resolveSlotRef(el[borderColorKey], mode.table, mode.vars) : null;
    if (borderColorKey && borderColorResolved) {
      if (el.border !== undefined) {
        repairs.push({
          kind: "token",
          path: `${path}/${borderColorKey}`,
          severity: "info",
          message: `"${borderColorKey}" ignored: border is already set (write the token there)`
        });
      } else {
        const applied = finishColorSlot(borderColorResolved, mode, `${path}/${borderColorKey}`, repairs);
        if (!applied) {
          delete edit()[borderColorKey];
        } else {
          const draft = edit();
          delete draft[borderColorKey];
          draft.border = { color: applied.color, tokenId: applied.token.id };
        }
      }
    }

    if (typeof el.border === "string") {
      const parsed = h.parseBorderShorthand(el.border);
      const resolved = parsed?.color ? resolveSlotRef(parsed.color, mode.table, mode.vars) : null;
      if (resolved) {
        const applied = finishColorSlot(resolved, mode, `${path}/border`, repairs);
        if (!applied) {
          delete edit().border;
        } else {
          edit().border = {
            ...(parsed!.width !== undefined ? { width: parsed!.width } : {}),
            ...(parsed!.style ? { style: parsed!.style } : {}),
            color: applied.color,
            tokenId: applied.token.id
          };
        }
      }
    } else if (isPlainObject(el.border)) {
      const rewritten = applyToPaint(el.border, mode, `${path}/border`, repairs);
      if (rewritten === undefined) delete edit().border;
      else if (rewritten !== el.border) edit().border = rewritten;
    }

    for (const side of ["border-top", "border-right", "border-bottom", "border-left"]) {
      const value = el[side];
      if (typeof value !== "string") continue;
      const parsed = h.parseBorderShorthand(value);
      const ref = parsed?.color ? parseTokenRef(parsed.color) : null;
      if (!ref) continue;
      repairs.push({
        kind: "token",
        path: `${path}/${side}`,
        message: `"$${ref}" in "${side}" is not supported: one colour covers every side, so write it in "border"`
      });
    }

    if (typeof el.boxShadow === "string" && el.boxShadow.includes("$")) {
      const ref = h
        .parseBoxShadows(el.boxShadow)
        .map((shadow) => parseTokenRef(shadow.color))
        .find((candidate): candidate is string => Boolean(candidate));
      if (ref) {
        repairs.push({
          kind: "token",
          path: `${path}/boxShadow`,
          message: `"$${ref}" in "boxShadow" is not supported: write the shadow as an effects[] entry that carries both "color" and "tokenId"`
        });
      }
    }

    for (const stack of COLOR_STACKS) {
      const value = el[stack];
      if (!Array.isArray(value)) continue;
      let changed = false;
      const next: unknown[] = [];
      value.forEach((entry, index) => {
        const rewritten = applyToPaint(entry, mode, `${path}/${stack}/${index}`, repairs);
        if (rewritten === undefined) {
          changed = true;
          return;
        }
        if (rewritten !== entry) changed = true;
        next.push(rewritten);
      });
      if (changed) edit()[stack] = next;
    }

    for (const [canonical, own] of byCanon) {
      const binding = NUMBER_SLOTS[canonical];
      const refused = REFUSED_NUMBER_SLOTS[canonical];
      const resolved = resolveSlotRef(el[own], mode.table, mode.vars);
      if (!resolved || (binding === undefined && refused === undefined)) continue;

      if (refused !== undefined) {
        repairs.push({
          kind: "token",
          path: `${path}/${own}`,
          message: `${resolved.label} in "${own}" is not supported: ${refused}`
        });
        delete edit()[own];
        continue;
      }
      if (TYPE_SLOTS.has(binding) && typeof el.type === "string" && el.type.toLowerCase() !== "text") {
        repairs.push({
          kind: "token",
          path: `${path}/${own}`,
          message: `"${own}" is read on a text layer only; the token was not bound`
        });
        delete edit()[own];
        continue;
      }

      const applied = finishNumberSlot(resolved, mode, `${path}/${own}`, repairs);
      if (!applied) {
        delete edit()[own];
        continue;
      }

      let next = h.bindNumberToken(out, binding, applied.token.id, applied.value);
      if (binding === "strokeWidth" && !Array.isArray(el.strokes)) {
        next = { ...next, strokeWidth: applied.value };
      }
      out = next;
      if (own !== binding) delete (out as Record<string, unknown>)[own];
    }

    for (const [sideCanon, sideProp] of [
      ["padding-top", "paddingTop"],
      ["padding-right", "paddingRight"],
      ["padding-bottom", "paddingBottom"],
      ["padding-left", "paddingLeft"]
    ] as const) {
      const own = byCanon.get(sideCanon);
      if (own === undefined) continue;
      const resolved = resolveSlotRef(el[own], mode.table, mode.vars);
      if (!resolved) continue;
      const applied = finishNumberSlot(resolved, mode, `${path}/${own}`, repairs);
      if (!applied) {
        delete edit()[own];
        continue;
      }
      const draft = edit();
      draft[own] = applied.value;
      const cleared = h.withoutNumberBinding(draft.tokenBindings as Record<string, string> | undefined, sideProp) ?? {};
      draft.tokenBindings = { ...cleared, [sideProp]: applied.token.id };
    }

    if (isPlainObject(out.padding)) {
      const rawPad = out.padding as Record<string, unknown>;
      const nextPad: Record<string, unknown> = { ...rawPad };
      let padChanged = false;
      const addedBindings: Record<string, string> = {};
      for (const [sideKey, sideVal] of Object.entries(rawPad)) {
        const sideProp = PADDING_SIDE_PROPS[sideKey];
        if (!sideProp) continue;
        const resolved = resolveSlotRef(sideVal, mode.table, mode.vars);
        if (!resolved) continue;
        padChanged = true;
        const applied = finishNumberSlot(resolved, mode, `${path}/padding/${sideKey}`, repairs);
        if (!applied) {
          delete nextPad[sideKey];
        } else {
          nextPad[sideKey] = applied.value;
          addedBindings[sideProp] = applied.token.id;
        }
      }
      if (padChanged) {
        const draft = edit();
        if (Object.keys(rawPad).length > 0 && Object.keys(nextPad).length === 0) {
          delete draft.padding;
        } else {
          draft.padding = nextPad;
        }
        if (Object.keys(addedBindings).length > 0) {
          const cleared = h.withoutNumberBinding(draft.tokenBindings as Record<string, string> | undefined, "padding") ?? {};
          draft.tokenBindings = { ...cleared, ...addedBindings };
        }
      }
    } else if (Array.isArray(out.padding) || typeof out.padding === "string") {
      const rawItems = Array.isArray(out.padding)
        ? out.padding
        : h.splitTopLevelWhitespace(out.padding.trim());
      const multi = Array.isArray(out.padding) ? rawItems.length >= 1 && rawItems.length <= 4 : rawItems.length >= 2 && rawItems.length <= 4;
      if (multi && rawItems.some((item) => resolveSlotRef(item, mode.table, mode.vars) !== null)) {
        const draft = edit();
        if (rawItems.length === 1) {
          const resolved = resolveSlotRef(rawItems[0], mode.table, mode.vars)!;
          const applied = finishNumberSlot(resolved, mode, `${path}/padding`, repairs);
          if (!applied) {
            delete draft.padding;
          } else {
            out = h.bindNumberToken(out, "padding", applied.token.id, applied.value);
            edit().padding = [applied.value, applied.value, applied.value, applied.value];
          }
        } else {
          const sides = h.expandFourSides(rawItems);
          const nextSides: unknown[] = [...sides];
          const sideBindings: Record<string, string> = {};
          let failed = false;
          for (let i = 0; i < 4; i++) {
            const resolved = resolveSlotRef(sides[i], mode.table, mode.vars);
            if (!resolved) continue;
            const applied = finishNumberSlot(resolved, mode, `${path}/padding`, repairs);
            if (!applied) {
              failed = true;
              break;
            }
            nextSides[i] = applied.value;
            sideBindings[PADDING_TUPLE_BINDINGS[i]] = applied.token.id;
          }
          if (failed) {
            delete draft.padding;
          } else {
            draft.padding = nextSides;
            const cleared = h.withoutNumberBinding(draft.tokenBindings as Record<string, string> | undefined, "padding") ?? {};
            draft.tokenBindings = { ...cleared, ...sideBindings };
          }
        }
      }
    }

    if (Array.isArray(out.spans)) {
      const nextSpans = applyToSpans(out.spans, mode, path, repairs);
      if (nextSpans !== out.spans) edit().spans = nextSpans;
    }

    const bindings = out.tokenBindings;
    if (isPlainObject(bindings)) {
      for (const [prop, bound] of Object.entries(bindings)) {
        const token = lookupToken(bound, mode.table);
        if (!token) continue;
        const value = numberOf(token, mode);
        if (value === undefined) {
          reportSlotError("type", String(bound), `${path}/tokenBindings/${prop}`, "number", repairs);
          continue;
        }
        const draft = edit();
        draft.tokenBindings = { ...(draft.tokenBindings as Record<string, string>), [prop]: token.id };
        if (h.CORNER_SLOTS[prop] !== undefined && draft.borderRadius === undefined) {
          const radiusRaw = h.cornerRadiusInput(draft);
          const radius =
            typeof radiusRaw === "string"
              ? h.parseRadiusString(
                  radiusRaw,
                  typeof el.width === "number" && typeof el.height === "number"
                    ? { width: el.width, height: el.height }
                    : undefined
                )
              : Array.isArray(radiusRaw) || typeof radiusRaw === "number"
                ? radiusRaw
                : undefined;
          if (radius !== undefined) draft.borderRadius = radius;
        }
        const deferPaddingShape =
          h.PADDING_SLOTS[prop] !== undefined &&
          (h.hasBoxSideLonghands(out, "padding") ||
            (isPlainObject(out.padding) && Object.values(out.padding).some((v) => typeof v !== "number")));
        if (!deferPaddingShape) {
          out = h.writeNumberValue(out, prop, value);
        }
        if (prop === "strokeWidth" && !Array.isArray(out.strokes)) {
          out = { ...out, strokeWidth: value };
        }
        for (const own of Object.keys(out)) {
          const target = NUMBER_SLOTS[canonicalKey(own)];
          if (!target || own === target) continue;
          if (target === prop || (h.CORNER_SLOTS[prop] !== undefined && target === "borderRadius")) {
            delete (out as Record<string, unknown>)[own];
          }
        }
      }
    }

    for (const stateKey of ["hover", "pressed"] as const) {
      const rawState = out[stateKey];
      if (!isPlainObject(rawState)) continue;
      const nextState = applyToElement(rawState, mode, `${path}/${stateKey}`, repairs);
      if (nextState !== rawState) edit()[stateKey] = nextState;
    }

    if (Array.isArray(el.children)) {
      let changed = false;
      const children = el.children.map((child, index) => {
        if (!isPlainObject(child)) return child;
        const next = applyToElement(child, mode, `${path}/children/${index}`, repairs);
        if (next !== child) changed = true;
        return next;
      });
      if (changed) edit().children = children;
    }

    return out;
  }

  function applyTokenShorthandsToElement(
    el: Record<string, unknown>,
    tokens: unknown,
    modes: ShorthandModes,
    path: string,
    repairs: NormalizationRepair[],
    vars?: Variables
  ): Record<string, unknown> {
    const table = buildTokenRefTable(tokens);
    if (table.empty) return el;
    const docTheme = themeOf(modes);
    const docNumberMode = numberModeOf(modes);
    return applyToElement(el, { table, theme: docTheme, numberMode: docNumberMode, vars }, path, repairs);
  }

  function applyTokenShorthandsToDocument(
    source: Record<string, unknown>,
    repairs: NormalizationRepair[],
    vars?: Variables
  ): Record<string, unknown> {
    const table = buildTokenRefTable(source.tokens);
    if (table.empty) return source;

    const docTheme = themeOf({ activeTheme: source.activeTheme, modes: source.modes });
    const docNumberMode = numberModeOf({
      activeNumberMode: source.activeNumberMode,
      numberModes: source.numberModes
    });
    const base: TokenSlotContext = { table, theme: docTheme, numberMode: docNumberMode, vars };

    let out = source;
    const edit = () => (out === source ? (out = { ...source }) : out);

    if (isPlainObject(source.canvas)) {
      const nextCanvas = applyToCanvas(source.canvas, base, "/canvas", repairs);
      if (nextCanvas !== source.canvas) edit().canvas = nextCanvas;
    }

    if (Array.isArray(source.styles)) {
      let changed = false;
      const styles = source.styles.map((style, index) => {
        if (!isPlainObject(style)) return style;
        const next = applyToStyleEntry(style, base, `/styles/${index}`, repairs, h.numberTokenPropValue);
        if (next !== style) changed = true;
        return next;
      });
      if (changed) edit().styles = styles;
    }

    if (Array.isArray(source.elements)) {
      let changed = false;
      const elements = source.elements.map((el, index) => {
        if (!isPlainObject(el)) return el;
        const next = applyToElement(el, base, `/elements/${index}`, repairs);
        if (next !== el) changed = true;
        return next;
      });
      if (changed) edit().elements = elements;
    }

    if (Array.isArray(source.pages)) {
      let changed = false;
      const pages = source.pages.map((page, pIndex) => {
        if (!isPlainObject(page)) return page;
        let pageChanged = false;
        let nextPage: Record<string, unknown> = page;
        const editPage = () => {
          if (!pageChanged) {
            nextPage = { ...page };
            pageChanged = true;
          }
          return nextPage;
        };
        for (const key of ["background", "backgroundColor", "presentBackdrop"] as const) {
          if (page[key] === undefined) continue;
          const nextVal = applyToPaint(page[key], base, `/pages/${pIndex}/${key}`, repairs);
          if (nextVal !== page[key]) editPage()[key] = nextVal;
        }
        if (isPlainObject(page.canvas)) {
          const nextCanvas = applyToCanvas(page.canvas, base, `/pages/${pIndex}/canvas`, repairs);
          if (nextCanvas !== page.canvas) editPage().canvas = nextCanvas;
        }
        if (Array.isArray(page.children)) {
          let childrenChanged = false;
          const mapped = page.children.map((el, index) => {
            if (!isPlainObject(el)) return el;
            const next = applyToElement(el, base, `/pages/${pIndex}/children/${index}`, repairs);
            if (next !== el) childrenChanged = true;
            return next;
          });
          if (childrenChanged) editPage().children = mapped;
        }
        if (!pageChanged) return page;
        changed = true;
        return nextPage;
      });
      if (changed) edit().pages = pages;
    }

    return out;
  }

  return { applyTokenShorthandsToElement, applyTokenShorthandsToDocument };
}
