import type { TearEffect } from "../dsl/types";
import type { MaskBinding, RenderNode, RenderScene } from "./scene-graph";

export const LOW_LOD_EFFECT_SCALE = 0.35;
export const SUBPIXEL_CULL_PX = 0.75;

export type DisplayOp =
  | { kind: "node"; nodeIndex: number }
  | { kind: "group"; nodeIndex: number; childIndices: number[] }
  | { kind: "masked"; nodeIndex: number }
  | { kind: "tear"; nodeIndex: number; tears: TearEffect[] };

export interface DisplayListOptions {
  worldScale: number;
  excludeIds?: ReadonlySet<string>;
  skipSubpixelCull?: boolean;
  disableLowLodDegrade?: boolean;
  skipOuterMaskCount?: number;
}

export interface DisplayListVisitor {
  onNode(nodeIndex: number): void;
  onGroup(nodeIndex: number, childStart: number, childEnd: number): void;
  onMasked(nodeIndex: number): void;
  onTear(nodeIndex: number, tears: readonly TearEffect[]): void;
}

export function hasZeroAlphaMask(masks: readonly MaskBinding[]): boolean {
  for (let i = 0; i < masks.length; i++) {
    if (masks[i].isZeroAlpha && !masks[i].invert) return true;
  }
  return false;
}

export function hasNonClipMask(masks: readonly MaskBinding[], startIndex = 0): boolean {
  for (let i = startIndex; i < masks.length; i++) {
    if (!masks[i].isSimpleClip && !masks[i].isZeroAlpha) return true;
  }
  return false;
}

export function isSubpixelCulled(node: RenderNode, worldScale: number): boolean {
  const sw = (node.paintMaxX - node.paintMinX) * worldScale;
  const sh = (node.paintMaxY - node.paintMinY) * worldScale;
  return sw < SUBPIXEL_CULL_PX && sh < SUBPIXEL_CULL_PX;
}

export function walkDisplayList(
  scene: RenderScene,
  indices: readonly number[],
  start: number,
  end: number,
  opts: DisplayListOptions,
  visitor: DisplayListVisitor
): void {
  const { worldScale, excludeIds, skipSubpixelCull, disableLowLodDegrade, skipOuterMaskCount = 0 } = opts;
  const cullSubpixel = !skipSubpixelCull && worldScale < 1;
  const allowTears = Boolean(disableLowLodDegrade) || worldScale >= LOW_LOD_EFFECT_SCALE;
  let i = start;

  while (i < end) {
    const nodeIdx = indices[i];
    const node = scene.nodes[nodeIdx];
    if (!node || node.isMask) {
      i += 1;
      continue;
    }
    if (excludeIds && excludeIds.has(node.id)) {
      i += 1;
      continue;
    }
    if (hasZeroAlphaMask(node.masks)) {
      i += 1;
      continue;
    }

    if (node.needsGroupLayer) {
      let j = i + 1;
      while (j < end && indices[j] <= node.subtreeEndIndex) j += 1;
      if (cullSubpixel && isSubpixelCulled(node, worldScale)) {
        i = j;
        continue;
      }
      visitor.onGroup(nodeIdx, i + 1, j);
      i = j;
      continue;
    }

    if (cullSubpixel && isSubpixelCulled(node, worldScale)) {
      i += 1;
      continue;
    }

    if (hasNonClipMask(node.masks, skipOuterMaskCount)) {
      visitor.onMasked(nodeIdx);
      i += 1;
      continue;
    }

    if (node.effects.length > 0 && allowTears) {
      let leafTears: TearEffect[] | null = null;
      for (let e = 0; e < node.effects.length; e++) {
        const ef = node.effects[e];
        if (ef && ef.type === "tear" && ef.enabled !== false) {
          if (!leafTears) leafTears = [];
          leafTears.push(ef as TearEffect);
        }
      }
      if (leafTears && leafTears.length > 0) {
        visitor.onTear(nodeIdx, leafTears);
        i += 1;
        continue;
      }
    }

    visitor.onNode(nodeIdx);
    i += 1;
  }
}

export function buildDisplayList(
  scene: RenderScene,
  indices: readonly number[],
  opts: DisplayListOptions
): DisplayOp[] {
  const ops: DisplayOp[] = [];
  walkDisplayList(scene, indices, 0, indices.length, opts, {
    onNode(nodeIndex) {
      ops.push({ kind: "node", nodeIndex });
    },
    onGroup(nodeIndex, childStart, childEnd) {
      const childIndices: number[] = [];
      for (let k = childStart; k < childEnd; k++) childIndices.push(indices[k]);
      ops.push({ kind: "group", nodeIndex, childIndices });
    },
    onMasked(nodeIndex) {
      ops.push({ kind: "masked", nodeIndex });
    },
    onTear(nodeIndex, tears) {
      ops.push({ kind: "tear", nodeIndex, tears: tears as TearEffect[] });
    }
  });
  return ops;
}
