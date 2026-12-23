import type { Matrix2D } from "../geometry/matrix";
import { makeProjector, tiltParamsOf } from "../geometry/projection";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";
import { drawTiltedCanvasGl } from "./canvas2d-tilt-gl";
import type { RenderNode } from "./scene-graph";

export function nodeHasTilt3D(node: RenderNode): boolean {
  return tiltParamsOf(node.el) !== null;
}

function drawTexturedTriangle(
  ctx: Any2DContext,
  src: CanvasImageSource,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  u2: number,
  v2: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  const denom = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  if (Math.abs(denom) < 1e-6) return;

  const inv = 1 / denom;
  const a = (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) * inv;
  const b = (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) * inv;
  const c = (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) * inv;
  const d = (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) * inv;
  const e = (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) * inv;
  const f = (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) * inv;

  const cx = (x0 + x1 + x2) / 3;
  const cy = (y0 + y1 + y2) / 3;
  const expand = (x: number, y: number): [number, number] => {
    const dx = x - cx;
    const dy = y - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return [x, y];
    const s = 1.25 / len;
    return [x + dx * s, y + dy * s];
  };
  const [ex0, ey0] = expand(x0, y0);
  const [ex1, ey1] = expand(x1, y1);
  const [ex2, ey2] = expand(x2, y2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(a, b, c, d, e, f);
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

export function drawTiltedCanvas(
  ctx: Any2DContext,
  sourceCanvas: AnyCanvas,
  srcW: number,
  srcH: number,
  localMinX: number,
  localMinY: number,
  localMaxX: number,
  localMaxY: number,
  nodeWidth: number,
  nodeHeight: number,
  worldMatrix: Matrix2D,
  tileOriginX: number,
  tileOriginY: number,
  worldScale: number,
  el: { rotateX?: number; rotateY?: number; perspective?: number },
  fastMesh = false
): boolean {
  const tilt = tiltParamsOf(el);
  if (!tilt) return false;
  if (
    drawTiltedCanvasGl({
      ctx,
      source: sourceCanvas,
      localMinX,
      localMinY,
      localMaxX,
      localMaxY,
      nodeWidth,
      nodeHeight,
      worldMatrix,
      tileOriginX,
      tileOriginY,
      worldScale,
      tilt
    })
  ) {
    return true;
  }
  const project = makeProjector(0, 0, Math.max(1, nodeWidth), Math.max(1, nodeHeight), tilt);
  const maxDiv = fastMesh ? 4 : 10;
  const cols = Math.max(4, Math.min(maxDiv, Math.ceil(srcW / 64)));
  const rows = Math.max(4, Math.min(maxDiv, Math.ceil(srcH / 64)));

  const gridU = new Float64Array((cols + 1) * (rows + 1));
  const gridV = new Float64Array((cols + 1) * (rows + 1));
  const gridX = new Float64Array((cols + 1) * (rows + 1));
  const gridY = new Float64Array((cols + 1) * (rows + 1));

  const spanX = localMaxX - localMinX;
  const spanY = localMaxY - localMinY;

  for (let r = 0; r <= rows; r++) {
    const ty = r / rows;
    const ly = localMinY + spanY * ty;
    const v = srcH * ty;
    for (let c = 0; c <= cols; c++) {
      const tx = c / cols;
      const lx = localMinX + spanX * tx;
      const u = srcW * tx;
      const [px, py] = project(lx, ly);
      if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
      const wx = worldMatrix.a * px + worldMatrix.c * py + worldMatrix.e;
      const wy = worldMatrix.b * px + worldMatrix.d * py + worldMatrix.f;
      const idx = r * (cols + 1) + c;
      gridU[idx] = u;
      gridV[idx] = v;
      gridX[idx] = (wx - tileOriginX) * worldScale;
      gridY[idx] = (wy - tileOriginY) * worldScale;
    }
  }

  const src = sourceCanvas as CanvasImageSource;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i00 = r * (cols + 1) + c;
      const i10 = i00 + 1;
      const i01 = i00 + (cols + 1);
      const i11 = i01 + 1;
      drawTexturedTriangle(
        ctx,
        src,
        gridU[i00],
        gridV[i00],
        gridU[i10],
        gridV[i10],
        gridU[i11],
        gridV[i11],
        gridX[i00],
        gridY[i00],
        gridX[i10],
        gridY[i10],
        gridX[i11],
        gridY[i11]
      );
      drawTexturedTriangle(
        ctx,
        src,
        gridU[i00],
        gridV[i00],
        gridU[i11],
        gridV[i11],
        gridU[i01],
        gridV[i01],
        gridX[i00],
        gridY[i00],
        gridX[i11],
        gridY[i11],
        gridX[i01],
        gridY[i01]
      );
    }
  }
  ctx.restore();

  return true;
}
