import type { PathElement, VectorNetwork, VectorPt } from "../../../core/dsl/types";
import { DEFAULT_ELEMENT_COLOR } from "../../../core/dsl/defaults";
import {
  extractPlanarFaces,
  networkSegmentsToLoopPathData,
  pointInLoops,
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
  const cached = faceCache.get(net);
  if (cached) return cached;
  const computed = extractPlanarFaces(net);
  faceCache.set(net, computed);
  return computed;
}

export function findRegionAtPoint(net: VectorNetwork, local: VectorPt): number | null {
  const existing = net.regions ?? [];
  for (let i = existing.length - 1; i >= 0; i--) {
    const r = existing[i];
    if (pointInLoops(local, r.loops, r.windingRule ?? "nonzero", net)) {
      return i;
    }
  }
  return null;
}

const loopKey = (loop: number[]): string => [...loop].sort((a, b) => a - b).join(",");

export function resolveBucketHover(net: VectorNetwork, local: VectorPt): BucketHoverTarget | null {
  const faces = getCachedPlanarFaces(net);
  let smallestFace: PlanarFace | null = null;
  for (const f of faces) {
    if (pointInLoops(local, f.loops, f.windingRule, net)) {
      if (!smallestFace || f.area < smallestFace.area) smallestFace = f;
    }
  }

  const existingIdx = findRegionAtPoint(net, local);
  if (existingIdx !== null) {
    const r = net.regions![existingIdx];
    if (smallestFace && smallestFace.d) {
      const faceKey = loopKey(smallestFace.loop);
      const alreadyInRegion = r.loops.some((lp) => loopKey(lp) === faceKey);
      const sharesWithRegion = r.loops.some((lp) =>
        smallestFace!.loop.some((s) => lp.includes(s))
      );
      if (!alreadyInRegion && !sharesWithRegion) {
        return { kind: "existing", d: smallestFace.d, filled: true, regionIndex: existingIdx };
      }
    }
    const d = networkSegmentsToLoopPathData(net, r.loops);
    if (!d) return null;
    return { kind: "existing", d, filled: true, regionIndex: existingIdx };
  }

  if (!smallestFace || !smallestFace.d) return null;
  return { kind: "candidate", d: smallestFace.d, filled: false };
}

export function applyBucketClick(net: VectorNetwork, local: VectorPt): VectorNetwork {
  return toggleRegionAtPoint(net, local);
}

export function applyBucketFillToPath(
  el: PathElement,
  net: VectorNetwork,
  local: VectorPt
): { network: VectorNetwork; patch?: Partial<PathElement> } | null {
  const nextNet = toggleRegionAtPoint(net, local);
  if (nextNet === net) return null;

  const addedRegion = (nextNet.regions?.length ?? 0) > (net.regions?.length ?? 0);
  if (!addedRegion) return { network: nextNet };

  const existing = Array.isArray(el.fills) ? el.fills : [];
  const hasEnabledFill = existing.some((f) => f && f.enabled !== false);
  const fillVisible = el.fillEnabled !== false && hasEnabledFill;
  if (fillVisible) return { network: nextNet };

  return {
    network: nextNet,
    patch: {
      fillEnabled: true,
      fills: hasEnabledFill ? existing : [...existing, { type: "solid", color: DEFAULT_ELEMENT_COLOR }]
    }
  };
}
