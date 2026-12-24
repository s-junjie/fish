import {
  lineAt,
  readQuotedString,
  readSelectorId,
  scanBlockBody,
  skipWhitespace,
  splitCommaListOutsideQuotes,
  splitSelectorPseudo,
  stripDslComments
} from "./lexer";
import { parseAtRuleStatement } from "./parser-at-rules";
import { parseDeclarations, parseHeaderTail, readStatementHeader } from "./parser-shared";
import {
  NODE_BLOCK_TYPES,
  type DslDiagnostic,
  type DslDocument,
  type DslStatement
} from "./types";
import { FLAT_DSL_AT_RULES } from "./grammar";

const RESERVED_AT_RULES = new Set<string>(FLAT_DSL_AT_RULES);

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
        const parsed = parseAtRuleStatement(header, line, body, activePage, diagnostics, parseFlatDsl);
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
      const attrMatch = /^:root(?:\[\s*([A-Za-z-]+)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\]\s]+))\s*\])?$/i.exec(header);
      if (!attrMatch) {
        diagnostics.push({
          line,
          blockId: ":root",
          severity: "error",
          message: `invalid :root selector "${header}"`,
          hint: `Use :root { ... }, :root[theme="dark"] { ... }, or :root[number-mode="compact"] { ... }`
        });
        continue;
      }
      const rawAxis = attrMatch[1]?.toLowerCase();
      const mode = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4];
      if (rawAxis && rawAxis !== "theme" && rawAxis !== "mode" && rawAxis !== "number-mode" && rawAxis !== "density") {
        diagnostics.push({
          line,
          blockId: ":root",
          severity: "error",
          message: `unsupported :root axis "${rawAxis}"`,
          hint: `Supported axes: theme, mode, number-mode, density`
        });
        continue;
      }
      const axis = rawAxis === "mode" ? "theme" : rawAxis;
      const declarations = parseDeclarations(scanned.body, line, ":root", diagnostics);
      statements.push({ kind: "tokens", ...(axis ? { axis } : {}), mode, declarations, line });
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
      const isPseudoOnlyAfterQuoted = /^:(?:hover|active)(?:\s*,|$)/i.test(afterFirst);
      if (afterFirst === "" || afterFirst.startsWith(",") || isPseudoOnlyAfterQuoted) {
        const parsedSels = splitCommaListOutsideQuotes(header).map(splitSelectorPseudo);
        const valid = parsedSels.filter((v): v is { id: string; pseudoState?: "hover" | "pressed" } => Boolean(v));
        if (valid.length === 0 || valid.length !== parsedSels.length) {
          diagnostics.push({ line, severity: "error", message: `invalid selector list "${header.slice(0, 40)}"` });
          continue;
        }
        const states = new Set(valid.map((v) => v.pseudoState ?? "base"));
        if (states.size > 1) {
          diagnostics.push({
            line,
            blockId: valid[0].id,
            severity: "error",
            message: `cannot mix pseudo-states in one selector list "${header.slice(0, 40)}"`,
            hint: `Split :hover, :active, and base patches into separate blocks`
          });
          continue;
        }
        const ids = valid.map((v) => v.id);
        const pseudoState = valid[0].pseudoState;
        const declarations = parseDeclarations(scanned.body, line, ids[0], diagnostics, !pseudoState);
        statements.push({
          kind: "patch",
          ids,
          ...(pseudoState ? { pseudoState } : {}),
          page: activePage,
          declarations,
          line
        });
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
