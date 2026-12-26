import { nodeHasTilt3D } from "./canvas2d-tilt";
import type { RenderNode, RenderScene } from "./scene-graph";
import { tileIntersectsScene, type TileCache } from "./tile-cache";
import { MIN_LOD, TILE_PX, tileKey, tileWorldBounds, tileWorldSize, type TileCoord } from "./tile-key";

export function blitVisibleTiles(
  ctx: CanvasRenderingContext2D,
  tiles: TileCache,
  scene: RenderScene,
  visibleCoords: readonly TileCoord[],
  panX: number,
  panY: number,
  zoom: number,
  dpr: number,
  canvasW: number,
  canvasH: number
): { blitted: number; fallback: number } {
  let blitted = 0;
  let fallback = 0;

  for (let i = 0; i < visibleCoords.length; i++) {
    const coord = visibleCoords[i];
    const wb = tileWorldBounds(coord.lod, coord.tx, coord.ty);
    if (!tileIntersectsScene(scene, wb.x, wb.y, wb.x + wb.size, wb.y + wb.size)) {
      blitted += 1;
      continue;
    }
    const dx = (wb.x * zoom + panX) * dpr;
    const dy = (wb.y * zoom + panY) * dpr;
    const dw = wb.size * zoom * dpr;
    const dh = wb.size * zoom * dpr;
    const x0 = Math.floor(dx);
    const y0 = Math.floor(dy);
    const x1 = Math.ceil(dx + dw);
    const y1 = Math.ceil(dy + dh);
    if (x1 <= 0 || y1 <= 0 || x0 >= canvasW || y0 >= canvasH) continue;
    const exact1to1 = Math.abs(dw - TILE_PX) < 0.01 && Math.abs(dh - TILE_PX) < 0.01;

    const tile = tiles.get(coord.key, scene.revision);
    if (tile) {
      if (!tile.empty && tile.canvas) {
        if (exact1to1) {
          ctx.drawImage(tile.canvas as CanvasImageSource, Math.round(dx), Math.round(dy));
        } else {
          ctx.drawImage(tile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, x0, y0, x1 - x0, y1 - y0);
        }
      }
      blitted += 1;
      continue;
    }

    const freshDesc = tiles.findDescendantFallbacks(coord.lod, coord.tx, coord.ty, scene.revision);
    if (freshDesc.hits.length > 0) {
      if (!freshDesc.complete) {
        const baseFb = tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision, true);
        if (baseFb && baseFb.tile.canvas) {
          ctx.drawImage(
            baseFb.tile.canvas as CanvasImageSource,
            baseFb.slice.sx,
            baseFb.slice.sy,
            baseFb.slice.sw,
            baseFb.slice.sh,
            x0,
            y0,
            x1 - x0,
            y1 - y0
          );
        }
      }
      for (let j = 0; j < freshDesc.hits.length; j++) {
        const d = freshDesc.hits[j];
        if (d.tile.empty || !d.tile.canvas) continue;
        const sx0 = Math.floor(dx + d.nx * dw);
        const sy0 = Math.floor(dy + d.ny * dh);
        const sx1 = Math.ceil(dx + (d.nx + d.nw) * dw);
        const sy1 = Math.ceil(dy + (d.ny + d.nh) * dh);
        ctx.drawImage(d.tile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, sx0, sy0, sx1 - sx0, sy1 - sy0);
      }
      fallback += 1;
      continue;
    }

    const freshAnc = tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision, true);
    if (freshAnc && freshAnc.tile.canvas) {
      ctx.drawImage(
        freshAnc.tile.canvas as CanvasImageSource,
        freshAnc.slice.sx,
        freshAnc.slice.sy,
        freshAnc.slice.sw,
        freshAnc.slice.sh,
        x0,
        y0,
        x1 - x0,
        y1 - y0
      );
      fallback += 1;
      continue;
    }

    const staleTile = tiles.getStale(coord.key);
    if (staleTile) {
      if (!staleTile.empty && staleTile.canvas) {
        if (exact1to1) {
          ctx.drawImage(staleTile.canvas as CanvasImageSource, Math.round(dx), Math.round(dy));
        } else {
          ctx.drawImage(staleTile.canvas as CanvasImageSource, 0, 0, TILE_PX, TILE_PX, x0, y0, x1 - x0, y1 - y0);
        }
      }
      fallback += 1;
      continue;
    }

    const staleAnc = tiles.findFallback(coord.lod, coord.tx, coord.ty, scene.revision, false);
    if (staleAnc && staleAnc.tile.canvas) {
      ctx.drawImage(
        staleAnc.tile.canvas as CanvasImageSource,
        staleAnc.slice.sx,
        staleAnc.slice.sy,
        staleAnc.slice.sw,
        staleAnc.slice.sh,
        x0,
        y0,
        x1 - x0,
        y1 - y0
      );
      fallback += 1;
    }
  }

  return { blitted, fallback };
}

export function computeSceneOverviewLod(scene: RenderScene): number {
  if (scene.nodes.length === 0) return MIN_LOD;
  const span = Math.max(1, scene.totalMaxX - scene.totalMinX, scene.totalMaxY - scene.totalMinY);
  let lod = MIN_LOD;
  for (let cand = 0; cand >= MIN_LOD; cand--) {
    const size = tileWorldSize(cand);
    const cols = Math.floor(scene.totalMaxX / size) - Math.floor(scene.totalMinX / size) + 1;
    const rows = Math.floor(scene.totalMaxY / size) - Math.floor(scene.totalMinY / size) + 1;
    if (cols * rows <= 6 && size >= span * 0.25) {
      lod = cand;
      break;
    }
  }
  return lod;
}

export function computeOverviewTileCoords(scene: RenderScene, overviewLod: number): TileCoord[] {
  if (scene.nodes.length === 0) return [];
  const size = tileWorldSize(overviewLod);
  const minTx = Math.floor(scene.totalMinX / size);
  const maxTx = Math.floor(scene.totalMaxX / size);
  const minTy = Math.floor(scene.totalMinY / size);
  const maxTy = Math.floor(scene.totalMaxY / size);
  if ((maxTx - minTx + 1) * (maxTy - minTy + 1) > 12) return [];
  const out: TileCoord[] = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      out.push({ lod: overviewLod, tx, ty, key: tileKey(overviewLod, tx, ty) });
    }
  }
  return out;
}

export function rootsShareOuterClipAndMask(roots: readonly RenderNode[]): boolean {
  if (roots.length <= 1) return true;
  const first = roots[0];
  for (let i = 1; i < roots.length; i++) {
    const r = roots[i];
    if (r.clips.length !== first.clips.length || r.masks.length !== first.masks.length) return false;
    for (let c = 0; c < first.clips.length; c++) {
      if (r.clips[c].pathD !== first.clips[c].pathD || r.clips[c].worldMatrix !== first.clips[c].worldMatrix) {
        return false;
      }
    }
    for (let m = 0; m < first.masks.length; m++) {
      if (r.masks[m].maskNodeIndex !== first.masks[m].maskNodeIndex) return false;
    }
  }
  return true;
}

export function nodeIntersectsViewport(
  node: RenderNode,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): boolean {
  return (
    node.paintMaxX >= vpMinX &&
    node.paintMinX <= vpMaxX &&
    node.paintMaxY >= vpMinY &&
    node.paintMinY <= vpMaxY
  );
}

export function collectVisibleSubtreeIndices(
  scene: RenderScene,
  startIdx: number,
  endIdx: number,
  allowedIds: ReadonlySet<string>,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): number[] {
  const out: number[] = [];
  let k = startIdx;
  while (k <= endIdx) {
    const node = scene.nodes[k];
    if (!allowedIds.has(node.id)) {
      k += 1;
      continue;
    }
    if (!nodeIntersectsViewport(node, vpMinX, vpMinY, vpMaxX, vpMaxY)) {
      k += 1;
      continue;
    }
    if (nodeHasTilt3D(node) && node.subtreeEndIndex > k) {
      for (let t = k; t <= node.subtreeEndIndex && t <= endIdx; t++) {
        if (allowedIds.has(scene.nodes[t].id)) out.push(t);
      }
      k = node.subtreeEndIndex + 1;
      continue;
    }
    out.push(k);
    k += 1;
  }
  return out;
}

export function collectVisibleExcludedIndices(
  scene: RenderScene,
  excludedIds: ReadonlySet<string>,
  vpMinX: number,
  vpMinY: number,
  vpMaxX: number,
  vpMaxY: number
): number[] {
  const out: number[] = [];
  let forceTiltEnd = -1;
  const raw: number[] = [];
  for (const id of excludedIds) {
    const node = scene.byId.get(id);
    if (node) raw.push(node.index);
  }
  raw.sort((a, b) => a - b);
  for (let i = 0; i < raw.length; i++) {
    const idx = raw[i];
    const node = scene.nodes[idx];
    if (idx <= forceTiltEnd) {
      out.push(idx);
      continue;
    }
    if (!nodeIntersectsViewport(node, vpMinX, vpMinY, vpMaxX, vpMaxY)) continue;
    out.push(idx);
    if (nodeHasTilt3D(node) && node.subtreeEndIndex > forceTiltEnd) {
      forceTiltEnd = node.subtreeEndIndex;
    }
  }
  return out;
}

export function expandSubtreeIds(
  scene: RenderScene,
  rootIds: ReadonlySet<string> | null
): Set<string> | null {
  if (!rootIds || rootIds.size === 0) return null;
  const expanded = new Set<string>();
  for (const id of rootIds) {
    const node = scene.byId.get(id);
    if (!node) continue;
    for (let k = node.index; k <= node.subtreeEndIndex; k++) {
      expanded.add(scene.nodes[k].id);
    }
  }
  return expanded.size > 0 ? expanded : null;
}

export function mergeIdSets(
  a: ReadonlySet<string> | null,
  b: ReadonlySet<string> | null
): ReadonlySet<string> | null {
  if (!a || a.size === 0) return b && b.size > 0 ? b : null;
  if (!b || b.size === 0) return a;
  const merged = new Set<string>(a);
  for (const v of b) merged.add(v);
  return merged;
}

export function setsEqual(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

export function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}
