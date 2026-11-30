import { ComponentElement, ComponentSetElement } from "../dsl/types";

export const COMPONENT_SET_PADDING = 24;

export const COMPONENT_VARIANT_GAP = 24;

export function visibleVariants(set: ComponentSetElement): ComponentElement[] {
  const variants = (set.children || []) as ComponentElement[];
  return set.collapsed ? variants.slice(0, 1) : variants;
}

export function nextVariantOrigin(set: ComponentSetElement): { x: number; y: number } {
  const variants = (set.children || []) as ComponentElement[];
  const first = variants[0];
  const last = variants[variants.length - 1];
  if (!first) return { x: COMPONENT_SET_PADDING, y: COMPONENT_SET_PADDING };
  return {
    x: first.x,
    y: last ? last.y + last.height + COMPONENT_VARIANT_GAP : first.y + first.height + COMPONENT_VARIANT_GAP
  };
}

export function fitComponentSet(set: ComponentSetElement): ComponentSetElement {
  const shown = visibleVariants(set);
  const right = shown.reduce((max, c) => Math.max(max, c.x + c.width), 0);
  const bottom = shown.reduce((max, c) => Math.max(max, c.y + c.height), 0);
  const minWidth = shown.length > 0 ? COMPONENT_SET_PADDING + right : 0;
  const minHeight = shown.length > 0 ? COMPONENT_SET_PADDING + bottom : 0;
  const width = Math.max(set.width || 0, minWidth);
  const height = Math.max(set.height || 0, minHeight);
  if (width === set.width && height === set.height) return set;
  return { ...set, width, height };
}