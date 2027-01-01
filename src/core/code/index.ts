import type { CodeCompileRequest, CodeCompileResult } from "./types";
import { transpileTsxToJs } from "./compiler";
import {
  extractBareImports,
  extractDefineProperties,
  extractExternalHtmlResources,
  extractHtmlProps,
  extractHtmlTitle,
  extractUrlImports
} from "./props-extract";
import { generateTailwindCss } from "./tailwind-gen";

export * from "./types";
export * from "./tokens-bridge";
export * from "./props-extract";
export * from "./presets";
export { buildCodeSrcdoc } from "./runtime-shim";
export { generateTailwindCss } from "./tailwind-gen";
export { transpileTsxToJs } from "./compiler";
export { extractHtmlTitle };

export function compileCodeModule(req: CodeCompileRequest): CodeCompileResult {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const elapsed = () => {
    const end = typeof performance !== "undefined" ? performance.now() : Date.now();
    return Math.round((end - start) * 100) / 100;
  };

  if (req.lang === "html") {
    return {
      js: "",
      css: "",
      props: extractHtmlProps(req.source),
      bareImports: extractExternalHtmlResources(req.source),
      durationMs: elapsed()
    };
  }

  const props = extractDefineProperties(req.source);
  const bareImports = [...new Set([...extractBareImports(req.source), ...extractUrlImports(req.source)])];
  const transpiled = transpileTsxToJs(req.source);
  if (transpiled.error) {
    return {
      js: "",
      css: "",
      props,
      bareImports,
      error: transpiled.error,
      durationMs: elapsed()
    };
  }

  if (bareImports.length === 0) {
    try {
      new Function("window", transpiled.js);
    } catch (err) {
      return {
        js: "",
        css: "",
        props,
        bareImports,
        error: {
          message: `Compiled JS syntax error: ${err instanceof Error ? err.message : String(err)}`
        },
        durationMs: elapsed()
      };
    }
  }

  const css = generateTailwindCss(req.source);
  return {
    js: transpiled.js,
    css,
    props,
    bareImports,
    durationMs: elapsed()
  };
}
