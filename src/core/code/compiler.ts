import type { CodeCompileError } from "./types";
import { BUILTIN_CODE_IMPORTS } from "./props-extract";
import {
  maskStringsAndComments,
  stripFunctionAndArrowAnnotations,
  stripTsDeclarations,
  stripTypeAnnotationsInJs,
  unmaskStringsAndComments
} from "./ts-strip";
import { transformJsx } from "./jsx-transform";

export interface TranspileOutput {
  js: string;
  error?: CodeCompileError;
}

function rewriteModules(src: string): string {
  let out = src;
  let extIdx = 0;
  out = out.replace(
    /^\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?\s*$/gm,
    (full, clause: string, spec: string) => {
      const isBuiltin = BUILTIN_CODE_IMPORTS.has(spec);
      const modRef = isBuiltin
        ? `window.__FISH_MODULES__[${JSON.stringify(spec)}]`
        : `__fishExt_${extIdx++}`;
      const prefix = isBuiltin ? "" : `import * as ${modRef} from ${JSON.stringify(spec)};\n`;
      const trimmed = clause.trim();
      if (trimmed.startsWith("{")) {
        const mapped = trimmed
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s && !/^type\s+/.test(s))
          .map((s) => {
            const parts = s.split(/\s+as\s+/);
            return parts.length === 2 ? `${parts[0].trim()}: ${parts[1].trim()}` : parts[0].trim();
          })
          .join(", ");
        if (!mapped) return isBuiltin ? "" : `import ${JSON.stringify(spec)};`;
        return `${prefix}const { ${mapped} } = ${modRef};`;
      }
      if (trimmed.startsWith("* as ")) {
        const name = trimmed.slice(5).trim();
        return `${prefix}const ${name} = ${modRef};`;
      }
      const mix = /^([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*\{([\s\S]*)\}$/.exec(trimmed);
      if (mix) {
        const defName = mix[1];
        const mapped = mix[2]
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s && !/^type\s+/.test(s))
          .map((s) => {
            const parts = s.split(/\s+as\s+/);
            return parts.length === 2 ? `${parts[0].trim()}: ${parts[1].trim()}` : parts[0].trim();
          })
          .join(", ");
        if (!mapped) return `${prefix}const ${defName} = ${modRef}.default || ${modRef};`;
        return `${prefix}const ${defName} = ${modRef}.default || ${modRef};\nconst { ${mapped} } = ${modRef};`;
      }
      if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(trimmed)) {
        return `${prefix}const ${trimmed} = ${modRef}.default || ${modRef};`;
      }
      return full;
    }
  );
  out = out.replace(/^\s*import\s+["']([^"']+)["'];?\s*$/gm, (_, spec: string) =>
    BUILTIN_CODE_IMPORTS.has(spec) ? "" : `import ${JSON.stringify(spec)};`
  );
  let defaultExportName: string | null = null;
  out = out.replace(
    /^\s*export\s+default\s+(async\s+)?(function|class)(?:\s+([A-Za-z_$][A-Za-z0-9_$]*))?/gm,
    (_, asyncKw: string | undefined, kind: string, name?: string) => {
      const fnName = name || "__FishDefaultExport__";
      defaultExportName = fnName;
      return `${asyncKw ?? ""}${kind} ${fnName}`;
    }
  );
  if (defaultExportName) {
    out += `\nconst __FISH_DEFAULT__ = ${defaultExportName};\n`;
  } else {
    out = out.replace(/^\s*export\s+default\s+/gm, "const __FISH_DEFAULT__ = ");
  }
  out = out.replace(/^\s*export\s+(?=(?:const|let|var|function|class|async\s+function)\b)/gm, "");
  out = out.replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, "");
  return out;
}

export function transpileTsxToJs(source: string): TranspileOutput {
  try {
    const declStripped = stripTsDeclarations(source);
    const { masked, tokens } = maskStringsAndComments(declStripped);
    const stripped = stripFunctionAndArrowAnnotations(stripTypeAnnotationsInJs(masked));
    const noTypes = unmaskStringsAndComments(stripped, tokens);
    const jsxOut = transformJsx(noTypes);
    if (jsxOut.error) return jsxOut;
    const rewritten = rewriteModules(jsxOut.js);
    const wrapped =
      `const __FISH_H__ = window.__FISH_H__;\n` +
      `const __FISH_FRAG__ = window.__FISH_FRAG__;\n` +
      `${rewritten}\n` +
      `window.__FISH_MOUNT__(typeof __FISH_DEFAULT__ !== "undefined" ? __FISH_DEFAULT__ : null);\n`;
    return { js: wrapped };
  } catch (err) {
    return {
      js: "",
      error: { message: err instanceof Error ? err.message : String(err) }
    };
  }
}
