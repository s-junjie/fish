
import { dropShadowReach, type ReachlessShadow } from "../../core/geometry/shadow-reach";

export { dropShadowReach, type ReachlessShadow };

export const MIN_SHADOW_REACH_PX = 2;

export const SHADOW_CHAIN_ATTR = "data-shadow-chain";

export const SHADOW_REACH_ATTR = "data-shadow-reach";

export function shadowLodMarks(
  filterAttr: string | undefined,
  svgFilterEffects: readonly ReachlessShadow[],
  colorFilter: unknown
): Record<string, string> {
  if (!filterAttr || colorFilter || svgFilterEffects.length === 0) return {};
  let reach = 0;
  for (const ef of svgFilterEffects) {
    if (ef.type !== "drop-shadow") return {};
    reach = Math.max(reach, dropShadowReach(ef));
  }
  if (reach <= 0) return {};
  return { [SHADOW_CHAIN_ATTR]: filterAttr, [SHADOW_REACH_ATTR]: String(reach) };
}

export function paintsShadow(reachDocumentUnits: number, zoom: number): boolean {
  return reachDocumentUnits * zoom >= MIN_SHADOW_REACH_PX;
}

export function applyShadowLod(root: ParentNode, zoom: number): void {
  for (const el of root.querySelectorAll<SVGElement>(`[${SHADOW_CHAIN_ATTR}]`)) {
    const chain = el.getAttribute(SHADOW_CHAIN_ATTR);
    const reachAttr = el.getAttribute(SHADOW_REACH_ATTR);
    const reach = Number(reachAttr);
    if (!chain || reachAttr === null || !Number.isFinite(reach)) continue;
    const paint = paintsShadow(reach, zoom);
    const painted = el.getAttribute("filter") !== "none";
    if (paint === painted) continue;
    el.setAttribute("filter", paint ? chain : "none");
  }
}
