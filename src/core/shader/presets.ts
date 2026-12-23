import type { ShaderDef } from "../dsl/types";

export const SHADER_SOURCE_MAX_BYTES = 16384;
export const SHADER_CHOICE_MAX = 16;
export const BUILTIN_SHADER_PREFIX = "fish:";
export const DEFAULT_SHADER_ID = "fish:mesh-gradient";

export const SHADER_PRESETS: readonly ShaderDef[] = [
  {
    id: "fish:mesh-gradient",
    name: "Mesh Gradient",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "colorA", label: "Color A", kind: "color", default: "#FF6B6B" },
      { name: "colorB", label: "Color B", kind: "color", default: "#4ECDC4" },
      { name: "colorC", label: "Color C", kind: "color", default: "#6366F1" },
      { name: "colorD", label: "Color D", kind: "color", default: "#FDE047" },
      { name: "warp", label: "Warp", kind: "number", default: 0.7, min: 0, max: 2, step: 0.05 },
      { name: "grain", label: "Grain", kind: "number", default: 0.04, min: 0, max: 0.3, step: 0.01 }
    ],
    source: `vec4 shade(vec2 uv) {
  vec2 s = vec2(u_seed * 13.7, u_seed * 7.3);
  float t = u_time * 0.35;
  vec2 p = uv;
  float n1 = fish_fbm(p * 2.2 + s + vec2(t, -t * 0.7), 4);
  float n2 = fish_fbm(p * 2.2 + s + vec2(5.2 - t * 0.6, 1.3 + t), 4);
  vec2 q = clamp(p + (vec2(n1, n2) - 0.5) * u_warp * 0.65, 0.0, 1.0);
  vec3 top = fish_oklab_mix(u_colorA.rgb, u_colorB.rgb, smoothstep(0.0, 1.0, q.x));
  vec3 bot = fish_oklab_mix(u_colorC.rgb, u_colorD.rgb, smoothstep(0.0, 1.0, q.x));
  vec3 col = fish_oklab_mix(top, bot, smoothstep(0.0, 1.0, q.y));
  float g = (fish_hash(floor(uv * u_resolution) + s) - 0.5) * u_grain;
  return vec4(clamp(col + g, 0.0, 1.0), 1.0);
}`
  },
  {
    id: "fish:grain",
    name: "Film Grain",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "color", label: "Base", kind: "color", default: "#18181B" },
      { name: "intensity", label: "Intensity", kind: "number", default: 0.35, min: 0, max: 1, step: 0.02 },
      { name: "scale", label: "Scale", kind: "number", default: 1.5, min: 0.5, max: 6, step: 0.1 },
      { name: "colored", label: "Mode", kind: "choice", options: ["mono", "rgb"], default: "mono" }
    ],
    source: `vec4 shade(vec2 uv) {
  vec2 cell = floor(uv * u_resolution / max(u_scale, 0.25));
  float frame = floor(u_time * 24.0);
  vec2 seed = vec2(u_seed * 19.1 + frame * 3.7, u_seed * 31.3 - frame * 2.3);
  vec3 noise;
  if (u_colored == 1) {
    noise = vec3(
      fish_hash(cell + seed),
      fish_hash(cell + seed + vec2(17.1, 43.7)),
      fish_hash(cell + seed + vec2(59.3, 11.9))
    ) - 0.5;
  } else {
    float n = fish_hash(cell + seed) - 0.5;
    noise = vec3(n);
  }
  vec3 col = clamp(u_color.rgb + noise * u_intensity, 0.0, 1.0);
  return vec4(col, u_color.a);
}`
  },
  {
    id: "fish:warp",
    name: "Liquid Warp",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "colorA", label: "Deep", kind: "color", default: "#0F172A" },
      { name: "colorB", label: "Mid", kind: "color", default: "#38BDF8" },
      { name: "colorC", label: "Highlight", kind: "color", default: "#C084FC" },
      { name: "scale", label: "Scale", kind: "number", default: 2.6, min: 0.5, max: 8, step: 0.1 },
      { name: "distortion", label: "Distortion", kind: "number", default: 0.9, min: 0, max: 2, step: 0.05 },
      { name: "octaves", label: "Detail", kind: "number", default: 4, min: 1, max: 6, step: 1 }
    ],
    source: `vec4 shade(vec2 uv) {
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * u_scale;
  vec2 s = vec2(u_seed * 9.7, u_seed * 4.3);
  int oct = int(clamp(u_octaves, 1.0, 6.0));
  float t = u_time * 0.25;
  vec2 q = vec2(
    fish_fbm(p + s + vec2(t, 0.0), oct),
    fish_fbm(p + s + vec2(5.2, 1.3 - t), oct)
  );
  vec2 r = vec2(
    fish_fbm(p + u_distortion * 2.4 * q + vec2(1.7, 9.2) + t * 0.5, oct),
    fish_fbm(p + u_distortion * 2.4 * q + vec2(8.3, 2.8) - t * 0.4, oct)
  );
  float f = fish_fbm(p + u_distortion * 1.8 * r, oct);
  vec3 col = fish_oklab_mix(u_colorA.rgb, u_colorB.rgb, smoothstep(0.18, 0.68, f));
  col = fish_oklab_mix(col, u_colorC.rgb, smoothstep(0.45, 0.95, length(r) * 0.72));
  return vec4(col, 1.0);
}`
  },
  {
    id: "fish:dither",
    name: "Ordered Dither",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "foreground", label: "Ink", kind: "color", default: "#111827" },
      { name: "background", label: "Paper", kind: "color", default: "#F8FAFC" },
      { name: "scale", label: "Pixel", kind: "number", default: 3, min: 1, max: 12, step: 1 },
      { name: "angle", label: "Angle", kind: "number", default: 45, min: 0, max: 360, step: 1 },
      { name: "spread", label: "Spread", kind: "number", default: 0.6, min: 0.1, max: 1, step: 0.05 }
    ],
    source: `float bayer4(ivec2 p) {
  int i = (p.y & 3) * 4 + (p.x & 3);
  int m[16] = int[16](
     0,  8,  2, 10,
    12,  4, 14,  6,
     3, 11,  1,  9,
    15,  7, 13,  5
  );
  return (float(m[i]) + 0.5) / 16.0;
}

vec4 shade(vec2 uv) {
  float rad = radians(u_angle);
  vec2 dir = vec2(cos(rad), sin(rad));
  float grad = dot(uv - 0.5, dir) + 0.5 + sin(u_time * 0.6) * 0.08;
  float tone = clamp((grad - 0.5) / max(u_spread, 0.05) + 0.5, 0.0, 1.0);
  ivec2 px = ivec2(floor(uv * u_resolution / max(u_scale, 1.0)));
  float mask = step(bayer4(px), tone);
  return mix(u_background, u_foreground, mask);
}`
  },
  {
    id: "fish:halftone",
    name: "Halftone",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "ink", label: "Ink", kind: "color", default: "#0F172A" },
      { name: "paper", label: "Paper", kind: "color", default: "#FAF7F2" },
      { name: "cellSize", label: "Cell", kind: "number", default: 12, min: 4, max: 48, step: 1 },
      { name: "angle", label: "Angle", kind: "number", default: 30, min: 0, max: 90, step: 1 },
      { name: "contrast", label: "Contrast", kind: "number", default: 1.1, min: 0.2, max: 2.5, step: 0.05 }
    ],
    source: `vec4 shade(vec2 uv) {
  float rad = radians(u_angle);
  mat2 rot = mat2(cos(rad), -sin(rad), sin(rad), cos(rad));
  vec2 px = uv * u_resolution;
  vec2 cell = rot * px / max(u_cellSize, 2.0);
  vec2 gv = fract(cell) - 0.5;
  float tone = clamp(0.15 + 0.78 * (uv.y * 0.75 + uv.x * 0.25 + sin(u_time * 0.8 + uv.x * 3.0) * 0.05), 0.0, 1.0);
  float r = sqrt(tone) * 0.48 * u_contrast;
  float d = length(gv);
  float aa = 1.25 / max(u_cellSize, 2.0);
  float mask = 1.0 - smoothstep(r - aa, r + aa, d);
  return mix(u_paper, u_ink, mask);
}`
  },
  {
    id: "fish:liquid-metal",
    name: "Liquid Metal",
    kind: "fill",
    lang: "glsl",
    inputs: [
      { name: "tint", label: "Metal", kind: "color", default: "#CBD5E1" },
      { name: "highlight", label: "Highlight", kind: "color", default: "#FFFFFF" },
      { name: "shadow", label: "Shadow", kind: "color", default: "#1E293B" },
      { name: "scale", label: "Scale", kind: "number", default: 2.2, min: 0.5, max: 6, step: 0.1 },
      { name: "ripple", label: "Ripple", kind: "number", default: 0.9, min: 0, max: 2, step: 0.05 },
      { name: "gloss", label: "Gloss", kind: "number", default: 0.75, min: 0.1, max: 1, step: 0.05 }
    ],
    source: `float heightField(vec2 p, float t) {
  vec2 s = vec2(u_seed * 5.3, u_seed * 11.1);
  float w = fish_fbm(p + s + vec2(t * 0.3, -t * 0.2), 4);
  return fish_fbm(p + vec2(w * u_ripple * 1.6, -w * u_ripple * 1.2) + vec2(0.0, t * 0.25), 4);
}

vec4 shade(vec2 uv) {
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * u_scale;
  float e = 0.015;
  float h = heightField(p, u_time);
  float hx = heightField(p + vec2(e, 0.0), u_time);
  float hy = heightField(p + vec2(0.0, e), u_time);
  vec3 n = normalize(vec3((h - hx) * 14.0, (h - hy) * 14.0, 1.0));
  vec3 lightDir = normalize(vec3(-0.45, -0.55, 0.7));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  vec3 halfVec = normalize(lightDir + viewDir);
  float ndl = clamp(dot(n, lightDir) * 0.5 + 0.5, 0.0, 1.0);
  float spec = pow(clamp(dot(n, halfVec), 0.0, 1.0), mix(8.0, 64.0, u_gloss));
  float band = 0.5 + 0.5 * sin(n.x * 5.0 + n.y * 4.0 + h * 6.0);
  vec3 base = mix(u_shadow.rgb, u_tint.rgb, smoothstep(0.15, 0.85, ndl * 0.65 + band * 0.35));
  vec3 col = mix(base, u_highlight.rgb, clamp(spec * (0.6 + u_gloss * 0.6), 0.0, 1.0));
  return vec4(col, 1.0);
}`
  }
];

export const BUILTIN_SHADER_MAP: ReadonlyMap<string, ShaderDef> = new Map(
  SHADER_PRESETS.map((preset) => [preset.id, preset])
);

export function isBuiltinShaderId(id: string): boolean {
  return id.startsWith(BUILTIN_SHADER_PREFIX);
}

export function getShaderDef(
  id: string,
  docShaders?: readonly ShaderDef[]
): ShaderDef | undefined {
  const builtin = BUILTIN_SHADER_MAP.get(id);
  if (builtin) return builtin;
  if (!docShaders) return undefined;
  return docShaders.find((s) => s.id === id);
}
