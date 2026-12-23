import type { ShaderDef, ShaderPaint } from "../dsl/types";
import { buildFragmentSource, SHADER_VERTEX_SOURCE } from "../shader/prelude";
import { hashShaderSource, resolveShaderUniforms } from "../shader/params";

interface CompiledProgram {
  program: WebGLProgram | null;
  uniforms: Map<string, WebGLUniformLocation | null>;
  error: string | null;
}

const MAX_CONSECUTIVE_LOSSES = 3;

let glCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
let glCtx: WebGL2RenderingContext | null = null;
let emptyVao: WebGLVertexArrayObject | null = null;
let webglUnavailable = false;
let contextLost = false;
let consecutiveLosses = 0;
let contextFaulted = false;

const programCache = new Map<string, CompiledProgram>();

function formatCompileError(rawLog: string, userLineOffset: number): string {
  const lines = rawLog
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0] ?? "Shader compilation failed";
  return first.replace(/ERROR:\s*(\d+):(\d+):/, (_m, col, lineStr) => {
    const lineNum = Math.max(1, Number(lineStr) - userLineOffset);
    return `Line ${lineNum}:${col}:`;
  });
}

function getGlContext(): WebGL2RenderingContext | null {
  if (webglUnavailable || contextFaulted || contextLost) return null;
  if (glCtx) return glCtx;

  let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  if (typeof document !== "undefined") {
    canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
  } else if (typeof OffscreenCanvas !== "undefined") {
    canvas = new OffscreenCanvas(1, 1);
  }
  if (!canvas) {
    webglUnavailable = true;
    return null;
  }

  const attrs: WebGLContextAttributes = {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true
  };
  const gl = canvas.getContext("webgl2", attrs) as WebGL2RenderingContext | null;
  if (!gl) {
    webglUnavailable = true;
    return null;
  }

  if ("addEventListener" in canvas) {
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      contextLost = true;
      consecutiveLosses += 1;
      programCache.clear();
      emptyVao = null;
      if (consecutiveLosses >= MAX_CONSECUTIVE_LOSSES) {
        contextFaulted = true;
      }
    });
    canvas.addEventListener("webglcontextrestored", () => {
      contextLost = false;
      programCache.clear();
      emptyVao = null;
    });
  }

  glCanvas = canvas;
  glCtx = gl;
  return gl;
}

function compileStage(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): { shader: WebGLShader | null; error: string | null } {
  const shader = gl.createShader(type);
  if (!shader) return { shader: null, error: "Failed to allocate shader object" };
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || "Shader compile error";
    gl.deleteShader(shader);
    return { shader: null, error: log };
  }
  return { shader, error: null };
}

function getOrCompileProgram(gl: WebGL2RenderingContext, def: ShaderDef): CompiledProgram {
  const key = `${def.id}:${hashShaderSource(def.source)}`;
  const cached = programCache.get(key);
  if (cached) return cached;

  const built = buildFragmentSource(def);
  const vs = compileStage(gl, gl.VERTEX_SHADER, SHADER_VERTEX_SOURCE);
  if (!vs.shader) {
    const entry: CompiledProgram = { program: null, uniforms: new Map(), error: vs.error ?? "Vertex shader failed" };
    programCache.set(key, entry);
    return entry;
  }

  const fs = compileStage(gl, gl.FRAGMENT_SHADER, built.source);
  if (!fs.shader) {
    gl.deleteShader(vs.shader);
    const entry: CompiledProgram = {
      program: null,
      uniforms: new Map(),
      error: formatCompileError(fs.error ?? "Fragment shader failed", built.userLineOffset)
    };
    programCache.set(key, entry);
    return entry;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs.shader);
    gl.deleteShader(fs.shader);
    const entry: CompiledProgram = { program: null, uniforms: new Map(), error: "Failed to create program" };
    programCache.set(key, entry);
    return entry;
  }

  gl.attachShader(program, vs.shader);
  gl.attachShader(program, fs.shader);
  gl.linkProgram(program);
  gl.deleteShader(vs.shader);
  gl.deleteShader(fs.shader);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) || "Program link failed";
    gl.deleteProgram(program);
    const entry: CompiledProgram = {
      program: null,
      uniforms: new Map(),
      error: formatCompileError(log, built.userLineOffset)
    };
    programCache.set(key, entry);
    return entry;
  }

  const uniforms = new Map<string, WebGLUniformLocation | null>();
  for (const host of ["u_resolution", "u_time", "u_seed", "u_pixelRatio"]) {
    uniforms.set(host, gl.getUniformLocation(program, host));
  }
  for (const input of def.inputs ?? []) {
    const uName = `u_${input.name}`;
    uniforms.set(uName, gl.getUniformLocation(program, uName));
  }

  const entry: CompiledProgram = { program, uniforms, error: null };
  programCache.set(key, entry);
  return entry;
}

export function isShaderWebGlAvailable(): boolean {
  return getGlContext() !== null;
}

export function getShaderCompileError(def: ShaderDef): string | null {
  const gl = getGlContext();
  if (!gl) return null;
  const compiled = getOrCompileProgram(gl, def);
  return compiled.error;
}

export function renderShaderGl(
  def: ShaderDef,
  paint: ShaderPaint,
  pixelW: number,
  pixelH: number,
  time: number,
  pixelRatio = 1
): HTMLCanvasElement | OffscreenCanvas | null {
  const gl = getGlContext();
  if (!gl || !glCanvas) return null;

  const compiled = getOrCompileProgram(gl, def);
  if (!compiled.program) return null;

  const w = Math.max(1, Math.round(pixelW));
  const h = Math.max(1, Math.round(pixelH));
  if (glCanvas.width !== w || glCanvas.height !== h) {
    glCanvas.width = w;
    glCanvas.height = h;
  }

  gl.viewport(0, 0, w, h);
  gl.useProgram(compiled.program);

  if (!emptyVao) {
    emptyVao = gl.createVertexArray();
  }
  if (emptyVao) gl.bindVertexArray(emptyVao);

  const uRes = compiled.uniforms.get("u_resolution");
  if (uRes) gl.uniform2f(uRes, w, h);
  const uTime = compiled.uniforms.get("u_time");
  if (uTime) gl.uniform1f(uTime, time);
  const uSeed = compiled.uniforms.get("u_seed");
  if (uSeed) gl.uniform1f(uSeed, paint.seed ?? 0);
  const uPr = compiled.uniforms.get("u_pixelRatio");
  if (uPr) gl.uniform1f(uPr, pixelRatio);

  const resolved = resolveShaderUniforms(def, paint.params);
  for (const [name, u] of resolved) {
    const loc = compiled.uniforms.get(`u_${name}`);
    if (!loc) continue;
    if (u.kind === "number") {
      gl.uniform1f(loc, u.value);
    } else if (u.kind === "color") {
      gl.uniform4f(loc, u.value[0], u.value[1], u.value[2], u.value[3]);
    } else if (u.kind === "point") {
      gl.uniform2f(loc, u.value[0], u.value[1]);
    } else if (u.kind === "choice") {
      gl.uniform1i(loc, u.value);
    }
  }

  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  consecutiveLosses = 0;
  return glCanvas;
}

export function releaseShaderGl(): void {
  if (glCtx) {
    for (const entry of programCache.values()) {
      if (entry.program) glCtx.deleteProgram(entry.program);
    }
    if (emptyVao) {
      glCtx.deleteVertexArray(emptyVao);
      emptyVao = null;
    }
  }
  programCache.clear();
  if (glCanvas) {
    glCanvas.width = 1;
    glCanvas.height = 1;
  }
}
