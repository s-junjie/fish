import { DesignElement, Effect } from "../dsl/types";

export interface ScaledProperties {
  text?: boolean;
  stroke?: boolean;
  effect?: boolean;
  radius?: boolean;
  spacing?: boolean;
}

const TEXT_BINDINGS = ["fontSize", "lineHeight", "letterSpacing"] as const;
const STROKE_BINDINGS = ["strokeWidth"] as const;
const RADIUS_BINDINGS = [
  "borderRadius",
  "topLeftRadius",
  "borderTopLeftRadius",
  "topRightRadius",
  "borderTopRightRadius",
  "bottomRightRadius",
  "borderBottomRightRadius",
  "bottomLeftRadius",
  "borderBottomLeftRadius"
] as const;
const SPACING_BINDINGS = [
  "padding",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "gap",
  "columnGap",
  "rowGap"
] as const;
const EFFECT_BINDINGS = ["blur", "spread", "offsetX", "offsetY", "offset.x", "offset.y"] as const;

function unset<T extends object>(el: T, key: string): T {
  const out = { ...el } as Record<string, unknown>;
  delete out[key];
  return out as T;
}

function withoutKeys(
  bindings: Record<string, string> | undefined,
  drop: readonly string[]
): Record<string, string> | undefined {
  if (!bindings) return bindings;
  const out = { ...bindings };
  let changed = false;
  for (const key of drop) {
    if (key in out) {
      delete out[key];
      changed = true;
    }
  }
  if (!changed) return bindings;
  return Object.keys(out).length > 0 ? out : undefined;
}

function releaseEffects(effects: Effect[]): Effect[] {
  let changed = false;
  const next = effects.map((ef) => {
    const bindings = withoutKeys(ef.tokenBindings, EFFECT_BINDINGS);
    if (bindings === ef.tokenBindings) return ef;
    changed = true;
    return bindings === undefined
      ? unset({ ...ef }, "tokenBindings")
      : ({ ...ef, tokenBindings: bindings } as Effect);
  });
  return changed ? next : effects;
}

export function releaseScaledBindings<T extends DesignElement>(el: T, scaled: ScaledProperties): T {
  let next = el as DesignElement;

  const drop: string[] = [];
  if (scaled.text) {
    drop.push(...TEXT_BINDINGS);
    if ((next as { textStyleId?: string | null }).textStyleId) next = unset(next, "textStyleId");
  }
  if (scaled.stroke) {
    drop.push(...STROKE_BINDINGS);
    if (next.strokeStyleId) next = unset(next, "strokeStyleId");
  }
  if (scaled.radius) drop.push(...RADIUS_BINDINGS);
  if (scaled.spacing) drop.push(...SPACING_BINDINGS);

  if (drop.length > 0) {
    const bindings = withoutKeys(next.tokenBindings, drop);
    if (bindings !== next.tokenBindings) {
      next = bindings === undefined ? unset(next, "tokenBindings") : { ...next, tokenBindings: bindings };
    }
  }

  if (scaled.effect && next.effects && next.effects.length > 0) {
    const effects = releaseEffects(next.effects);
    if (effects !== next.effects) next = { ...next, effects };
    if (next.effectStyleId) next = unset(next, "effectStyleId");
  }

  return next as T;
}
