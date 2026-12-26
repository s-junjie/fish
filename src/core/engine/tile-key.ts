export const TILE_PX = 512;
export const MIN_LOD = -5;
export const MAX_LOD = 4;

export interface TileCoord {
  lod: number;
  tx: number;
  ty: number;
  key: string;
}

export interface TileWorldBounds {
  x: number;
  y: number;
  size: number;
  scale: number;
}

export function tileKey(lod: number, tx: number, ty: number): string {
  return `${lod}:${tx}:${ty}`;
}

export function lodForZoom(zoom: number, dpr: number): number {
  const effective = Math.max(0.01, zoom * dpr);
  const raw = Math.ceil(Math.log2(effective) - 0.15);
  return Math.max(MIN_LOD, Math.min(MAX_LOD, raw)) || 0;
}

export function lodScale(lod: number): number {
  return Math.pow(2, lod);
}

export function tileWorldSize(lod: number): number {
  return TILE_PX / lodScale(lod);
}

export function tileWorldBounds(lod: number, tx: number, ty: number): TileWorldBounds {
  const scale = lodScale(lod);
  const size = TILE_PX / scale;
  return {
    x: tx * size,
    y: ty * size,
    size,
    scale
  };
}

export function visibleTilesForViewport(
  panX: number,
  panY: number,
  zoom: number,
  viewWidth: number,
  viewHeight: number,
  dpr: number,
  marginTiles = 0
): { lod: number; tiles: TileCoord[] } {
  const lod = lodForZoom(zoom, dpr);
  const worldSize = tileWorldSize(lod);
  const safeZoom = Math.max(1e-4, zoom);
  const minWX = -panX / safeZoom;
  const minWY = -panY / safeZoom;
  const maxWX = (viewWidth - panX) / safeZoom;
  const maxWY = (viewHeight - panY) / safeZoom;

  const minTx = Math.floor(minWX / worldSize) - marginTiles;
  const maxTx = Math.floor(maxWX / worldSize) + marginTiles;
  const minTy = Math.floor(minWY / worldSize) - marginTiles;
  const maxTy = Math.floor(maxWY / worldSize) + marginTiles;

  const centerTx = (minTx + maxTx) * 0.5;
  const centerTy = (minTy + maxTy) * 0.5;

  const tiles: TileCoord[] = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      tiles.push({ lod, tx, ty, key: tileKey(lod, tx, ty) });
    }
  }

  tiles.sort((a, b) => {
    const da = (a.tx - centerTx) * (a.tx - centerTx) + (a.ty - centerTy) * (a.ty - centerTy);
    const db = (b.tx - centerTx) * (b.tx - centerTx) + (b.ty - centerTy) * (b.ty - centerTy);
    return da - db;
  });

  return { lod, tiles };
}

export interface AncestorSlice {
  key: string;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function ancestorTileSlice(
  lod: number,
  tx: number,
  ty: number,
  ancestorLod: number
): AncestorSlice {
  const shift = lod - ancestorLod;
  const factor = 1 << shift;
  const atx = Math.floor(tx / factor);
  const aty = Math.floor(ty / factor);
  const subX = tx - atx * factor;
  const subY = ty - aty * factor;
  const sw = TILE_PX / factor;
  const sh = TILE_PX / factor;
  return {
    key: tileKey(ancestorLod, atx, aty),
    sx: subX * sw,
    sy: subY * sh,
    sw,
    sh
  };
}
