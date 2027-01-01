import type { CodeLanguage, CodePropDef } from "../dsl/types";

export const CODE_SOURCE_MAX_BYTES = 256 * 1024;
export const CODE_CHOICE_MAX = 32;
export const CODE_DEFAULT_WIDTH = 420;
export const CODE_DEFAULT_HEIGHT = 280;

export interface CodeCompileError {
  message: string;
  line?: number;
  column?: number;
}

export interface CodeCompileResult {
  js: string;
  css: string;
  props: CodePropDef[];
  bareImports: string[];
  error?: CodeCompileError;
  durationMs: number;
}

export interface CodeCompileRequest {
  lang: CodeLanguage;
  source: string;
  name?: string;
}

export interface CodeRuntimeError {
  elementId?: string;
  codeId: string;
  phase: "compile" | "runtime";
  message: string;
  line?: number;
  column?: number;
  stack?: string;
  timestamp: number;
}

export interface CodeHostStatePayload {
  id: string;
  props: Record<string, string | number | boolean>;
  tokens: Record<string, string | number>;
  assets?: Record<string, string>;
  theme: string;
  numberMode: string;
  size: { width: number; height: number };
}

export interface CodeErrorMessage {
  type: "fish:code-error";
  id?: string;
  codeId?: string;
  phase?: "compile" | "runtime";
  message: string;
  line?: number;
  column?: number;
  stack?: string;
}
