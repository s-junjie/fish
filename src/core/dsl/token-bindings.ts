
import { parseCornerRadii } from "../geometry/rounded-box";
import { normalizePaddingShape } from "./normalize/auto-layout";

export const CORNER_SLOTS: Record<string, number> = {
  topLeftRadius: 0,
  borderTopLeftRadius: 0,
  topRightRadius: 1,
  borderTopRightRadius: 1,
  bottomRightRadius: 2,
  borderBottomRightRadius: 2,
  bottomLeftRadius: 3,
  borderBottomLeftRadius: 3
};

export const PADDING_SLOTS: Record<string, number> = {
  paddingTop: 0,
  paddingRight: 1,
  paddingBottom: 2,
  paddingLeft: 3
};

export function parsePaddingTuple(raw: unknown): [number, number, number, number] {
  if (typeof raw === "number" && Number.isFinite(raw)) return [raw, raw, raw, raw];
  const parsed = normalizePaddingShape(raw);
  if (typeof parsed === "number") return [parsed, parsed, parsed, parsed];
  if (Array.isArray(parsed)) return [parsed[0], parsed[1], parsed[2], parsed[3]];
  return [0, 0, 0, 0];
}

export function numberTokenPropValue(prop: string, value: number): number | `${number}px` {
  return prop === "lineHeight" ? (`${value}px` as const) : value;
}

export function writeNumberValue(
  el: Record<string, unknown>,
  property: string,
  value: number
): Record<string, unknown> {
  const next: Record<string, any> = { ...el };

  const cornerSlot = CORNER_SLOTS[property];
  const paddingSlot = PADDING_SLOTS[property];
  if (cornerSlot !== undefined) {
    const currentRadii = parseCornerRadii(el.borderRadius as never);
    const nextRadii = [...currentRadii] as [number, number, number, number];
    nextRadii[cornerSlot] = value;
    next.borderRadius = nextRadii;
  } else if (paddingSlot !== undefined) {
    if (Array.isArray(el.padding) && el.padding.length === 4 && el.padding.some((item) => typeof item !== "number")) {
      const nextPad = [...el.padding];
      nextPad[paddingSlot] = value;
      next.padding = nextPad;
    } else {
      const nextPad = parsePaddingTuple(el.padding);
      nextPad[paddingSlot] = value;
      next.padding = nextPad;
    }
  } else if (property === "borderRadius") {
    if ("borderRadius" in el && Array.isArray(el.borderRadius)) {
      next.borderRadius = [value, value, value, value];
    } else {
      next.borderRadius = value;
    }
  } else if (property === "strokeWidth") {
    if (Array.isArray(next.strokes)) {
      next.strokes = next.strokes.map((s: any) => ({ ...s, width: value }));
    }
  } else if (property === "padding") {
    if (Array.isArray(next.padding)) {
      next.padding = [value, value, value, value];
    } else {
      next.padding = value;
    }
  } else if (property === "fontSize" || property === "lineHeight" || property === "letterSpacing") {
    next.style = { ...(next.style || {}), [property]: numberTokenPropValue(property, value) };
  } else {
    next[property] = value;
  }

  return next;
}

export function withoutNumberBinding(
  bindings: Record<string, string> | undefined,
  property: string
): Record<string, string> | undefined {
  if (!bindings) return undefined;
  const next: Record<string, string> = { ...bindings };
  delete next[property];

  const cornerSlot = CORNER_SLOTS[property];
  if (cornerSlot !== undefined) {
    delete next.borderRadius;
    for (const [alias, slot] of Object.entries(CORNER_SLOTS)) {
      if (slot === cornerSlot) delete next[alias];
    }
  } else if (property === "borderRadius") {
    for (const cornerProp of Object.keys(CORNER_SLOTS)) delete next[cornerProp];
  } else if (PADDING_SLOTS[property] !== undefined) {
    delete next.padding;
  } else if (property === "padding") {
    for (const padProp of Object.keys(PADDING_SLOTS)) delete next[padProp];
  }

  return Object.keys(next).length > 0 ? next : undefined;
}

export function bindNumberToken(
  el: Record<string, unknown>,
  property: string,
  tokenId: string,
  value: number
): Record<string, unknown> {
  const cleared = withoutNumberBinding(el.tokenBindings as Record<string, string> | undefined, property) ?? {};
  const nextBindings = { ...cleared, [property]: tokenId };

  return writeNumberValue({ ...el, tokenBindings: nextBindings }, property, value);
}
