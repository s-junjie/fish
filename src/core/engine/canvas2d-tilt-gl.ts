import type { Matrix2D } from "../geometry/matrix";
import type { TiltParams } from "../geometry/projection";
import type { Any2DContext, AnyCanvas } from "./canvas2d-effects";

interface TiltGlState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  buffer: WebGLBuffer;
  aPos: number;
  aUv: number;
  uTex: WebGLUniformLocation | null;
}

const VERT_SRC = `
attribute vec3 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos.xy, 0.0, aPos.z);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D uTex;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
}
`;

let tiltGlState: TiltGlState | null = null;
let tiltGlUnavailable = false;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function ensureTiltGl(): TiltGlState | null {
  if (tiltGlUnavailable || typeof document === "undefined") return null;
  if (tiltGlState) {
    if (tiltGlState.gl.isContextLost()) tiltGlState = null;
    else return tiltGlState;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const opts: WebGLContextAttributes = {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true
    };
    const gl =
      (canvas.getContext("webgl2", opts) as WebGLRenderingContext | null) ??
      (canvas.getContext("webgl", opts) as WebGLRenderingContext | null);
    if (!gl) {
      tiltGlUnavailable = true;
      return null;
    }
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      tiltGlUnavailable = true;
      return null;
    }
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      tiltGlUnavailable = true;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      tiltGlUnavailable = true;
      return null;
    }
    const buffer = gl.createBuffer();
    const texture = gl.createTexture();
    if (!buffer || !texture) {
      gl.deleteProgram(program);
      tiltGlUnavailable = true;
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      tiltGlState = null;
    });
    tiltGlState = {
      canvas,
      gl,
      program,
      texture,
      buffer,
      aPos: gl.getAttribLocation(program, "aPos"),
      aUv: gl.getAttribLocation(program, "aUv"),
      uTex: gl.getUniformLocation(program, "uTex")
    };
    return tiltGlState;
  } catch {
    tiltGlUnavailable = true;
    return null;
  }
}

export interface TiltCanvasGlParams {
  ctx: Any2DContext;
  source: AnyCanvas;
  localMinX: number;
  localMinY: number;
  localMaxX: number;
  localMaxY: number;
  nodeWidth: number;
  nodeHeight: number;
  worldMatrix: Matrix2D;
  tileOriginX: number;
  tileOriginY: number;
  worldScale: number;
  tilt: TiltParams;
}

export function drawTiltedCanvasGl(p: TiltCanvasGlParams): boolean {
  const st = ensureTiltGl();
  if (!st) return false;
  const w = Math.max(1, p.nodeWidth);
  const h = Math.max(1, p.nodeHeight);
  const cx = w / 2;
  const cy = h / 2;
  const cosY = Math.cos(p.tilt.ay);
  const sinY = Math.sin(p.tilt.ay);
  const cosX = Math.cos(p.tilt.ax);
  const sinX = Math.sin(p.tilt.ax);
  const corners: Array<[number, number, number, number]> = [
    [p.localMinX, p.localMinY, 0, 0],
    [p.localMinX, p.localMaxY, 0, 1],
    [p.localMaxX, p.localMinY, 1, 0],
    [p.localMaxX, p.localMaxY, 1, 1]
  ];
  const projected: Array<{ x: number; y: number; w: number; u: number; v: number }> = [];
  for (const [x, y, u, v] of corners) {
    const lx = x - cx;
    const ly = y - cy;
    const x1 = lx * cosY;
    const z1 = -lx * sinY;
    const y1 = ly * cosX - z1 * sinX;
    const z2 = ly * sinX + z1 * cosX;
    const denom = p.tilt.d - z2;
    if (denom < 1) return false;
    const s = p.tilt.d / denom;
    const px = cx + x1 * s;
    const py = cy + y1 * s;
    const wx = p.worldMatrix.a * px + p.worldMatrix.c * py + p.worldMatrix.e;
    const wy = p.worldMatrix.b * px + p.worldMatrix.d * py + p.worldMatrix.f;
    projected.push({
      x: (wx - p.tileOriginX) * p.worldScale,
      y: (wy - p.tileOriginY) * p.worldScale,
      w: 1 / s,
      u,
      v
    });
  }
  let minX = Math.floor(Math.min(...projected.map((c) => c.x)) - 1);
  let minY = Math.floor(Math.min(...projected.map((c) => c.y)) - 1);
  let maxX = Math.ceil(Math.max(...projected.map((c) => c.x)) + 1);
  let maxY = Math.ceil(Math.max(...projected.map((c) => c.y)) + 1);
  const target = (p.ctx as unknown as { canvas?: { width: number; height: number } }).canvas;
  if (target) {
    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(Math.ceil(target.width), maxX);
    maxY = Math.min(Math.ceil(target.height), maxY);
  }
  const bw = maxX - minX;
  const bh = maxY - minY;
  if (bw <= 0 || bh <= 0) return true;
  if (bw > 8192 || bh > 8192) return false;

  const { canvas, gl, program, texture, buffer, aPos, aUv, uTex } = st;
  if (canvas.width !== bw) canvas.width = bw;
  if (canvas.height !== bh) canvas.height = bh;
  gl.viewport(0, 0, bw, bh);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
  try {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.source as TexImageSource);
  } catch {
    return false;
  }
  gl.uniform1i(uTex, 0);
  const data = new Float32Array(20);
  for (let i = 0; i < 4; i++) {
    const c = projected[i];
    const ndcX = ((c.x - minX) / bw) * 2 - 1;
    const ndcY = 1 - ((c.y - minY) / bh) * 2;
    const o = i * 5;
    data[o] = ndcX * c.w;
    data[o + 1] = ndcY * c.w;
    data[o + 2] = c.w;
    data[o + 3] = c.u;
    data[o + 4] = c.v;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(aUv);
  gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 20, 12);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  p.ctx.save();
  p.ctx.setTransform(1, 0, 0, 1, 0, 0);
  p.ctx.drawImage(canvas, minX, minY);
  p.ctx.restore();
  return true;
}
