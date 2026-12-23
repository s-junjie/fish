import type { ShaderDef, ShaderInput } from "../dsl/types";

export const SHADER_VERTEX_SOURCE = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 pos[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
  vec2 p = pos[gl_VertexID];
  v_uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const GLSL_HELPERS = `
float fish_hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 fish_hash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float fish_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fish_hash(i + vec2(0.0, 0.0)), fish_hash(i + vec2(1.0, 0.0)), u.x),
    mix(fish_hash(i + vec2(0.0, 1.0)), fish_hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fish_fbm(vec2 p, int octaves) {
  float value = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    value += amp * fish_noise(p);
    p = rot * p * 2.02 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return value;
}

float fish_voronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = fish_hash2(n + g);
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < md) md = d;
    }
  }
  return sqrt(md);
}

vec3 fish_srgb_to_linear(vec3 c) {
  return mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(vec3(0.04045), c));
}

vec3 fish_linear_to_srgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

vec3 fish_linear_to_oklab(vec3 c) {
  float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  float l_ = pow(max(l, 0.0), 1.0 / 3.0);
  float m_ = pow(max(m, 0.0), 1.0 / 3.0);
  float s_ = pow(max(s, 0.0), 1.0 / 3.0);
  return vec3(
    0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
  );
}

vec3 fish_oklab_to_linear(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  float l = l_ * l_ * l_;
  float m = m_ * m_ * m_;
  float s = s_ * s_ * s_;
  return vec3(
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
  );
}

vec3 fish_oklab_mix(vec3 a, vec3 b, float t) {
  vec3 la = fish_linear_to_oklab(fish_srgb_to_linear(a));
  vec3 lb = fish_linear_to_oklab(fish_srgb_to_linear(b));
  return clamp(fish_linear_to_srgb(fish_oklab_to_linear(mix(la, lb, clamp(t, 0.0, 1.0)))), 0.0, 1.0);
}
`;

const VALID_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function uniformDecl(input: ShaderInput): string {
  if (!VALID_IDENT_RE.test(input.name)) return "";
  switch (input.kind) {
    case "number":
      return `uniform float u_${input.name};`;
    case "color":
      return `uniform vec4 u_${input.name};`;
    case "point":
      return `uniform vec2 u_${input.name};`;
    case "choice":
      return `uniform int u_${input.name};`;
  }
}

export interface BuiltFragmentShader {
  source: string;
  userLineOffset: number;
}

export function buildFragmentSource(def: ShaderDef): BuiltFragmentShader {
  const inputDecls = (def.inputs ?? [])
    .map(uniformDecl)
    .filter(Boolean)
    .join("\n");

  const header = [
    "#version 300 es",
    "precision highp float;",
    "in vec2 v_uv;",
    "out vec4 fish_fragColor;",
    "uniform vec2 u_resolution;",
    "uniform float u_time;",
    "uniform float u_seed;",
    "uniform float u_pixelRatio;",
    inputDecls,
    GLSL_HELPERS
  ].join("\n");

  const userLineOffset = header.split("\n").length;
  const source = `${header}\n${def.source}\nvoid main() {\n  fish_fragColor = shade(v_uv);\n}\n`;
  return { source, userLineOffset };
}
