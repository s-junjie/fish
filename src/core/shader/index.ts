export {
  BUILTIN_SHADER_MAP,
  BUILTIN_SHADER_PREFIX,
  DEFAULT_SHADER_ID,
  SHADER_CHOICE_MAX,
  SHADER_PRESETS,
  SHADER_SOURCE_MAX_BYTES,
  getShaderDef,
  isBuiltinShaderId
} from "./presets";
export { SHADER_VERTEX_SOURCE, buildFragmentSource, type BuiltFragmentShader } from "./prelude";
export {
  hashShaderSource,
  parseShaderColorRgba,
  resolveShaderParams,
  resolveShaderUniforms,
  shaderCacheKey,
  type ResolvedShaderUniform
} from "./params";
export { DEFAULT_SHADER_FALLBACK_COLOR, shaderFallbackColor } from "./fallback";
