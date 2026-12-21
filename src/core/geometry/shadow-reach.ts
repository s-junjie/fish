export interface ReachlessShadow {
  type: string;
  blur?: number;
  spread?: number;
  offset?: { x?: number; y?: number };
}

export function dropShadowReach(ef: ReachlessShadow): number {
  const blur = Math.max(0, ef.blur ?? 0);
  const spread = ef.spread ?? 0;
  const dx = Math.abs(ef.offset?.x ?? 0);
  const dy = Math.abs(ef.offset?.y ?? 0);
  return Math.max(0, spread + blur * 3 + Math.max(dx, dy));
}
