import {
  readQuotedString,
  readSelectorId,
  scanBlockBody,
  splitDeclarations
} from "./lexer";
import { buildPropsFromDeclarations } from "./values";
import type {
  AtRuleBlock,
  DslDeclaration,
  DslDiagnostic,
  DslDocument,
  DslPosition
} from "./types";

export function parseDeclarations(
  body: string,
  baseLine: number,
  blockId: string | undefined,
  diagnostics: DslDiagnostic[],
  allowOverride = false
): DslDeclaration[] {
  const items = splitDeclarations(body, baseLine);
  const out: DslDeclaration[] = [];
  for (const item of items) {
    let raw = item.text;
    let overrideTarget: string | undefined;
    if (allowOverride && raw.startsWith("override ")) {
      const rest = raw.slice("override ".length).trimStart();
      const q = readQuotedString(rest, 0);
      if (q) {
        overrideTarget = q.value;
        raw = rest.slice(q.end).trimStart();
      } else {
        const sel = readSelectorId(rest, 0, true);
        if (sel) {
          overrideTarget = sel.id;
          raw = rest.slice(sel.end).trimStart();
        } else {
          diagnostics.push({
            line: item.line,
            blockId,
            severity: "error",
            message: `override expects a quoted path or #id before property`,
            hint: `Use: override "label" content: "Save";`
          });
          continue;
        }
      }
      if (raw.startsWith("{")) {
        const scanned = scanBlockBody(raw, 0);
        if (!scanned.closed) {
          diagnostics.push({
            line: item.line,
            blockId,
            severity: "error",
            message: `unclosed "{" in override "${overrideTarget}" block`
          });
          continue;
        }
        const innerDecls = parseDeclarations(scanned.body, item.line, blockId, diagnostics, false);
        for (const d of innerDecls) {
          out.push({ ...d, overrideTarget });
        }
        continue;
      }
    }
    const colon = raw.indexOf(":");
    if (colon <= 0) {
      diagnostics.push({
        line: item.line,
        blockId,
        severity: "error",
        message: `expected "property: value" declaration, got "${raw.slice(0, 40)}"`,
        hint: `Terminate declarations with ";" or a newline; separate values with ":"`
      });
      continue;
    }
    const name = raw.slice(0, colon).trim();
    const value = raw.slice(colon + 1).trim();
    if (!name || value === "") {
      diagnostics.push({
        line: item.line,
        blockId,
        severity: "error",
        message: `incomplete declaration "${raw.slice(0, 40)}"`
      });
      continue;
    }
    out.push({ name, value, line: item.line, ...(overrideTarget ? { overrideTarget } : {}) });
  }
  return out;
}

export function parseHeaderTail(
  tail: string,
  line: number,
  blockId: string,
  diagnostics: DslDiagnostic[],
  opts?: { allowToPage?: boolean }
): {
  name?: string;
  parentId?: string;
  index?: number;
  position?: DslPosition;
  toPage?: string;
} {
  let rest = tail.trim();
  let name: string | undefined;
  let parentId: string | undefined;
  let index: number | undefined;
  let position: DslPosition | undefined;
  let toPage: string | undefined;

  while (rest.length > 0) {
    if (rest[0] === '"' || rest[0] === "'") {
      const q = readQuotedString(rest, 0);
      if (!q) {
        diagnostics.push({
          line,
          blockId,
          severity: "error",
          message: `unterminated layer name string in header "${tail.slice(0, 40)}"`
        });
        break;
      }
      name = q.value;
      rest = rest.slice(q.end).trimStart();
      continue;
    }
    if (opts?.allowToPage && /^to(?:\s|$)/i.test(rest)) {
      const after = rest.slice(2).trimStart();
      if (after[0] === '"' || after[0] === "'") {
        const q = readQuotedString(after, 0);
        if (!q || !q.value.trim()) {
          diagnostics.push({
            line,
            blockId,
            severity: "error",
            message: `expected page name after "to"`,
            hint: `Use: to "Page 1" or to #page_id`
          });
          break;
        }
        toPage = q.value.trim();
        rest = after.slice(q.end).trimStart();
        continue;
      }
      const sel = readSelectorId(after, 0, true);
      if (sel) {
        toPage = sel.id;
        rest = after.slice(sel.end).trimStart();
        continue;
      }
      diagnostics.push({
        line,
        blockId,
        severity: "error",
        message: `expected "Page Name" or #page_id after "to"`,
        hint: `Use: to "Page 1" or to #page_id`
      });
      break;
    }
    if (/^in(?:\s|$)/.test(rest)) {
      const after = rest.slice(2).trimStart();
      const sel = readSelectorId(after, 0, true);
      if (!sel) {
        diagnostics.push({
          line,
          blockId,
          severity: "error",
          message: `expected #parent selector after "in" in header`,
          hint: `Use: #${blockId} frame "Name" in #parent { ... }`
        });
        break;
      }
      parentId = sel.id;
      rest = after.slice(sel.end).trimStart();
      continue;
    }
    if (/^at(?:\s|$)/.test(rest)) {
      const after = rest.slice(2).trimStart();
      const coord = /^\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/.exec(after);
      if (coord) {
        position = { kind: "at", x: Number(coord[1]), y: Number(coord[2]) };
        rest = after.slice(coord[0].length).trimStart();
        continue;
      }
      const idxMatch = /^(\d+)(?=\s|$)/.exec(after);
      if (idxMatch) {
        index = Number(idxMatch[1]);
        rest = after.slice(idxMatch[0].length).trimStart();
        continue;
      }
      diagnostics.push({
        line,
        blockId,
        severity: "error",
        message: `invalid "at" clause "${after.slice(0, 24)}" in header`,
        hint: `Use "at (x, y)" for coordinates or "at N" for child index`
      });
      break;
    }
    if (/^side-by-side(?=\s|$)/.test(rest)) {
      position = { kind: "side-by-side" };
      rest = rest.slice("side-by-side".length).trimStart();
      continue;
    }
    const token = rest.split(/\s+/, 1)[0];
    diagnostics.push({
      line,
      blockId,
      severity: "error",
      message: `unexpected header token "${token}"`,
      hint: opts?.allowToPage
        ? `Header accepts to "Page", in #parent, at N, at (x, y), or side-by-side`
        : `Header accepts "Name", in #parent, at N, at (x, y), or side-by-side`
    });
    break;
  }

  return { name, parentId, index, position, ...(toPage ? { toPage } : {}) };
}

export function readStatementHeader(text: string, pos: number): {
  header: string;
  term: "{" | ";" | "\n" | "eof";
  end: number;
} {
  let i = pos;
  let quote: string | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    if (parenDepth === 0 && bracketDepth === 0) {
      if (ch === "{") return { header: text.slice(pos, i).trim(), term: "{", end: i };
      if (ch === ";") return { header: text.slice(pos, i).trim(), term: ";", end: i + 1 };
      if (ch === "\n") {
        const headSoFar = text.slice(pos, i).trim();
        return { header: headSoFar, term: "\n", end: i + 1 };
      }
    }
    i += 1;
  }
  return { header: text.slice(pos).trim(), term: "eof", end: text.length };
}

export function readJsonArrayAt(text: string, start: number): { raw: string; end: number } | null {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) return { raw: text.slice(start, i + 1), end: i + 1 };
    }
  }
  return null;
}

export function parseWrapHeader(rest: string): {
  mode?: "flex" | "grid";
  params: Record<string, unknown>;
  targetText: string;
} {
  let r = rest.trim();
  const m = /^(flex|grid)\b/i.exec(r);
  if (!m) return { params: {}, targetText: r };
  const mode = m[1].toLowerCase() as "flex" | "grid";
  r = r.slice(m[0].length).trimStart();
  const params: Record<string, unknown> = {};
  while (r) {
    const kv = /^([a-zA-Z-]+)=(?:"([^"]*)"|'([^']*)'|([^\s]+))\s*/.exec(r);
    if (!kv) break;
    const rawKey = kv[1];
    const key = rawKey === "border-radius" ? "borderRadius" : rawKey;
    const raw = kv[2] ?? kv[3] ?? kv[4] ?? "";
    if (key === "gap" || key === "padding" || key === "columns" || key === "borderRadius") {
      const n = /^(-?\d+(?:\.\d+)?)(?:px)?$/i.exec(raw);
      params[key] = n ? Number(n[1]) : raw;
    } else {
      params[key] = raw;
    }
    r = r.slice(kv[0].length).trimStart();
  }
  return { mode, params, targetText: r };
}

export function parseRepeatAtRule(
  rest: string,
  line: number,
  body: string | null,
  page: string | undefined,
  diagnostics: DslDiagnostic[],
  parseInnerDsl: (source: string, initialPage?: string) => DslDocument
): Extract<AtRuleBlock, { kind: "repeat" }> | null {
  let r = rest.trim();
  let count: number | undefined;
  let over: unknown[] | undefined;
  let as = "item";
  let parentId: string | undefined;
  while (r) {
    if (r.startsWith("in ")) {
      const after = r.slice(3).trimStart();
      const sel = readSelectorId(after, 0, true);
      if (!sel) break;
      parentId = sel.id;
      r = after.slice(sel.end).trimStart();
      continue;
    }
    if (r.startsWith("as ") || r.startsWith("as=")) {
      const m = /^as[=\s]+([A-Za-z_][A-Za-z0-9_]*)\s*/.exec(r);
      if (!m) break;
      as = m[1];
      r = r.slice(m[0].length);
      continue;
    }
    if (r.startsWith("count=")) {
      const m = /^count=(\d+)\s*/.exec(r);
      if (!m) break;
      count = Number(m[1]);
      r = r.slice(m[0].length);
      continue;
    }
    if (r.startsWith("over=")) {
      const after = r.slice(5).trimStart();
      if (after[0] !== "[") break;
      const arr = readJsonArrayAt(after, 0);
      if (!arr) break;
      try {
        const parsedOver = JSON.parse(arr.raw);
        if (Array.isArray(parsedOver)) over = parsedOver;
      } catch {
        diagnostics.push({ line, severity: "error", message: "@repeat over=[...] must be valid JSON" });
        return null;
      }
      r = after.slice(arr.end).trimStart();
      continue;
    }
    break;
  }
  if ((count === undefined) === (over === undefined)) {
    diagnostics.push({
      line,
      severity: "error",
      message: "@repeat requires exactly one of count=N or over=[...]"
    });
    return null;
  }
  if (!body) {
    diagnostics.push({
      line,
      severity: "error",
      message: "@repeat requires a { ... } body with one template block",
      hint: '@repeat count=3 as=item in #list { #item_$i frame "Item $i" { width: fill; height: 44px; } }'
    });
    return null;
  }
  const inner = parseInnerDsl(body, page);
  for (const diag of inner.diagnostics) {
    diagnostics.push({ ...diag, line: diag.line + line - 1 });
  }
  const nodes = inner.statements.filter((stmt) => stmt.kind === "node");
  if (nodes.length !== 1) {
    if (!inner.diagnostics.some((d) => d.severity === "error")) {
      diagnostics.push({
        line,
        severity: "error",
        message: "@repeat body must contain exactly one node block",
        hint: "Use one flat node template per @repeat statement; emit separate @repeat blocks for other node types"
      });
    }
    return null;
  }
  const node = nodes[0] as Extract<(typeof inner.statements)[number], { kind: "node" }>;
  const builtDiagnostics: DslDiagnostic[] = [];
  const built = buildPropsFromDeclarations(node.declarations, builtDiagnostics, node.id);
  for (const diag of builtDiagnostics) {
    diagnostics.push({ ...diag, line: diag.line + line - 1 });
  }
  if (built.childrenIds.length > 0) {
    diagnostics.push({
      line,
      blockId: node.id,
      severity: "error",
      message: "@repeat template cannot declare children",
      hint: "Remove children from the template and parent the repeated items with @repeat's in #parent clause"
    });
    return null;
  }
  return {
    kind: "repeat",
    id: node.id,
    template: { id: node.id, type: node.type, ...(node.name ? { name: node.name } : {}), ...built.props },
    ...(count !== undefined ? { count } : {}),
    ...(over !== undefined ? { over } : {}),
    as,
    ...(parentId ? { parentId } : {}),
    page,
    line
  };
}
