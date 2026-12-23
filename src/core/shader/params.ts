import type { ShaderDef, ShaderPaint, ShaderParamValue } from "../dsl/types";

export type ResolvedShaderUniform =
  | { kind: "number"; value: number }
  | { kind: "color"; value: [number, number, number, number] }
  | { kind: "point"; value: [number, number] }
  | { kind: "choice"; value: number };

export function parseShaderColorRgba(raw: string): [number, number, number, number] {
  const s = raw.trim().toLowerCase();
  if (s === "transparent") return [0, 0, 0, 0];
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) : 255;
      if (!Number.isNaN(r + g + b + a)) return [r / 255, g / 255, b / 255, a / 255];
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255;
      if (!Number.isNaN(r + g + b + a)) return [r / 255, g / 255, b / 255, a / 255];
    }
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/.exec(s);
  if (rgbMatch) {
    const r = Math.min(255, Math.max(0, Number(rgbMatch[1]))) / 255;
    const g = Math.min(255, Math.max(0, Number(rgbMatch[2]))) / 255;
    const b = Math.min(255, Math.max(0, Number(rgbMatch[3]))) / 255;
    const a = rgbMatch[4] !== undefined ? Math.min(1, Math.max(0, Number(rgbMatch[4]))) : 1;
    if (Number.isFinite(r + g + b + a)) return [r, g, b, a];
  }
  return [0, 0, 0, 1];
}

export function hashShaderSource(source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function clamp(v: number, min?: number, max?: number): number {
  let out = v;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
}

export function resolveShaderParams(
  def: ShaderDef,
  params?: Record<string, ShaderParamValue>
): Record<string, ShaderParamValue> {
  const out: Record<string, ShaderParamValue> = {};
  for (const input of def.inputs ?? []) {
    const raw = params?.[input.name];
    if (input.kind === "number") {
      const n = typeof raw === "number" && Number.isFinite(raw) ? raw : input.default;
      out[input.name] = clamp(n, input.min, input.max);
    } else if (input.kind === "color") {
      out[input.name] = typeof raw === "string" && raw.trim() ? raw.trim() : input.default;
    } else if (input.kind === "point") {
      if (
        Array.isArray(raw) &&
        raw.length === 2 &&
        typeof raw[0] === "number" &&
        typeof raw[1] === "number" &&
        Number.isFinite(raw[0]) &&
        Number.isFinite(raw[1])
      ) {
        out[input.name] = [raw[0], raw[1]];
      } else {
        out[input.name] = [input.default[0], input.default[1]];
      }
    } else if (input.kind === "choice") {
      out[input.name] =
        typeof raw === "string" && input.options.includes(raw) ? raw : input.default;
    }
  }
  return out;
}

export function resolveShaderUniforms(
  def: ShaderDef,
  params?: Record<string, ShaderParamValue>
): Map<string, ResolvedShaderUniform> {
  const resolved = resolveShaderParams(def, params);
  const out = new Map<string, ResolvedShaderUniform>();
  for (const input of def.inputs ?? []) {
    const val = resolved[input.name];
    if (input.kind === "number") {
      out.set(input.name, { kind: "number", value: val as number });
    } else if (input.kind === "color") {
      out.set(input.name, { kind: "color", value: parseShaderColorRgba(val as string) });
    } else if (input.kind === "point") {
      out.set(input.name, { kind: "point", value: val as [number, number] });
    } else if (input.kind === "choice") {
      const idx = input.options.indexOf(val as string);
      out.set(input.name, { kind: "choice", value: idx >= 0 ? idx : 0 });
    }
  }
  return out;
}

export function shaderCacheKey(
  paint: ShaderPaint,
  def: ShaderDef,
  width: number,
  height: number,
  time: number
): string {
  const resolved = resolveShaderParams(def, paint.params);
  const parts: string[] = [
    def.id,
    hashShaderSource(def.source),
    `${width}x${height}`,
    String(paint.seed ?? 0),
    time.toFixed(3)
  ];
  for (const input of def.inputs ?? []) {
    const v = resolved[input.name];
    if (Array.isArray(v)) {
      parts.push(`${input.name}=${v[0].toFixed(3)},${v[1].toFixed(3)}`);
    } else if (typeof v === "number") {
      parts.push(`${input.name}=${v.toFixed(4)}`);
    } else {
      parts.push(`${input.name}=${String(v)}`);
    }
  }
  return parts.join("|");
}
