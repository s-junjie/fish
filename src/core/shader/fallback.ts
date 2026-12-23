import type { ShaderDef, ShaderPaint } from "../dsl/types";
import { getShaderDef } from "./presets";

export const DEFAULT_SHADER_FALLBACK_COLOR = "#6366F1";

export function shaderFallbackColor(
  paint: ShaderPaint,
  docShaders?: readonly ShaderDef[]
): string {
  const def = getShaderDef(paint.shader, docShaders);
  if (def?.inputs) {
    for (const input of def.inputs) {
      if (input.kind !== "color") continue;
      const override = paint.params?.[input.name];
      if (typeof override === "string" && override.trim()) return override.trim();
      if (input.default) return input.default;
    }
  }
  if (paint.params) {
    for (const val of Object.values(paint.params)) {
      if (typeof val === "string" && val.startsWith("#")) return val;
    }
  }
  return DEFAULT_SHADER_FALLBACK_COLOR;
}
