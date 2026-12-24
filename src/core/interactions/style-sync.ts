import {
  BaseElement,
  CanvasSpec,
  ColorToken,
  ComponentOverride,
  CornerRadius,
  DesignElement,
  DesignStyle,
  DesignToken,
  Effect,
  ElementStateStyle,
  InstanceElement,
  NumberToken,
  OverridableProperty,
  Paint,
  PaintStack,
  PaintStyle,
  Stroke,
  TextElement,
  TextStyle,
  TextStyleDefinition
} from "../dsl/types";
import { colorTokenValue, numberTokenValue, StyleTables, styleMap, tokenMap } from "./style-tables";
import {
  collectDependentTokenIds,
  toTokenMap,
  TokenLookup,
  tryColorTokenValue,
  tryNumberTokenValue
} from "../dsl/token-value";
import { CORNER_SLOTS, PADDING_SLOTS, numberTokenPropValue, parsePaddingTuple } from "./number-token-ops";
import { topPaint } from "../dsl/paint-stack";
import { materializeStopTokens, withGradientEndpoints } from "../dsl/gradient-stops";
import { composeColorAlpha, parseColorAlpha } from "../geometry/color-utils";
import { parseCornerRadii } from "../geometry/rounded-box";
import { isContainer } from "../geometry/tree-ops";
import { withTextStyleDeclaration } from "../dsl/text-style-declarations";
import { deepEqual } from "../deep-equal";

function materializePaintTokens(
  paint: Paint,
  resolve: (tokenId: string) => string | undefined
): Paint {
  if (!paint || typeof paint !== "object") return paint;
  if (paint.type === "solid") {
    if (!paint.tokenId) return paint;
    const color = resolve(paint.tokenId);
    return color && color !== paint.color ? { ...paint, color } : paint;
  }
  const stops = "stops" in paint ? paint.stops : undefined;
  if (!stops?.some((stop) => stop.tokenId)) return paint;
  const materialized = materializeStopTokens(stops, resolve);
  if (!materialized) return paint;
  const ramp = paint as Paint & { from?: string; to?: string };
  return { ...withGradientEndpoints(ramp, materialized), stops: materialized } as Paint;
}

export function resolvePaintStylePaints(style: PaintStyle): PaintStack {
  return style.paints;
}

export function resolveColorTokenHex(
  token: ColorToken,
  activeTheme?: string,
  tokens?: TokenLookup
): string {
  return colorTokenValue(token, activeTheme, tokens);
}

export function resolveNumberTokenVal(
  token: NumberToken,
  activeNumberMode?: string,
  tokens?: TokenLookup
): number {
  return numberTokenValue(token, activeNumberMode, tokens);
}

function syncStrokeTokens(
  strokes: readonly Stroke[],
  resolveColorToken: (tokenId: string) => string | undefined
): { strokes: Stroke[]; changed: boolean } {
  let changed = false;
  const next = strokes.map((s) => {
    const tokenId = s.tokenId ?? (s.paint?.type === "solid" ? s.paint.tokenId : undefined);
    if (tokenId) {
      const color = resolveColorToken(tokenId);
      if (color === undefined) return s;
      const paintStale = s.paint?.type === "solid" && s.paint.color !== color;
      if (s.color === color && !paintStale) return s;
      changed = true;
      return {
        ...s,
        color,
        ...(s.paint?.type === "solid" ? { paint: { ...s.paint, color } } : {})
      };
    }
    if (s.paint) {
      const materialized = materializePaintTokens(s.paint, resolveColorToken);
      if (materialized === s.paint) return s;
      changed = true;
      return { ...s, paint: materialized };
    }
    return s;
  });
  return { strokes: next, changed };
}

function syncEffectTokens(
  effects: readonly Effect[],
  resolveColorToken: (tokenId: string) => string | undefined,
  resolveNumberToken: (tokenId: string) => number | undefined
): { effects: Effect[]; changed: boolean } {
  let changed = false;
  const nextEffects = effects.map((ef) => {
    let efChanged = false;
    let nextEf: any = ef;
    const tid = (ef as any).tokenId as string | undefined;
    if (tid && "color" in ef) {
      const color = resolveColorToken(tid);
      if (color !== undefined && nextEf.color !== color) {
        nextEf = { ...nextEf, color };
        efChanged = true;
      }
    }
    const b = ef.tokenBindings;
    if (b) {
      for (const [prop, boundId] of Object.entries(b)) {
        const v = resolveNumberToken(boundId);
        if (v === undefined) continue;
        if ((prop === "blur" || prop === "spread") && nextEf[prop] !== v) {
          nextEf = { ...nextEf, [prop]: v };
          efChanged = true;
        } else if (prop === "offsetX" || prop === "offset.x") {
          if (nextEf.offset?.x !== v) {
            nextEf = { ...nextEf, offset: { ...(nextEf.offset || {}), x: v } };
            efChanged = true;
          }
        } else if (prop === "offsetY" || prop === "offset.y") {
          if (nextEf.offset?.y !== v) {
            nextEf = { ...nextEf, offset: { ...(nextEf.offset || {}), y: v } };
            efChanged = true;
          }
        } else if (nextEf[prop] !== v) {
          nextEf = { ...nextEf, [prop]: v };
          efChanged = true;
        }
      }
    }
    if (efChanged) changed = true;
    return efChanged ? (nextEf as Effect) : ef;
  });
  return { effects: nextEffects, changed };
}

export function cascadeTokensIntoStyles(
  styles: readonly DesignStyle[],
  tokens: readonly DesignToken[],
  activeTheme?: string,
  filterTokenId?: string,
  activeNumberMode?: string
): DesignStyle[] {
  const colorMap = new Map<string, string>();
  const numberMap = new Map<string, number>();
  const numberMode = activeNumberMode ?? activeTheme;

  const affected = filterTokenId ? collectDependentTokenIds(tokens, filterTokenId) : null;
  const byId = tokenMap(tokens);

  for (const token of tokens) {
    if (affected && !affected.has(token.id)) continue;
    if (token.type === "color") {
      const hex = tryColorTokenValue(token, activeTheme, byId);
      if (hex !== undefined) colorMap.set(token.id, hex);
    } else {
      const num = tryNumberTokenValue(token, numberMode, byId);
      if (num !== undefined) numberMap.set(token.id, num);
    }
  }

  if (colorMap.size === 0 && numberMap.size === 0) return styles.slice();

  return styles.map((s): DesignStyle => {
    if (s.styleType === "paint") {
      const paints = s.paints ?? [];
      const next = paints.map((p) => materializePaintTokens(p, (id) => colorMap.get(id)));
      if (next.some((p, i) => p !== paints[i])) return { ...s, paints: next };
    } else if (s.styleType === "stroke" && s.strokes?.length) {
      const synced = syncStrokeTokens(s.strokes, (id) => colorMap.get(id));
      if (synced.changed) return { ...s, strokes: synced.strokes };
    } else if (s.styleType === "text") {
      let next: TextStyleDefinition = s;
      let textChanged = false;
      if (s.style?.tokenBindings) {
        const nextStyle: any = { ...s.style };
        for (const [prop, boundId] of Object.entries(s.style.tokenBindings)) {
          const v = numberMap.get(boundId);
          if (v !== undefined && nextStyle[prop] !== numberTokenPropValue(prop, v)) {
            nextStyle[prop] = numberTokenPropValue(prop, v);
            textChanged = true;
          }
        }
        if (textChanged) next = { ...next, style: nextStyle };
      }
      return next;
    } else if (s.styleType === "effect" && s.effects?.length) {
      const cascaded = syncEffectTokens(s.effects, (id) => colorMap.get(id), (id) => numberMap.get(id));
      if (cascaded.changed) return { ...s, effects: cascaded.effects };
    }
    return s;
  });
}

function syncBindingValues(
  overrides: ComponentOverride[],
  slotIndex: Map<string, number>,
  targetId: string,
  bindings: Record<string, string>,
  numberValue: (tokenId: string) => number | undefined
): boolean {
  const slotOf = (property: ComponentOverride["property"]): number =>
    slotIndex.get(`${targetId}\0${property}`) ?? -1;
  let changed = false;

  const write = (idx: number, value: unknown) => {
    overrides[idx] = { ...overrides[idx], value };
    changed = true;
  };

  for (const [prop, tokenId] of Object.entries(bindings)) {
    const v = numberValue(tokenId);
    if (v === undefined) continue;

    const corner = CORNER_SLOTS[prop];
    if (corner !== undefined || prop === "borderRadius") {
      const idx = slotOf("borderRadius");
      if (idx < 0) continue;
      const stored = overrides[idx].value;
      if (corner === undefined) {
        const next = Array.isArray(stored) ? [v, v, v, v] : v;
        if (!deepEqual(next, stored)) write(idx, next);
        continue;
      }
      const radii = [...parseCornerRadii(stored as CornerRadius | undefined)] as [number, number, number, number];
      if (radii[corner] === v) continue;
      radii[corner] = v;
      write(idx, radii);
      continue;
    }

    const strokesIdx = prop === "strokeWidth" ? slotOf("strokes") : -1;
    if (strokesIdx >= 0 && Array.isArray(overrides[strokesIdx].value)) {
      const rows = overrides[strokesIdx].value as Stroke[];
      if (rows.some((row) => row.width !== v)) {
        write(strokesIdx, rows.map((row) => ({ ...row, width: v })));
      }
      continue;
    }

    if (prop === "fontSize" || prop === "lineHeight" || prop === "letterSpacing") {
      const idx = slotOf("style");
      if (idx < 0) continue;
      const bag = overrides[idx].value;
      if (typeof bag !== "object" || bag === null || !(prop in (bag as object))) continue;
      const value = numberTokenPropValue(prop, v);
      if ((bag as Record<string, unknown>)[prop] === value) continue;
      write(idx, { ...(bag as object), [prop]: value });
    }
  }
  return changed;
}

function cloneDeclarations<T>(value: T): T {
  if (Array.isArray(value)) return value.map(cloneDeclarations) as unknown as T;
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) out[key] = cloneDeclarations(source[key]);
    return out as T;
  }
  return value;
}

const STYLE_PROP_MAP: Record<string, { prop: OverridableProperty; read: (s: any, theme?: string) => any }> = {
  fillStyleId: { prop: "fills", read: (s) => s.styleType === "paint" && resolvePaintStylePaints(s) },
  strokeStyleId: { prop: "strokes", read: (s) => s.styleType === "stroke" && s.strokes },
  effectStyleId: { prop: "effects", read: (s) => s.styleType === "effect" && s.effects }
};

function materializeFillsList(
  fills: readonly Paint[],
  resolveColorToken: (id: string) => string | undefined
): { fills: Paint[]; changed: boolean } {
  let changed = false;
  const next = fills.map((paint) => {
    const m = materializePaintTokens(paint, resolveColorToken);
    if (m !== paint) changed = true;
    return m;
  });
  return { fills: next, changed };
}

function syncStyleAndTokenSlots<T extends ElementStateStyle>(
  target: T,
  stylesById: Map<string, DesignStyle>,
  resolveColorToken: (id: string) => string | undefined,
  resolveNumberToken: (id: string) => number | undefined,
  syncText: boolean
): T {
  let next = target;
  let changed = false;

  const fillStyle = next.fillStyleId ? stylesById.get(next.fillStyleId) : undefined;
  if (fillStyle?.styleType === "paint") {
    const resolved = materializeFillsList(resolvePaintStylePaints(fillStyle), resolveColorToken).fills;
    if (!deepEqual(next.fills, resolved)) {
      next = { ...next, fills: cloneDeclarations(resolved) };
      changed = true;
    }
  } else if (next.fills?.length) {
    const synced = materializeFillsList(next.fills, resolveColorToken);
    if (synced.changed) {
      next = { ...next, fills: synced.fills };
      changed = true;
    }
  }

  const strokeStyle = next.strokeStyleId ? stylesById.get(next.strokeStyleId) : undefined;
  if (strokeStyle?.styleType === "stroke") {
    const resolved = syncStrokeTokens(strokeStyle.strokes ?? [], resolveColorToken).strokes;
    if (!deepEqual(next.strokes, resolved)) {
      next = { ...next, strokes: cloneDeclarations(resolved) };
      changed = true;
    }
  } else if (next.strokes?.length) {
    const synced = syncStrokeTokens(next.strokes, resolveColorToken);
    if (synced.changed) {
      next = { ...next, strokes: synced.strokes };
      changed = true;
    }
  }

  const effectStyle = next.effectStyleId ? stylesById.get(next.effectStyleId) : undefined;
  if (effectStyle?.styleType === "effect") {
    const resolved = syncEffectTokens(effectStyle.effects ?? [], resolveColorToken, resolveNumberToken).effects;
    if (!deepEqual(next.effects, resolved)) {
      next = { ...next, effects: cloneDeclarations(resolved) };
      changed = true;
    }
  } else if (next.effects?.length) {
    const synced = syncEffectTokens(next.effects, resolveColorToken, resolveNumberToken);
    if (synced.changed) {
      next = { ...next, effects: synced.effects };
      changed = true;
    }
  }

  if (syncText && next.textStyleId) {
    const textStyle = stylesById.get(next.textStyleId);
    if (textStyle?.styleType === "text") {
      const nextStyle = withTextStyleDeclaration(next.style as TextStyle | undefined, textStyle.style);
      if (!deepEqual(next.style, nextStyle)) {
        next = { ...next, style: nextStyle };
        changed = true;
      }
    }
  }

  return changed ? next : target;
}

type ModeTokenCache = Map<string, { colors?: Map<string, string>; numbers?: Map<string, number> }>;

export function syncDualStorage(
  element: DesignElement,
  tables: StyleTables,
  activeTheme?: string,
  activeNumberMode?: string
): DesignElement {
  return syncDualStorageWalk(element, tables, activeTheme, activeNumberMode, new Map());
}

function syncDualStorageWalk(
  element: DesignElement,
  tables: StyleTables,
  activeTheme: string | undefined,
  activeNumberMode: string | undefined,
  modeCache: ModeTokenCache
): DesignElement {
  const stylesById = styleMap(tables.styles);
  const tokensById = tokenMap(tables.tokens);
  const effectiveTheme = (element as any).themeMode || activeTheme;
  const effectiveNumberMode = (element as any).numberMode || activeNumberMode || effectiveTheme;

  const resolveColorToken = (tokenId: string): string | undefined => {
    const token = tokensById.get(tokenId);
    return token?.type === "color" ? tryColorTokenValue(token, effectiveTheme, tokensById) : undefined;
  };
  const resolveNumberToken = (tokenId: string): number | undefined => {
    const token = tokensById.get(tokenId);
    return token?.type === "number" ? tryNumberTokenValue(token, effectiveNumberMode, tokensById) : undefined;
  };

  let next = syncStyleAndTokenSlots(
    element as unknown as ElementStateStyle,
    stylesById,
    resolveColorToken,
    resolveNumberToken,
    element.type === "text"
  ) as unknown as DesignElement;
  let changed = next !== (element as unknown);

  const guideStyleId = (next as { layoutGuideStyleId?: string }).layoutGuideStyleId;
  if (guideStyleId && stylesById.has(guideStyleId)) {
    const style = stylesById.get(guideStyleId)!;
    if (style.styleType === "layoutGuide") {
      const wanted = style.guides ?? [];
      const current = (next as { layoutGuides?: unknown[] }).layoutGuides ?? [];
      if (!deepEqual(wanted, current)) {
        next = { ...next, layoutGuides: cloneDeclarations(wanted) } as DesignElement;
        changed = true;
      }
    }
  }

  if (next.tokenBindings) {
    let numBindingsChanged = false;
    let updatedEl: any = next;
    const mutateEl = () => {
      if (!numBindingsChanged) {
        updatedEl = { ...next };
        numBindingsChanged = true;
      }
      return updatedEl;
    };
    for (const [prop, boundId] of Object.entries(next.tokenBindings)) {
      const tok = tokensById.get(boundId);
      if (tok && tok.type === "number") {
        const v = tryNumberTokenValue(tok, effectiveNumberMode, tokensById);
        if (v === undefined) continue;
        const cornerSlot = CORNER_SLOTS[prop];
        const padSlot = PADDING_SLOTS[prop];
        if (cornerSlot !== undefined) {
          const currentRadii = parseCornerRadii(updatedEl.borderRadius);
          if (currentRadii[cornerSlot] !== v) {
            const nextRadii = [...currentRadii] as [number, number, number, number];
            nextRadii[cornerSlot] = v;
            mutateEl().borderRadius = nextRadii;
          }
        } else if (padSlot !== undefined) {
          const nextPad = parsePaddingTuple(updatedEl.padding);
          if (nextPad[padSlot] !== v) {
            nextPad[padSlot] = v;
            mutateEl().padding = nextPad;
          }
        } else if (prop === "borderRadius" || prop === "padding") {
          const val = Array.isArray(updatedEl[prop]) ? [v, v, v, v] : v;
          if (!deepEqual(updatedEl[prop], val)) mutateEl()[prop] = val;
        } else if (prop === "strokeWidth") {
          if (Array.isArray(updatedEl.strokes) && updatedEl.strokes.some((s: any) => s.width !== v)) {
            mutateEl().strokes = updatedEl.strokes.map((s: any) => ({ ...s, width: v }));
          }
        } else if (prop === "fontSize" || prop === "lineHeight" || prop === "letterSpacing") {
          const val = numberTokenPropValue(prop, v);
          if (updatedEl.style?.[prop] !== val) {
            mutateEl().style = { ...(updatedEl.style || {}), [prop]: val };
          }
        } else if (updatedEl[prop] !== v) {
          mutateEl()[prop] = v;
        }
      }
    }
    if (numBindingsChanged) {
      next = updatedEl as DesignElement;
      changed = true;
    }
  }

  if (next.type === "instance") {
    const inst = next as InstanceElement;
    if (Array.isArray(inst.overrides) && inst.overrides.length > 0) {
      let ovChanged = false;
      let nextOverrides: ComponentOverride[] | null = null;
      const mutableOverrides = () => {
        if (!nextOverrides) nextOverrides = [...inst.overrides!];
        return nextOverrides;
      };
      const slotIndex = new Map<string, number>();
      for (let i = 0; i < inst.overrides.length; i++) {
        const o = inst.overrides[i];
        slotIndex.set(`${o.targetId}\0${o.property}`, i);
      }
      const modeKey = `${effectiveTheme ?? ""}\0${effectiveNumberMode ?? ""}`;
      let entry = modeCache.get(modeKey);
      if (!entry) {
        entry = {};
        modeCache.set(modeKey, entry);
      }
      const colors = () => {
        if (!entry!.colors) {
          const map = new Map<string, string>();
          for (const token of tokensById.values()) {
            if (token.type === "color") {
              const hex = tryColorTokenValue(token, effectiveTheme, tokensById);
              if (hex !== undefined) map.set(token.id, hex);
            }
          }
          entry!.colors = map;
        }
        return entry!.colors;
      };
      const numbers = () => {
        if (!entry!.numbers) {
          const map = new Map<string, number>();
          for (const token of tokensById.values()) {
            if (token.type === "number") {
              const num = tryNumberTokenValue(token, effectiveNumberMode, tokensById);
              if (num !== undefined) map.set(token.id, num);
            }
          }
          entry!.numbers = map;
        }
        return entry!.numbers;
      };
      for (const ov of inst.overrides) {
        const mapping = typeof ov.value === "string" ? STYLE_PROP_MAP[ov.property] : undefined;
        if (mapping && stylesById.has(ov.value as string)) {
          const val = mapping.read(stylesById.get(ov.value as string), effectiveTheme);
          if (val) {
            const resolved =
              mapping.prop === "fills"
                ? materializeFillsList(val, (id) => colors().get(id)).fills
                : mapping.prop === "strokes"
                  ? syncStrokeTokens(val, (id) => colors().get(id)).strokes
                  : syncEffectTokens(val, (id) => colors().get(id), (id) => numbers().get(id)).effects;
            const key = `${ov.targetId}\0${mapping.prop}`;
            const idx = slotIndex.get(key) ?? -1;
            const currentOv = (nextOverrides ?? inst.overrides)[idx];
            if (idx >= 0 && deepEqual(currentOv.value, resolved)) continue;
            const cloned = cloneDeclarations(resolved);
            const target = mutableOverrides();
            if (idx >= 0) {
              target[idx] = { ...target[idx], value: cloned };
            } else {
              slotIndex.set(key, target.length);
              target.push({ targetId: ov.targetId, property: mapping.prop, value: cloned });
            }
            ovChanged = true;
          }
        }
      }
      const currentLen = (nextOverrides ?? inst.overrides).length;
      for (let i = 0; i < currentLen; i++) {
        const ov = (nextOverrides ?? inst.overrides)[i];
        if (ov.property === "fills" && Array.isArray(ov.value)) {
          const synced = materializeFillsList(ov.value as Paint[], (id) => colors().get(id));
          if (synced.changed) {
            mutableOverrides()[i] = { ...ov, value: synced.fills };
            ovChanged = true;
          }
        } else if (ov.property === "strokes" && Array.isArray(ov.value)) {
          const synced = syncStrokeTokens(ov.value as Stroke[], (id) => colors().get(id));
          if (synced.changed) {
            mutableOverrides()[i] = { ...ov, value: synced.strokes };
            ovChanged = true;
          }
        } else if (ov.property === "effects" && Array.isArray(ov.value)) {
          const cascaded = syncEffectTokens(ov.value as Effect[], (id) => colors().get(id), (id) => numbers().get(id));
          if (cascaded.changed) {
            mutableOverrides()[i] = { ...ov, value: cascaded.effects };
            ovChanged = true;
          }
        } else if (ov.property === "tokenBindings" && ov.value && typeof ov.value === "object") {
          const target = mutableOverrides();
          if (
            syncBindingValues(
              target,
              slotIndex,
              ov.targetId,
              ov.value as Record<string, string>,
              (id) => numbers().get(id)
            )
          ) {
            ovChanged = true;
          }
        }
      }
      if (ovChanged && nextOverrides) {
        next = { ...next, overrides: nextOverrides } as InstanceElement;
        changed = true;
      }
    }
  }

  for (const stateKey of ["hover", "pressed"] as const) {
    const statePatch = (next as BaseElement)[stateKey];
    if (!statePatch) continue;
    const syncedPatch = syncStyleAndTokenSlots(
      statePatch,
      stylesById,
      resolveColorToken,
      resolveNumberToken,
      true
    );
    if (syncedPatch !== statePatch) {
      next = { ...next, [stateKey]: syncedPatch };
      changed = true;
    }
  }

  if (isContainer(next) && next.children) {
    let childChanged = false;
    const updatedChildren = next.children.map((c) => {
      const res = syncDualStorageWalk(c, tables, effectiveTheme, effectiveNumberMode, modeCache);
      if (res !== c) childChanged = true;
      return res;
    });
    if (childChanged) {
      next = { ...next, children: updatedChildren };
      changed = true;
    }
  }

  return changed ? next : element;
}

export function syncPaintTokens(
  paint: Paint | undefined,
  tokens: TokenLookup,
  activeTheme?: string
): Paint | undefined {
  if (!paint) return paint;
  const byId = toTokenMap(tokens);
  return materializePaintTokens(paint, (id) => {
    const tok = byId.get(id);
    return tok?.type === "color" ? tryColorTokenValue(tok, activeTheme, byId) : undefined;
  });
}

export function syncCanvasBackground(
  canvas: CanvasSpec,
  tokens: TokenLookup,
  activeTheme?: string
): CanvasSpec;
export function syncCanvasBackground(
  canvas: CanvasSpec | undefined,
  tokens: TokenLookup,
  activeTheme?: string
): CanvasSpec | undefined;
export function syncCanvasBackground(
  canvas: CanvasSpec | undefined,
  tokens: TokenLookup,
  activeTheme?: string
): CanvasSpec | undefined {
  if (!canvas?.background) return canvas;
  const nextBg = syncPaintTokens(canvas.background, tokens, activeTheme);
  return nextBg !== canvas.background ? { ...canvas, background: nextBg } : canvas;
}
