import type { Matrix2D } from "../geometry/matrix";
import type { AnalyticShape } from "../../ui/canvas/glass-field";

interface GlGlassState {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  buffer: WebGLBuffer;
  uniforms: {
    uSrc: WebGLUniformLocation | null;
    uRes: WebGLUniformLocation | null;
    uSize: WebGLUniformLocation | null;
    uRadii: WebGLUniformLocation | null;
    uShape: WebGLUniformLocation | null;
    uDepth: WebGLUniformLocation | null;
    uPeaks: WebGLUniformLocation | null;
    uChromatic: WebGLUniformLocation | null;
    uInvA: WebGLUniformLocation | null;
    uInvB: WebGLUniformLocation | null;
    uWm: WebGLUniformLocation | null;
  };
}

const VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec2 uSize;
uniform vec4 uRadii;
uniform vec2 uShape;
uniform float uDepth;
uniform vec3 uPeaks;
uniform float uChromatic;
uniform vec3 uInvA;
uniform vec3 uInvB;
uniform vec4 uWm;
varying vec2 vUv;

float softPositive(float q, float w) {
  if (w <= 0.0 || q >= w) return max(q, 0.0);
  if (q <= -w) return 0.0;
  float t = q + w;
  return (t * t) / (4.0 * w);
}

vec3 roundedRectSdf(vec2 p, vec2 sz, vec4 radii, float smoothing) {
  vec2 halfSz = sz * 0.5;
  vec2 c = p - halfSz;
  float r = c.x < 0.0 ? (c.y < 0.0 ? radii.x : radii.w) : (c.y < 0.0 ? radii.y : radii.z);
  vec2 ac = abs(c);
  vec2 q = ac - (halfSz - r);
  vec2 a = max(q, 0.0);
  vec2 dd = halfSz - ac;
  float dMin = min(dd.x, dd.y);
  float d;
  if (a.x > 0.0 || a.y > 0.0) {
    if (smoothing > 0.0 && a.x > 0.0 && a.y > 0.0) {
      float pw = 2.0 + 1.5 * min(1.0, smoothing);
      d = pow(pow(a.x, pw) + pow(a.y, pw), 1.0 / pw) - r;
    } else {
      d = length(a) - r;
    }
  } else {
    d = max(q.x, q.y) - r;
    if (d < 0.0 && dMin > r) {
      float wDist = min(dMin * 0.75, max(2.5, (dMin - r) * 0.7));
      float diff = wDist - abs(dd.x - dd.y);
      if (diff > 0.0 && wDist > 0.0) {
        d += (diff * diff) / (4.0 * wDist);
      }
    }
  }

  vec2 n = vec2(0.0);
  if (d < 0.0) {
    float cornerSpan = dd.x + dd.y + softPositive(r - (dd.x + dd.y), max(5.0, r * 0.35));
    float maxCap = min(halfSz.x, halfSz.y) * 0.9;
    float rn = min(maxCap, max(r, cornerSpan));
    vec2 qn = ac - (halfSz - rn);
    float filletW = dMin > 1.0 ? min(rn * 0.3, dMin * 0.5) : 0.0;
    float axn = softPositive(qn.x, filletW);
    float ayn = softPositive(qn.y, filletW);
    if (axn > 0.0 || ayn > 0.0) {
      float gx = axn;
      float gy = ayn;
      if (smoothing > 0.0 && axn > 0.0 && ayn > 0.0) {
        float pw = 2.0 + 1.5 * min(1.0, smoothing);
        gx = pow(axn, pw - 1.0);
        gy = pow(ayn, pw - 1.0);
      } else if (dd.x + dd.y > r && axn > 0.0 && ayn > 0.0) {
        float fanBlend = min(1.0, (dd.x + dd.y - r) / max(8.0, r + 8.0));
        float pFan = 1.0 + 0.5 * fanBlend;
        gx = pow(axn, pFan);
        gy = pow(ayn, pFan);
      }
      float sx = abs(c.x) < 2.5 ? c.x / 2.5 : (c.x < 0.0 ? -1.0 : 1.0);
      float sy = abs(c.y) < 2.5 ? c.y / 2.5 : (c.y < 0.0 ? -1.0 : 1.0);
      vec2 nr = vec2(sx * gx, sy * gy);
      float nl = length(nr);
      n = nl > 1e-6 ? nr / nl : vec2(0.0);
      return vec3(d, n);
    }
  } else if (a.x > 0.0 || a.y > 0.0) {
    float gx = a.x;
    float gy = a.y;
    if (smoothing > 0.0 && a.x > 0.0 && a.y > 0.0) {
      float pw = 2.0 + 1.5 * min(1.0, smoothing);
      gx = pow(a.x, pw - 1.0);
      gy = pow(a.y, pw - 1.0);
    }
    float nl = length(vec2(gx, gy));
    if (nl > 1e-6) {
      n = vec2((c.x < 0.0 ? -gx : gx) / nl, (c.y < 0.0 ? -gy : gy) / nl);
    }
    return vec3(d, n);
  }

  float t = clamp(0.5 + (q.x - q.y) / 5.0, 0.0, 1.0);
  float sx = abs(c.x) < 2.5 ? c.x / 2.5 : (c.x < 0.0 ? -1.0 : 1.0);
  float sy = abs(c.y) < 2.5 ? c.y / 2.5 : (c.y < 0.0 ? -1.0 : 1.0);
  vec2 b = vec2(sx * t, sy * (1.0 - t));
  float bl = length(b);
  n = bl > 1e-6 ? b / bl : vec2(0.0);
  return vec3(d, n);
}

vec3 ellipseSdf(vec2 p, vec2 sz) {
  vec2 ab = max(vec2(0.5), sz * 0.5);
  vec2 c = p - ab;
  vec2 ac = abs(c);
  bool swapped = ac.x > ac.y;
  float px = swapped ? ac.y : ac.x;
  float py = swapped ? ac.x : ac.y;
  float semiA = swapped ? ab.y : ab.x;
  float semiB = swapped ? ab.x : ab.y;
  float l = semiB * semiB - semiA * semiA;
  float closestX;
  float closestY;
  float d;
  if (abs(l) < 1e-5) {
    float r = semiA;
    float hyp = length(vec2(px, py));
    d = hyp - r;
    closestX = hyp > 1e-6 ? (px / hyp) * r : r;
    closestY = hyp > 1e-6 ? (py / hyp) * r : 0.0;
  } else {
    float m = (semiA * px) / l;
    float m2 = m * m;
    float n = (semiB * py) / l;
    float n2 = n * n;
    float cc = (m2 + n2 - 1.0) / 3.0;
    float c3 = cc * cc * cc;
    float qq = c3 + m2 * n2 * 2.0;
    float disc = c3 + m2 * n2;
    float g = m + m * n2;
    float co;
    if (disc < 0.0) {
      float h = acos(clamp(qq / c3, -1.0, 1.0)) / 3.0;
      float ss = cos(h);
      float tt = sin(h) * 1.7320508;
      float rx = sqrt(max(0.0, -cc * (ss + tt + 2.0) + m2));
      float ry = sqrt(max(0.0, -cc * (ss - tt + 2.0) + m2));
      float denom = rx * ry;
      co = (ry + sign(l) * rx + abs(g) / (abs(denom) > 1e-6 ? denom : 1.0) - m) * 0.5;
    } else {
      float h = 2.0 * m * n * sqrt(max(0.0, disc));
      float ss = sign(qq + h) * pow(abs(qq + h), 1.0 / 3.0);
      float uu = sign(qq - h) * pow(abs(qq - h), 1.0 / 3.0);
      float rx = -ss - uu - cc * 4.0 + 2.0 * m2;
      float ry = (ss - uu) * 1.7320508;
      float rm = length(vec2(rx, ry));
      float sq = sqrt(max(0.0, rm - rx));
      co = (ry / (sq > 1e-6 ? sq : 1.0) + (2.0 * g) / (rm > 1e-6 ? rm : 1.0) - m) * 0.5;
    }
    co = clamp(co, 0.0, 1.0);
    float si = sqrt(max(0.0, 1.0 - co * co));
    closestX = semiA * co;
    closestY = semiB * si;
    float inside = (px * px) / (semiA * semiA) + (py * py) / (semiB * semiB) <= 1.0 ? -1.0 : 1.0;
    d = length(vec2(px - closestX, py - closestY)) * inside;
  }
  if (swapped) {
    float tmp = closestX;
    closestX = closestY;
    closestY = tmp;
  }
  float sx = c.x < 0.0 ? -1.0 : (c.x > 0.0 ? 1.0 : 1.0);
  float sy = c.y < 0.0 ? -1.0 : (c.y > 0.0 ? 1.0 : 0.0);
  vec2 nr = vec2((closestX / (ab.x * ab.x)) * sx, (closestY / (ab.y * ab.y)) * sy);
  float nl = length(nr);
  return vec3(d, nl > 1e-6 ? nr / nl : vec2(1.0, 0.0));
}

void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec2 px = uv * uRes;
  vec2 lp = vec2(
    uInvA.x * px.x + uInvA.y * px.y + uInvA.z,
    uInvB.x * px.x + uInvB.y * px.y + uInvB.z
  );
  vec3 s = uShape.x > 0.5 ? ellipseSdf(lp, uSize) : roundedRectSdf(lp, uSize, uRadii, uShape.y);
  float u = -s.x / max(1e-3, uDepth);
  if (u <= 0.0 || u >= 1.0) {
    gl_FragColor = texture2D(uSrc, uv);
    return;
  }
  float edge = 1.0 - u * u * (3.0 - 2.0 * u);
  float prof = pow(max(0.0, edge), 1.5);
  if (prof <= 0.001) {
    gl_FragColor = texture2D(uSrc, uv);
    return;
  }
  vec2 disp = -s.yz * prof;
  vec2 dPx = vec2(uWm.x * disp.x + uWm.z * disp.y, uWm.y * disp.x + uWm.w * disp.y);
  vec2 invRes = 1.0 / uRes;
  if (uChromatic > 0.5) {
    vec2 uvR = clamp(uv + dPx * uPeaks.x * invRes, vec2(0.0), vec2(1.0));
    vec2 uvG = clamp(uv + dPx * uPeaks.y * invRes, vec2(0.0), vec2(1.0));
    vec2 uvB = clamp(uv + dPx * uPeaks.z * invRes, vec2(0.0), vec2(1.0));
    vec4 cG = texture2D(uSrc, uvG);
    gl_FragColor = vec4(texture2D(uSrc, uvR).r, cG.g, texture2D(uSrc, uvB).b, cG.a);
  } else {
    vec2 uvG = clamp(uv + dPx * uPeaks.y * invRes, vec2(0.0), vec2(1.0));
    gl_FragColor = texture2D(uSrc, uvG);
  }
}
`;

let glState: GlGlassState | null = null;
let glDisabled = false;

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

function ensureGl(): GlGlassState | null {
  if (glDisabled || typeof document === "undefined") return null;
  if (glState) {
    if (glState.gl.isContextLost()) {
      glState = null;
    } else {
      return glState;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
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
    glDisabled = true;
    return null;
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    glDisabled = true;
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    glDisabled = true;
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    glDisabled = true;
    return null;
  }

  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  if (!buffer || !texture) {
    gl.deleteProgram(program);
    glDisabled = true;
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const posLoc = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    glState = null;
  });

  glState = {
    canvas,
    gl,
    program,
    texture,
    buffer,
    uniforms: {
      uSrc: gl.getUniformLocation(program, "uSrc"),
      uRes: gl.getUniformLocation(program, "uRes"),
      uSize: gl.getUniformLocation(program, "uSize"),
      uRadii: gl.getUniformLocation(program, "uRadii"),
      uShape: gl.getUniformLocation(program, "uShape"),
      uDepth: gl.getUniformLocation(program, "uDepth"),
      uPeaks: gl.getUniformLocation(program, "uPeaks"),
      uChromatic: gl.getUniformLocation(program, "uChromatic"),
      uInvA: gl.getUniformLocation(program, "uInvA"),
      uInvB: gl.getUniformLocation(program, "uInvB"),
      uWm: gl.getUniformLocation(program, "uWm")
    }
  };
  return glState;
}

export function releaseLiquidGlassGl(): void {
  if (!glState) return;
  const { gl, program, texture, buffer } = glState;
  try {
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
  } catch {
  }
  glState = null;
}

export interface GlGlassRenderParams {
  srcCanvas: HTMLCanvasElement;
  rw: number;
  rh: number;
  w: number;
  h: number;
  analytic: AnalyticShape;
  depth: number;
  peakR: number;
  peakG: number;
  peakB: number;
  chromatic: boolean;
  inv: Matrix2D;
  wm: Matrix2D;
  tileOriginX: number;
  tileOriginY: number;
  tx0: number;
  ty0: number;
  worldScale: number;
  refractScale: number;
}

export function renderLiquidGlassGl(p: GlGlassRenderParams): HTMLCanvasElement | null {
  const st = ensureGl();
  if (!st) return null;
  const { canvas, gl, program, texture, uniforms } = st;
  if (canvas.width !== p.rw) canvas.width = p.rw;
  if (canvas.height !== p.rh) canvas.height = p.rh;

  gl.viewport(0, 0, p.rw, p.rh);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.srcCanvas);

  const invScale = 1 / Math.max(1e-4, p.worldScale * p.refractScale);
  const wx0 = p.tileOriginX + p.tx0 / Math.max(1e-4, p.worldScale);
  const wy0 = p.tileOriginY + p.ty0 / Math.max(1e-4, p.worldScale);
  const invAx = p.inv.a * invScale;
  const invAy = p.inv.c * invScale;
  const invAz = p.inv.a * wx0 + p.inv.c * wy0 + p.inv.e;
  const invBx = p.inv.b * invScale;
  const invBy = p.inv.d * invScale;
  const invBz = p.inv.b * wx0 + p.inv.d * wy0 + p.inv.f;
  const effScale = p.worldScale * p.refractScale;

  gl.uniform1i(uniforms.uSrc, 0);
  gl.uniform2f(uniforms.uRes, p.rw, p.rh);
  gl.uniform2f(uniforms.uSize, p.w, p.h);
  if (p.analytic.kind === "ellipse") {
    gl.uniform4f(uniforms.uRadii, 0, 0, 0, 0);
    gl.uniform2f(uniforms.uShape, 1, 0);
  } else {
    const [tl, tr, br, bl] = p.analytic.radii;
    gl.uniform4f(uniforms.uRadii, tl, tr, br, bl);
    gl.uniform2f(uniforms.uShape, 0, p.analytic.smoothing);
  }
  gl.uniform1f(uniforms.uDepth, p.depth);
  gl.uniform3f(uniforms.uPeaks, p.peakR, p.peakG, p.peakB);
  gl.uniform1f(uniforms.uChromatic, p.chromatic ? 1 : 0);
  gl.uniform3f(uniforms.uInvA, invAx, invAy, invAz);
  gl.uniform3f(uniforms.uInvB, invBx, invBy, invBz);
  gl.uniform4f(uniforms.uWm, p.wm.a * effScale, p.wm.b * effScale, p.wm.c * effScale, p.wm.d * effScale);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return canvas;
}
