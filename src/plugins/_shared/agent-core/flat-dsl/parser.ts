import {
  lineAt,
  parseSelectorToken,
  readQuotedString,
  readSelectorId,
  scanBlockBody,
  skipWhitespace,
  splitCommaListOutsideQuotes,
  splitDeclarations,
  stripDslComments,
  unquote
} from "./lexer";
import { buildPropsFromDeclarations } from "./values";
import {
  NODE_BLOCK_TYPES,
  type AtRuleBlock,
  type DslDeclaration,
  type DslDiagnostic,
  type DslDocument,
  type DslPosition,
  type DslStatement
} from "./types";
import { FLAT_DSL_AT_RULES } from "./grammar";

const RESERVED_AT_RULES = new Set<string>(FLAT_DSL_AT_RULES);

function parseDeclarations(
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

function parseHeaderTail(
  tail: string,
  line: number,
  blockId: string,
  diagnostics: DslDiagnostic[]
): {
  name?: string;
  parentId?: string;
  index?: number;
  position?: DslPosition;
} {
  let rest = tail.trim();
  let name: string | undefined;
  let parentId: string | undefined;
  let index: number | undefined;
  let position: DslPosition | undefined;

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
      hint: `Header accepts "Name", in #parent, at N, at (x, y), or side-by-side`
    });
    break;
  }

  return { name, parentId, index, position };
}

function readStatementHeader(text: string, pos: number): {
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
        if (headSoFar.toLowerCase() === "@ops") {
          const nextPos = skipWhitespace(text, i + 1);
          if (text[nextPos] === "[") {
            i = nextPos - 1;
            continue;
          }
        }
        return { header: headSoFar, term: "\n", end: i + 1 };
      }
    }
    i += 1;
  }
  return { header: text.slice(pos).trim(), term: "eof", end: text.length };
}


function readJsonArrayAt(text: string, start: number): { raw: string; end: number } | null {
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

function parseWrapHeader(rest: string): {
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

function parseAtRuleStatement(
  header: string,
  line: number,
  body: string | null,
  page: string | undefined,
  diagnostics: DslDiagnostic[]
): AtRuleBlock | { kind: "page"; page: string; line: number } | null {
  const m = /^@([A-Za-z-]+)\s*([\s\S]*)$/.exec(header);
  if (!m) return null;
  const keyword = m[1].toLowerCase();
  const rest = m[2].trim();

  if (keyword === "add-page") {
    let nameRaw = rest;
    let idText = "";
    const asMatch = /\s+as\s+/i.exec(rest);
    if (asMatch) {
      nameRaw = rest.slice(0, asMatch.index).trim();
      idText = rest.slice(asMatch.index + asMatch[0].length).trim();
    }
    let name = "";
    if (nameRaw.startsWith('"') || nameRaw.startsWith("'")) {
      const q = readQuotedString(nameRaw, 0);
      if (q) name = q.value;
    } else {
      name = unquote(nameRaw.trim());
    }
    let id: string | undefined;
    if (idText) {
      const sel = readSelectorId(idText, 0, true);
      if (sel) id = sel.id;
      else diagnostics.push({ line, severity: "error", message: `@add-page "as" expects a #page_id` });
    }
    if (!name && !id) {
      diagnostics.push({ line, severity: "error", message: `@add-page requires a page name`, hint: `Use: @add-page "Components";` });
      return null;
    }
    return { kind: "add-page", name: name || id!, ...(id ? { id } : {}), line };
  }

  if (keyword === "remove-page") {
    let id: string | undefined;
    let pageRef: string | undefined;
    let afterTarget = "";
    if (rest.startsWith("#")) {
      const sel = readSelectorId(rest, 0, true);
      if (sel) {
        id = sel.id;
        afterTarget = rest.slice(sel.end).trim();
      }
    } else if (rest.startsWith('"') || rest.startsWith("'")) {
      const q = readQuotedString(rest, 0);
      if (q) {
        pageRef = q.value.trim();
        afterTarget = rest.slice(q.end).trim();
      }
    } else {
      const forceTail = /^([\s\S]+?)\s+(force)$/i.exec(rest);
      const rawTarget = forceTail ? forceTail[1].trim() : rest.trim();
      afterTarget = forceTail ? forceTail[2] : "";
      if (rawTarget) pageRef = unquote(rawTarget);
    }
    let force = false;
    if (afterTarget) {
      if (/^force$/i.test(afterTarget)) force = true;
      else {
        diagnostics.push({
          line,
          severity: "error",
          message: `unexpected @remove-page clause "${afterTarget.slice(0, 24)}"`,
          hint: `Use: @remove-page "Page Name" [force]; or @remove-page #page_id [force];`
        });
        return null;
      }
    }
    if (!id && !pageRef) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@remove-page requires a page name or #page_id`,
        hint: `Use: @remove-page "Scratch";`
      });
      return null;
    }
    return {
      kind: "remove-page",
      ...(id ? { id } : {}),
      ...(pageRef ? { page: pageRef } : {}),
      ...(force ? { force: true } : {}),
      line
    };
  }

  if (keyword === "page") {
    const target = unquote(rest);
    if (!target) {
      diagnostics.push({ line, severity: "error", message: `@page requires a page id or name` });
      return null;
    }
    return { kind: "page", page: target, line };
  }

  if (keyword === "remove") {
    const ids = splitCommaListOutsideQuotes(rest)
      .map(parseSelectorToken)
      .filter((v): v is string => Boolean(v));
    if (ids.length === 0) {
      diagnostics.push({ line, severity: "error", message: `@remove requires one or more #id targets` });
      return null;
    }
    return { kind: "remove", ids, page, line };
  }

  if (keyword === "move") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: `@move requires a target #id` });
      return null;
    }
    const tail = parseHeaderTail(rest.slice(sel.end), line, sel.id, diagnostics);
    return { kind: "move", id: sel.id, parentId: tail.parentId, index: tail.index, page, line };
  }

  if (keyword === "duplicate") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: `@duplicate requires a target #id` });
      return null;
    }
    let after = rest.slice(sel.end).trimStart();
    let count = 1;
    const countMatch = /^x\s*(\d+)\b/i.exec(after);
    if (countMatch) {
      count = Math.max(1, Number(countMatch[1]));
      after = after.slice(countMatch[0].length).trimStart();
    }
    const tail = parseHeaderTail(after, line, sel.id, diagnostics);
    return { kind: "duplicate", id: sel.id, count, parentId: tail.parentId, index: tail.index, page, line };
  }

  if (keyword === "component") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: `@component requires a target #id` });
      return null;
    }
    return { kind: "component", id: sel.id, page, line };
  }

  if (keyword === "extract") {
    const srcSel = readSelectorId(rest, 0, true);
    if (!srcSel) {
      diagnostics.push({ line, severity: "error", message: `@extract requires a source #id`, hint: `Use: @extract #source as #master [to "Components"];` });
      return null;
    }
    const asMatch = /^\s*as\s+([\s\S]+)$/i.exec(rest.slice(srcSel.end));
    if (!asMatch) {
      diagnostics.push({ line, blockId: srcSel.id, severity: "error", message: `@extract requires "as #master"`, hint: `Use: @extract #source as #master [to "Components"];` });
      return null;
    }
    const masterSel = readSelectorId(asMatch[1], 0, true);
    if (!masterSel) {
      diagnostics.push({ line, blockId: srcSel.id, severity: "error", message: `@extract requires a valid master #id after "as"` });
      return null;
    }
    let toPage: string | undefined;
    const afterMaster = asMatch[1].slice(masterSel.end).trimStart();
    if (afterMaster) {
      const toMatch = /^to\s+([\s\S]+)$/i.exec(afterMaster);
      if (!toMatch) {
        diagnostics.push({ line, blockId: masterSel.id, severity: "error", message: `unexpected @extract clause "${afterMaster.slice(0, 24)}"`, hint: `Use: @extract #source as #master [to "Components"];` });
        return null;
      }
      const rawPage = toMatch[1].trim();
      const q = readQuotedString(rawPage, 0);
      toPage = q ? q.value : unquote(rawPage);
      if (!toPage) {
        diagnostics.push({ line, blockId: masterSel.id, severity: "error", message: `@extract "to" requires a page name` });
        return null;
      }
    }
    return { kind: "extract", sourceId: srcSel.id, masterId: masterSel.id, ...(toPage ? { toPage } : {}), page, line };
  }

  if (keyword === "swap") {
    const oldSel = readSelectorId(rest, 0, true);
    if (!oldSel) {
      diagnostics.push({ line, severity: "error", message: `@swap requires a target #id`, hint: `Use: @swap #old [with #new] of #master { ... }` });
      return null;
    }
    let after = rest.slice(oldSel.end).trimStart();
    let newId: string | undefined;
    const withMatch = /^with\s+([\s\S]+)$/i.exec(after);
    if (withMatch) {
      const newSel = readSelectorId(withMatch[1], 0, true);
      if (!newSel) {
        diagnostics.push({ line, blockId: oldSel.id, severity: "error", message: `@swap "with" requires a #new id` });
        return null;
      }
      newId = newSel.id;
      after = withMatch[1].slice(newSel.end).trimStart();
    }
    const ofMatch = /^of\s+([\s\S]+)$/i.exec(after);
    if (!ofMatch) {
      diagnostics.push({ line, blockId: oldSel.id, severity: "error", message: `@swap requires "of #master"`, hint: `Use: @swap #old [with #new] of #master { ... }` });
      return null;
    }
    const compSel = readSelectorId(ofMatch[1], 0, true);
    if (!compSel) {
      diagnostics.push({ line, blockId: oldSel.id, severity: "error", message: `@swap requires a valid component #id after "of"` });
      return null;
    }
    const declarations = body ? parseDeclarations(body, line, newId ?? oldSel.id, diagnostics, true) : [];
    return { kind: "swap", targetId: oldSel.id, ...(newId ? { newId } : {}), componentId: compSel.id, declarations, page, line };
  }

  if (keyword === "variant") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: `@variant requires a target #id` });
      return null;
    }
    const kv = /^\s*([^=\s]+)\s*=\s*(.+)$/.exec(rest.slice(sel.end));
    if (!kv) {
      diagnostics.push({
        line,
        blockId: sel.id,
        severity: "error",
        message: `@variant requires Property=Value`,
        hint: `Use: @variant #btn_primary State=Default;`
      });
      return null;
    }
    return { kind: "variant", id: sel.id, property: kv[1].trim(), value: unquote(kv[2]), page, line };
  }

  if (keyword === "boolean") {
    const opMatch = /^(union|subtract|intersect|exclude)\s+([\s\S]+)$/i.exec(rest);
    if (!opMatch) {
      diagnostics.push({ line, severity: "error", message: `@boolean requires union|subtract|intersect|exclude` });
      return null;
    }
    const operation = opMatch[1].toLowerCase();
    const afterOp = opMatch[2].trimStart();
    const idSel = readSelectorId(afterOp, 0, true);
    if (!idSel) {
      diagnostics.push({ line, severity: "error", message: `@boolean requires a result #id` });
      return null;
    }
    let afterId = afterOp.slice(idSel.end).trimStart();
    let name: string | undefined;
    if (afterId[0] === '"' || afterId[0] === "'") {
      const q = readQuotedString(afterId, 0);
      if (q) {
        name = q.value;
        afterId = afterId.slice(q.end).trimStart();
      }
    }
    const fromMatch = /^from\s+([\s\S]+)$/i.exec(afterId);
    const sources = fromMatch
      ? splitCommaListOutsideQuotes(fromMatch[1]).map(parseSelectorToken).filter((v): v is string => Boolean(v))
      : [];
    if (sources.length < 2) {
      diagnostics.push({ line, blockId: idSel.id, severity: "error", message: `@boolean requires "from #a, #b"` });
      return null;
    }
    return { kind: "boolean", operation, id: idSel.id, name, sources, page, line };
  }

  if (keyword === "instance") {
    const idSel = readSelectorId(rest, 0, true);
    if (!idSel) {
      diagnostics.push({ line, severity: "error", message: `@instance requires an instance #id` });
      return null;
    }
    const ofMatch = /^\s*of\s+([\s\S]+)$/.exec(rest.slice(idSel.end));
    if (!ofMatch) {
      diagnostics.push({ line, blockId: idSel.id, severity: "error", message: `@instance requires "of #componentId"` });
      return null;
    }
    const compSel = readSelectorId(ofMatch[1], 0, true);
    if (!compSel) {
      diagnostics.push({ line, blockId: idSel.id, severity: "error", message: `@instance requires a valid component #id after "of"` });
      return null;
    }
    const tail = parseHeaderTail(ofMatch[1].slice(compSel.end), line, idSel.id, diagnostics);
    const declarations = body ? parseDeclarations(body, line, idSel.id, diagnostics, true) : [];
    return {
      kind: "instance",
      id: idSel.id,
      componentId: compSel.id,
      parentId: tail.parentId,
      index: tail.index,
      position: tail.position,
      declarations,
      page,
      line
    };
  }

  if (keyword === "reset" || keyword === "detach") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: `@${keyword} requires a target #id` });
      return null;
    }
    return { kind: keyword, id: sel.id, page, line };
  }

  if (keyword === "add-variant") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: "@add-variant requires a target #id" });
      return null;
    }
    const propMatch = /^\s*([^\s;]+)/.exec(rest.slice(sel.end));
    if (!propMatch) {
      diagnostics.push({
        line,
        blockId: sel.id,
        severity: "error",
        message: "@add-variant requires a property name",
        hint: "Use: @add-variant #variant Property;"
      });
      return null;
    }
    return { kind: "add-variant", id: sel.id, property: propMatch[1], page, line };
  }

  if (keyword === "replace") {
    const sel = readSelectorId(rest, 0, true);
    if (!sel) {
      diagnostics.push({ line, severity: "error", message: "@replace requires a target #id" });
      return null;
    }
    const after = rest.slice(sel.end).trimStart();
    const typeMatch = /^([A-Za-z]+)\b([\s\S]*)$/.exec(after);
    const candidateType = typeMatch?.[1].toLowerCase() ?? "";
    if (!NODE_BLOCK_TYPES.has(candidateType)) {
      diagnostics.push({
        line,
        blockId: sel.id,
        severity: "error",
        message: `@replace requires an element type (got "${candidateType || after}")`,
        hint: `Use: @replace #id frame "Name" { ... } — valid types: ${[...NODE_BLOCK_TYPES].join(" | ")}`
      });
      return null;
    }
    const tail = parseHeaderTail(typeMatch?.[2] ?? "", line, sel.id, diagnostics);
    const declarations = body ? parseDeclarations(body, line, sel.id, diagnostics) : [];
    return {
      kind: "replace",
      id: sel.id,
      type: candidateType,
      name: tail.name,
      ...(tail.parentId ? { parentId: tail.parentId } : {}),
      ...(tail.index !== undefined ? { index: tail.index } : {}),
      ...(tail.position ? { position: tail.position } : {}),
      declarations,
      page,
      line
    };
  }

  if (keyword === "wrap") {
    const parsed = parseWrapHeader(rest);
    if (!parsed.mode) {
      diagnostics.push({
        line,
        severity: "error",
        message: "@wrap requires `flex` or `grid` after @wrap",
        hint: "Use: @wrap flex direction=row gap=12 padding=16 #a, #b;"
      });
      return null;
    }
    const targetIds = splitCommaListOutsideQuotes(parsed.targetText)
      .map(parseSelectorToken)
      .filter((v): v is string => Boolean(v));
    if (targetIds.length === 0) {
      diagnostics.push({ line, severity: "error", message: "@wrap requires one or more target #ids" });
      return null;
    }
    return {
      kind: "wrap",
      intent: parsed.mode === "grid" ? "wrap-in-grid" : "wrap-in-stack",
      targetIds,
      params: parsed.params,
      page,
      line
    };
  }

  if (keyword === "repeat") {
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
    const inner = parseFlatDsl(body, page);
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
          hint: "For multi-node or nested templates use @ops [ ... ] with a repeat op"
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
        hint: "Use @ops [ ... ] with a repeat op for nested templates"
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

  if (keyword === "ops") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rest);
    } catch {
      diagnostics.push({
        line,
        severity: "error",
        message: "@ops requires a valid JSON array of op objects",
        hint: '@ops [{"op":"insert-html","parentId":"screen","html":"<div>...</div>"}];'
      });
      return null;
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry))) {
      diagnostics.push({
        line,
        severity: "error",
        message: "@ops requires a non-empty JSON array of op objects"
      });
      return null;
    }
    return { kind: "ops", ops: parsed as Array<Record<string, unknown>>, page, line };
  }

  return null;
}

export function parseFlatDsl(source: string, initialPage?: string): DslDocument {
  const clean = stripDslComments(source);
  const statements: DslStatement[] = [];
  const diagnostics: DslDiagnostic[] = [];
  let activePage = initialPage;
  let pos = 0;

  while (pos < clean.length) {
    pos = skipWhitespace(clean, pos);
    if (pos >= clean.length) break;
    const line = lineAt(clean, pos);
    const { header, term, end } = readStatementHeader(clean, pos);
    pos = end;
    if (!header) continue;

    if (header.startsWith("@")) {
      const kwMatch = /^@([A-Za-z-]+)/.exec(header);
      const kw = kwMatch?.[1].toLowerCase() ?? "";
      if (RESERVED_AT_RULES.has(kw)) {
        let body: string | null = null;
        if (term === "{") {
          const scanned = scanBlockBody(clean, pos);
          pos = scanned.end;
          body = scanned.body;
          if (!scanned.closed) {
            diagnostics.push({ line, severity: "error", message: `unclosed "{" in @${kw} block` });
          }
        }
        const parsed = parseAtRuleStatement(header, line, body, activePage, diagnostics);
        if (parsed) {
          if (parsed.kind === "page") activePage = parsed.page;
          if (parsed.kind === "add-page") activePage = parsed.name || parsed.id;
          if (parsed.kind === "remove-page" && activePage && (activePage === parsed.id || activePage === parsed.page)) {
            activePage = undefined;
          }
          statements.push(parsed);
        }
        continue;
      }
      diagnostics.push({
        line,
        severity: "error",
        message: `unknown at-rule "@${kw}"`,
        hint: `Valid at-rules: ${[...FLAT_DSL_AT_RULES].map((r) => `@${r}`).join(", ")}`
      });
      if (term === "{") {
        const scanned = scanBlockBody(clean, pos);
        pos = scanned.end;
      }
      continue;
    }

    if (header.startsWith(":root")) {
      if (term !== "{") {
        diagnostics.push({ line, severity: "error", message: `:root block requires "{ ... }"` });
        continue;
      }
      const scanned = scanBlockBody(clean, pos);
      pos = scanned.end;
      if (!scanned.closed) {
        diagnostics.push({ line, severity: "error", message: `unclosed "{" in :root block` });
      }
      const modeMatch = /^:root(?:\[\s*(?:theme|mode)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\s*\])?$/i.exec(header);
      const mode = modeMatch ? (modeMatch[1] ?? modeMatch[2] ?? modeMatch[3]) : undefined;
      const declarations = parseDeclarations(scanned.body, line, ":root", diagnostics);
      statements.push({ kind: "tokens", mode, declarations, line });
      continue;
    }

    if (header.startsWith("#") || header.startsWith("@")) {
      const firstSel = readSelectorId(header, 0, true);
      const afterFirstPre = firstSel ? header.slice(firstSel.end).trimStart() : "";
      const inlineInstanceMatch = firstSel ? /^instance\b([\s\S]*)$/i.exec(afterFirstPre) : null;
      let inlineInstanceOfRest: string | null = null;
      if (inlineInstanceMatch) {
        let restAfterType = inlineInstanceMatch[1].trimStart();
        if (restAfterType[0] === '"' || restAfterType[0] === "'") {
          const q = readQuotedString(restAfterType, 0);
          if (q) restAfterType = restAfterType.slice(q.end).trimStart();
        }
        const ofMatch = /^of\s+([\s\S]+)$/.exec(restAfterType);
        if (ofMatch) inlineInstanceOfRest = ofMatch[1];
      }

      if (inlineInstanceOfRest !== null && firstSel) {
        let bodyText = "";
        if (term === "{") {
          const scanned = scanBlockBody(clean, pos);
          pos = scanned.end;
          bodyText = scanned.body;
          if (!scanned.closed) {
            diagnostics.push({ line, severity: "error", message: `unclosed "{" in "${header.slice(0, 32)}"` });
          }
        }
        const compSel = readSelectorId(inlineInstanceOfRest, 0, true);
        if (!compSel) {
          diagnostics.push({
            line,
            blockId: firstSel.id,
            severity: "error",
            message: `instance requires a valid component #id after "of"`
          });
          continue;
        }
        const tail = parseHeaderTail(inlineInstanceOfRest.slice(compSel.end), line, firstSel.id, diagnostics);
        const declarations = bodyText ? parseDeclarations(bodyText, line, firstSel.id, diagnostics, true) : [];
        statements.push({
          kind: "instance",
          id: firstSel.id,
          componentId: compSel.id,
          parentId: tail.parentId,
          index: tail.index,
          position: tail.position,
          declarations,
          page: activePage,
          line
        });
        continue;
      }

      if (term !== "{") {
        diagnostics.push({
          line,
          severity: "error",
          message: `block header "${header.slice(0, 40)}" is missing "{"`,
          hint: `Wrap declarations in braces, e.g. #id { children: #a, #b; }`
        });
        continue;
      }
      const scanned = scanBlockBody(clean, pos);
      pos = scanned.end;
      if (!scanned.closed) {
        diagnostics.push({ line, severity: "error", message: `unclosed "{" in "${header.slice(0, 32)}"` });
      }

      if (!firstSel) {
        diagnostics.push({ line, severity: "error", message: `invalid selector in "${header.slice(0, 40)}"` });
        continue;
      }
      const afterFirst = afterFirstPre;
      if (afterFirst === "" || afterFirst.startsWith(",")) {
        const ids = splitCommaListOutsideQuotes(header)
          .map(parseSelectorToken)
          .filter((v): v is string => Boolean(v));
        if (ids.length === 0) {
          diagnostics.push({ line, severity: "error", message: `invalid selector list "${header.slice(0, 40)}"` });
          continue;
        }
        const declarations = parseDeclarations(scanned.body, line, ids[0], diagnostics, true);
        statements.push({ kind: "patch", ids, page: activePage, declarations, line });
        continue;
      }

      const typeMatch = /^([A-Za-z]+)\b([\s\S]*)$/.exec(afterFirst);
      const candidateType = typeMatch?.[1].toLowerCase() ?? "";
      if (NODE_BLOCK_TYPES.has(candidateType)) {
        const tail = parseHeaderTail(typeMatch?.[2] ?? "", line, firstSel.id, diagnostics);
        const declarations = parseDeclarations(scanned.body, line, firstSel.id, diagnostics);
        statements.push({
          kind: "node",
          id: firstSel.id,
          type: candidateType,
          name: tail.name,
          parentId: tail.parentId,
          index: tail.index,
          position: tail.position,
          page: activePage,
          declarations,
          line
        });
        continue;
      }

      diagnostics.push({
        line,
        blockId: firstSel.id,
        severity: "error",
        message: `unknown element type "${candidateType || afterFirst}"`,
        hint: `Expected one of: ${[...NODE_BLOCK_TYPES].join(" | ")}`
      });
      continue;
    }

    diagnostics.push({
      line,
      severity: "error",
      message: `unexpected top-level token "${header.slice(0, 40)}"`,
      hint: `Start blocks with :root, #id, or @rule`
    });
    if (term === "{") {
      const scanned = scanBlockBody(clean, pos);
      pos = scanned.end;
    }
  }

  return { statements, diagnostics };
}
