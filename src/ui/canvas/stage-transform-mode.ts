import { DesignElement } from "../../core/dsl/types";
import { isContainer } from "../../core/geometry/tree-ops";


function isBackdropEffect(type: string): boolean {
  return type === "backdrop-blur" || type === "liquid-glass";
}

function hasBlend(paints: unknown): boolean {
  if (!Array.isArray(paints)) return false;
  for (const paint of paints) {
    const mode = (paint as { blendMode?: string } | null)?.blendMode;
    if (mode && mode !== "normal") return true;
  }
  return false;
}

export function pageNeedsBackdropSafeStage(elements: readonly DesignElement[]): boolean {
  const stack: DesignElement[] = [...elements];
  let backdrop = false;
  let blend = false;
  while (stack.length > 0) {
    const el = stack.pop()!;
    if (el.blendMode && el.blendMode !== "normal") blend = true;
    if (hasBlend(el.fills) || hasBlend(el.strokes)) blend = true;
    for (const effect of el.effects ?? []) {
      if (effect.enabled === false) continue;
      if (isBackdropEffect(effect.type)) backdrop = true;
    }
    if (backdrop && blend) return true;
    if (isContainer(el) && el.children) for (const child of el.children) stack.push(child);
  }
  return false;
}
