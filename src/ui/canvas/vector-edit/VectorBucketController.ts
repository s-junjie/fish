import type { PathElement, VectorNetwork, VectorPt } from "../../../core/dsl/types";
import { DEFAULT_ELEMENT_COLOR } from "../../../core/dsl/defaults";
import {
  extractPlanarFaces,
  networkSegmentsToLoopPathData,
  pointInLoops,
  resolveRegionTogglePlan,
  toggleRegionAtPoint,
  type PlanarFace
} from "../../../core/geometry/vector-network";

export interface BucketHoverTarget {
  kind: "existing" | "candidate";
  d: string;
  filled: boolean;
  regionIndex?: number;
}

const faceCache = new WeakMap<VectorNetwork, PlanarFace[]>();

export function getCachedPlanarFaces(net: VectorNetwork): PlanarFace[] {
  let cached = faceCache.get(net);
  if (!cached) {
    cached = extractPlanarFaces(net);
    faceCache.set(net, cached);
  }
  return cached;
}

export function findRegionAtPoint(net: VectorNetwork, local: VectorPt): number | null {
  const existing = net.regions ?? [];
  for (let i = existing.length - 1; i >= 0; i--) {
    const r = existing[i];
    if (pointInLoops(local, r.loops, r.windingRule ?? "nonzero", net)) return i;
  }
  return null;
}

export function resolveBucketHover(net: VectorNetwork, local: VectorPt): BucketHoverTarget | null {
  const plan = resolveRegionTogglePlan(net, local, getCachedPlanarFaces(net));
  if (!plan) return null;
  if (plan.kind === "punch") {
    return plan.face.d ? { kind: "existing", d: plan.face.d, filled: true, regionIndex: plan.regionIndex } : null;
  }
  if (plan.kind === "remove") {
    const d = networkSegmentsToLoopPathData(net, net.regions![plan.regionIndex].loops);
    return d ? { kind: "existing", d, filled: true, regionIndex: plan.regionIndex } : null;
  }
  return plan.face.d ? { kind: "candidate", d: plan.face.d, filled: false } : null;
}

export function applyBucketClick(net: VectorNetwork, local: VectorPt): VectorNetwork {
  return toggleRegionAtPoint(net, local, getCachedPlanarFaces(net));
}

export function applyBucketFillToPath(
  el: PathElement,
  net: VectorNetwork,
  local: VectorPt
): { network: VectorNetwork; patch?: Partial<PathElement> } | null {
  const nextNet = toggleRegionAtPoint(net, local, getCachedPlanarFaces(net));
  if (nextNet === net) return null;

  const addedRegion = (nextNet.regions?.length ?? 0) > (net.regions?.length ?? 0);
  if (!addedRegion) return { network: nextNet };

  const existing = Array.isArray(el.fills) ? el.fills : [];
  const hasEnabledFill = existing.some((f) => f && f.enabled !== false);
  if (el.fillEnabled !== false && hasEnabledFill) return { network: nextNet };

  return {
    network: nextNet,
    patch: {
      fillEnabled: true,
      fills: hasEnabledFill ? existing : [...existing, { type: "solid", color: DEFAULT_ELEMENT_COLOR }]
    }
  };
}
