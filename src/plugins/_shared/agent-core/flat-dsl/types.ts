export type DslSeverity = "error" | "warning" | "info";

export interface DslDiagnostic {
  line: number;
  blockId?: string;
  severity: DslSeverity;
  message: string;
  hint?: string;
}

export interface DslDeclaration {
  name: string;
  value: string;
  line: number;
  overrideTarget?: string;
}

export interface PageDirective {
  kind: "page";
  page: string;
  line: number;
}

export interface TokenBlock {
  kind: "tokens";
  mode?: string;
  declarations: DslDeclaration[];
  line: number;
}

export type DslPosition =
  | { kind: "side-by-side" }
  | { kind: "at"; x: number; y: number };

export interface NodeBlock {
  kind: "node";
  id: string;
  type: string;
  name?: string;
  parentId?: string;
  index?: number;
  position?: DslPosition;
  page?: string;
  declarations: DslDeclaration[];
  line: number;
}

export interface PatchBlock {
  kind: "patch";
  ids: string[];
  page?: string;
  declarations: DslDeclaration[];
  line: number;
}

export type AtRuleBlock =
  | { kind: "add-page"; name: string; id?: string; line: number }
  | { kind: "remove-page"; page?: string; id?: string; force?: boolean; line: number }
  | { kind: "ops"; ops: Array<Record<string, unknown>>; page?: string; line: number }
  | { kind: "reset"; id: string; page?: string; line: number }
  | { kind: "detach"; id: string; page?: string; line: number }
  | { kind: "add-variant"; id: string; property: string; page?: string; line: number }
  | { kind: "replace"; id: string; type: string; name?: string; parentId?: string; index?: number; position?: DslPosition; declarations: DslDeclaration[]; page?: string; line: number }
  | { kind: "wrap"; intent: "wrap-in-stack" | "wrap-in-grid"; targetIds: string[]; params: Record<string, unknown>; page?: string; line: number }
  | {
      kind: "repeat";
      id: string;
      template: Record<string, unknown>;
      count?: number;
      over?: unknown[];
      as: string;
      parentId?: string;
      page?: string;
      line: number;
    }
  | { kind: "remove"; ids: string[]; page?: string; line: number }
  | { kind: "move"; id: string; parentId?: string; index?: number; page?: string; line: number }
  | { kind: "duplicate"; id: string; count: number; parentId?: string; index?: number; page?: string; line: number }
  | { kind: "component"; id: string; page?: string; line: number }
  | { kind: "extract"; sourceId: string; masterId: string; toPage?: string; page?: string; line: number }
  | { kind: "swap"; targetId: string; newId?: string; componentId: string; declarations: DslDeclaration[]; page?: string; line: number }
  | { kind: "variant"; id: string; property: string; value: string; page?: string; line: number }
  | { kind: "boolean"; operation: string; id: string; name?: string; sources: string[]; page?: string; line: number }
  | {
      kind: "instance";
      id: string;
      componentId: string;
      parentId?: string;
      index?: number;
      position?: DslPosition;
      declarations: DslDeclaration[];
      page?: string;
      line: number;
    };

export type DslStatement = PageDirective | TokenBlock | NodeBlock | PatchBlock | AtRuleBlock;

export interface DslDocument {
  statements: DslStatement[];
  diagnostics: DslDiagnostic[];
}

export interface CompiledBlock {
  blockId: string;
  kind: DslStatement["kind"];
  page?: string;
  line: number;
  ops: Array<Record<string, unknown>>;
  createsIds: string[];
  dependsOnIds: string[];
}

export type DeclaredParentMap = Map<string, Map<string, { parentId: string; index: number }>>;

export interface CompileFlatDslResult {
  blocks: CompiledBlock[];
  diagnostics: DslDiagnostic[];
  pageScope?: string;
  declaredParents?: DeclaredParentMap;
}

export interface PrintFlatDslOptions {
  page?: string;
  includeTokens?: boolean;
  maxNodes?: number;
  maxDepth?: number;
}

export const NODE_BLOCK_TYPES = new Set([
  "frame",
  "text",
  "rect",
  "ellipse",
  "polygon",
  "star",
  "path",
  "line",
  "arrow",
  "icon",
  "photo",
  "video",
  "html",
  "component",
  "instance",
  "boolean"
]);

export const SAFE_ID_RE = /^[A-Za-z0-9_$:-]+$/;

export function formatSelectorId(id: string): string {
  return SAFE_ID_RE.test(id) ? `#${id}` : `#"${id.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
