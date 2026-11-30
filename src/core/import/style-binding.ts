import { bindEffectStyle, bindFillStyle } from "../interactions/style-ops";
import { mapElements } from "../geometry/tree-ops";
import type { DesignElement, DesignStyle, EffectStyle, Paint, PaintStyle } from "../dsl/types";

export interface StyleBindings {
  elements: DesignElement[];
  bound: number;
}

const followsToken = (paint: Paint | undefined): boolean => {
  if (!paint) return false;
  if (paint.tokenId) return true;
  const stops = "stops" in paint ? paint.stops : undefined;
  return (stops ?? []).some((stop) => stop.tokenId);
};

export function bindStylesByValue(elements: DesignElement[], styles: readonly DesignStyle[]): StyleBindings {
  const paintStyles = styles.filter((s): s is PaintStyle => s.styleType === "paint" && Array.isArray(s.paints));
  const effectStyles = styles.filter((s): s is EffectStyle => s.styleType === "effect" && Array.isArray(s.effects));
  if (paintStyles.length === 0 && effectStyles.length === 0) return { elements, bound: 0 };

  const fillMatch = indexBy(paintStyles, (s) => key(s.paints));
  const effectMatch = indexBy(effectStyles, (s) => key(s.effects));

  let bound = 0;
  const out = mapElements(elements, (el) => {
    let next = el;

    const fill =
      Array.isArray(next.fills) && next.fills.length > 0 && !next.fillStyleId && !next.fills.some(followsToken)
        ? fillMatch.get(key(next.fills))
        : undefined;
    if (fill && key(bindFillStyle(next, fill).fills) === key(next.fills)) {
      next = bindFillStyle(next, fill);
      bound++;
    }

    const effect =
      Array.isArray(next.effects) &&
      next.effects.length > 0 &&
      !next.effectStyleId &&
      !next.effects.some((row) => (row as { tokenId?: string }).tokenId)
        ? effectMatch.get(key(next.effects))
        : undefined;
    if (effect) {
      const applied = bindEffectStyle(next, effect);
      if (key(applied.effects) === key(next.effects)) {
        next = applied;
        bound++;
      }
    }

    return next;
  });

  return { elements: out, bound };
}

function indexBy<T>(items: T[], key: (item: T) => string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const k = key(item);
    if (!map.has(k)) map.set(k, item);
  }
  return map;
}

function key(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(key).join(",")}]`;
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const name of Object.keys(record).sort()) {
    if (record[name] === undefined) continue;
    parts.push(`${JSON.stringify(name)}:${key(record[name])}`);
  }
  return `{${parts.join(",")}}`;
}
