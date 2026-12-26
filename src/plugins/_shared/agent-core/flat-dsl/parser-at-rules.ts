import {
  parseSelectorToken,
  readQuotedString,
  readSelectorId,
  splitCommaListOutsideQuotes,
  unquote
} from "./lexer";
import { parseDeclarations, parseHeaderTail, parseRepeatAtRule, parseWrapHeader } from "./parser-shared";
import { NODE_BLOCK_TYPES, type AtRuleBlock, type DslDiagnostic, type DslDocument } from "./types";

export function parseAtRuleStatement(
  header: string,
  line: number,
  body: string | null,
  page: string | undefined,
  diagnostics: DslDiagnostic[],
  parseInnerDsl: (source: string, initialPage?: string) => DslDocument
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

  if (keyword === "update-page") {
    let id: string | undefined;
    let pageRef: string | undefined;
    if (rest.startsWith("#")) {
      const sel = readSelectorId(rest, 0, true);
      if (sel) id = sel.id;
    } else if (rest) {
      const q = readQuotedString(rest, 0);
      pageRef = q ? q.value.trim() : unquote(rest).trim();
    }
    const declarations = body ? parseDeclarations(body, line, id ?? pageRef ?? "page", diagnostics) : [];
    if (declarations.length === 0) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@update-page requires a property block`,
        hint: `Use: @update-page "Page 1" { background: #0B0D12; name: "Home"; }`
      });
      return null;
    }
    return {
      kind: "update-page",
      ...(id ? { id } : {}),
      ...(pageRef ? { page: pageRef } : page ? { page } : {}),
      declarations,
      line
    };
  }

  if (keyword === "theme" || keyword === "number-mode" || keyword === "density") {
    const axis: "theme" | "number-mode" = keyword === "theme" ? "theme" : "number-mode";
    let mode = "";
    let afterMode = "";
    if (rest.startsWith('"') || rest.startsWith("'")) {
      const q = readQuotedString(rest, 0);
      if (q) {
        mode = q.value.trim();
        afterMode = rest.slice(q.end).trim();
      }
    } else {
      const mMode = /^([^\s;]+)([\s\S]*)$/.exec(rest);
      if (mMode) {
        mode = unquote(mMode[1]).trim();
        afterMode = mMode[2].trim();
      }
    }
    if (!mode) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@${keyword} requires a mode name`,
        hint: `Use: @${keyword} "dark"; or @${keyword} "dark" on #card;`
      });
      return null;
    }
    let targetId: string | undefined;
    if (afterMode) {
      const onMatch = /^on\s+([\s\S]+)$/i.exec(afterMode);
      const sel = onMatch ? readSelectorId(onMatch[1], 0, true) : null;
      if (!sel) {
        diagnostics.push({
          line,
          severity: "error",
          message: `unexpected @${keyword} clause "${afterMode.slice(0, 24)}"`,
          hint: `Use: @${keyword} "${mode}" [on #targetId];`
        });
        return null;
      }
      targetId = sel.id;
    }
    return { kind: "switch-mode", axis, mode, ...(targetId ? { targetId } : {}), page, line };
  }

  if (keyword === "style") {
    const typeMatch = /^(paint|text|stroke|effect)\b([\s\S]*)$/i.exec(rest);
    if (!typeMatch) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@style requires a style type (text | paint | stroke | effect)`,
        hint: `Use: @style text "type/heading" { font-family: Inter, sans-serif; font-size: 24px; line-height: 30px; }`
      });
      return null;
    }
    const styleType = typeMatch[1].toLowerCase() as "paint" | "text" | "stroke" | "effect";
    let tail = typeMatch[2].trim();
    let id: string | undefined;
    const asMatch = /\s+as\s+(#[\s\S]+)$/i.exec(tail);
    if (asMatch) {
      const sel = readSelectorId(asMatch[1].trim(), 0, true);
      if (!sel) {
        diagnostics.push({ line, severity: "error", message: `@style "as" expects a #style_id` });
        return null;
      }
      id = sel.id;
      tail = tail.slice(0, asMatch.index).trim();
    }
    let name = "";
    if (tail.startsWith('"') || tail.startsWith("'")) {
      const q = readQuotedString(tail, 0);
      if (q) name = q.value.trim();
    } else if (tail) {
      name = unquote(tail).trim();
    }
    if (!name && !id) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@style requires a style name`,
        hint: `Use: @style ${styleType} "name" { ... }`
      });
      return null;
    }
    const declarations = body ? parseDeclarations(body, line, id ?? name, diagnostics) : [];
    if (declarations.length === 0) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@style "${name || id}" requires a property block`,
        hint: `Use: @style ${styleType} "${name || "name"}" { ... }`
      });
      return null;
    }
    return { kind: "style", styleType, name: name || id!, ...(id ? { id } : {}), declarations, line };
  }

  if (keyword === "remove-style") {
    if (!rest) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@remove-style requires a style name or #style_id`,
        hint: `Use: @remove-style "type/heading";`
      });
      return null;
    }
    if (rest.startsWith("#")) {
      const sel = readSelectorId(rest, 0, true);
      if (sel) return { kind: "remove-style", id: sel.id, line };
    }
    const q = readQuotedString(rest, 0);
    const name = (q ? q.value : unquote(rest)).trim();
    if (!name) {
      diagnostics.push({ line, severity: "error", message: `@remove-style requires a style name or #style_id` });
      return null;
    }
    return { kind: "remove-style", name, line };
  }

  if (keyword === "remove-token") {
    if (!rest) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@remove-token requires a token name or #token_id`,
        hint: `Use: @remove-token --brand-old;`
      });
      return null;
    }
    if (rest.startsWith("#")) {
      const sel = readSelectorId(rest, 0, true);
      if (sel) return { kind: "remove-token", id: sel.id, line };
    }
    const q = readQuotedString(rest, 0);
    const rawName = (q ? q.value : unquote(rest)).trim();
    const name = rawName.startsWith("--") ? rawName.slice(2).trim() : rawName.startsWith("$") ? rawName.slice(1).trim() : rawName;
    if (!name) {
      diagnostics.push({ line, severity: "error", message: `@remove-token requires a token name or #token_id` });
      return null;
    }
    return { kind: "remove-token", name, line };
  }

  if (keyword === "recolor") {
    const normalizeRecolorTarget = (rawVal: string): string => {
      const v = unquote(rawVal.trim()).trim();
      const varMatch = /^var\(\s*--([^,\s)]+)\s*\)$/i.exec(v);
      return varMatch ? `$${varMatch[1].trim()}` : v;
    };
    let cursor = rest;
    let targetId: string | undefined;
    let includeBound = false;
    if (cursor.startsWith("#")) {
      const sel = readSelectorId(cursor, 0, true);
      if (sel) {
        const afterSel = cursor.slice(sel.end).trimStart();
        if (body !== null || (!afterSel.startsWith("->") && !afterSel.startsWith("=>") && !afterSel.startsWith(":"))) {
          targetId = sel.id;
          cursor = afterSel;
        }
      }
    }
    const ibMatch = /^(?:include-bound|includeBound)\b([\s\S]*)$/i.exec(cursor);
    if (ibMatch) {
      includeBound = true;
      cursor = ibMatch[1].trimStart();
    }
    const map: Record<string, string> = {};
    if (body !== null) {
      const decls = parseDeclarations(body, line, targetId ?? "recolor", diagnostics);
      for (const d of decls) {
        const k = d.name.trim();
        if (k.toLowerCase() === "include-bound" || k.toLowerCase() === "includebound") {
          includeBound = d.value.trim().toLowerCase() === "true";
          continue;
        }
        map[unquote(k).trim()] = normalizeRecolorTarget(d.value);
      }
    } else if (cursor) {
      for (const pair of splitCommaListOutsideQuotes(cursor)) {
        const arrow = /^([\s\S]+?)\s*(?:->|=>)\s*([\s\S]+)$/.exec(pair.trim());
        if (!arrow) {
          diagnostics.push({
            line,
            blockId: targetId ?? "recolor",
            severity: "error",
            message: `invalid @recolor mapping "${pair.trim()}"`,
            hint: `Use: @recolor [#target] #FFFFFF -> var(--ink), #8B94F5 -> #6366F1;`
          });
          return null;
        }
        map[unquote(arrow[1].trim()).trim()] = normalizeRecolorTarget(arrow[2]);
      }
    }
    if (Object.keys(map).length === 0) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@recolor requires at least one #from -> #to mapping`,
        hint: `Use: @recolor [#target] #FFFFFF -> var(--ink);`
      });
      return null;
    }
    return {
      kind: "recolor",
      ...(targetId ? { targetId } : {}),
      ...(includeBound ? { includeBound: true } : {}),
      map,
      page,
      line
    };
  }

  if (keyword === "shader") {
    let id = "";
    let afterId = rest;
    if (rest.startsWith("#")) {
      const sel = readSelectorId(rest, 0, true);
      if (sel) {
        id = sel.id;
        afterId = rest.slice(sel.end).trimStart();
      }
    } else if (rest.startsWith('"') || rest.startsWith("'")) {
      const q = readQuotedString(rest, 0);
      if (q) {
        id = q.value.trim();
        afterId = rest.slice(q.end).trimStart();
      }
    } else {
      const mId = /^([^\s{;]+)([\s\S]*)$/.exec(rest);
      if (mId) {
        id = unquote(mId[1]).trim();
        afterId = mId[2].trimStart();
      }
    }
    let name: string | undefined;
    if (afterId.startsWith('"') || afterId.startsWith("'")) {
      const q = readQuotedString(afterId, 0);
      if (q) name = q.value.trim();
    } else if (afterId) {
      name = unquote(afterId).trim();
    }
    if (!id) {
      diagnostics.push({
        line,
        severity: "error",
        message: `@shader requires a shader id`,
        hint: `Use: @shader "custom-sun" "Sunlight" { source: "vec4 shade(vec2 uv) { ... }"; }`
      });
      return null;
    }
    const declarations = body ? parseDeclarations(body, line, id, diagnostics) : [];
    if (declarations.length === 0) {
      diagnostics.push({
        line,
        blockId: id,
        severity: "error",
        message: `@shader "${id}" requires a block with source`,
        hint: `Use: @shader "${id}" { source: "vec4 shade(vec2 uv) { return vec4(1.0); }"; }`
      });
      return null;
    }
    return { kind: "shader", id, ...(name ? { name } : {}), declarations, line };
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
    const tail = parseHeaderTail(rest.slice(sel.end), line, sel.id, diagnostics, { allowToPage: true });
    return {
      kind: "move",
      id: sel.id,
      parentId: tail.parentId,
      index: tail.index,
      ...(tail.position ? { position: tail.position } : {}),
      ...(tail.toPage ? { toPage: tail.toPage } : {}),
      page,
      line
    };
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
    const tail = parseHeaderTail(after, line, sel.id, diagnostics, { allowToPage: true });
    return {
      kind: "duplicate",
      id: sel.id,
      count,
      parentId: tail.parentId,
      index: tail.index,
      ...(tail.position ? { position: tail.position } : {}),
      ...(tail.toPage ? { toPage: tail.toPage } : {}),
      page,
      line
    };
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
    let after = rest.slice(sel.end).trimStart();
    let newId: string | undefined;
    const asMatch = /^as\s+([\s\S]+)$/i.exec(after);
    if (asMatch) {
      const newSel = readSelectorId(asMatch[1], 0, true);
      if (!newSel) {
        diagnostics.push({ line, blockId: sel.id, severity: "error", message: '@variant "as" requires a #new_id' });
        return null;
      }
      newId = newSel.id;
      after = asMatch[1].slice(newSel.end).trimStart();
    }
    const kv = /^([^=\s]+)\s*=\s*(.+)$/.exec(after);
    if (!kv) {
      diagnostics.push({
        line,
        blockId: sel.id,
        severity: "error",
        message: `@variant requires Property=Value`,
        hint: `Use: @variant #btn_primary [as #btn_default] State=Default [ { ... } ];`
      });
      return null;
    }
    const declarations = body ? parseDeclarations(body, line, newId ?? sel.id, diagnostics, true) : undefined;
    return {
      kind: "variant",
      id: sel.id,
      ...(newId ? { newId } : {}),
      property: kv[1].trim(),
      value: unquote(kv[2]),
      ...(declarations && declarations.length > 0 ? { declarations } : {}),
      page,
      line
    };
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
    let after = rest.slice(sel.end).trimStart();
    let newId: string | undefined;
    const asMatch = /^as\s+([\s\S]+)$/i.exec(after);
    if (asMatch) {
      const newSel = readSelectorId(asMatch[1], 0, true);
      if (!newSel) {
        diagnostics.push({ line, blockId: sel.id, severity: "error", message: '@add-variant "as" requires a #new_id' });
        return null;
      }
      newId = newSel.id;
      after = asMatch[1].slice(newSel.end).trimStart();
    }
    const kv = /^([^=\s;]+)(?:\s*=\s*(.+))?$/.exec(after);
    if (!kv) {
      diagnostics.push({
        line,
        blockId: sel.id,
        severity: "error",
        message: "@add-variant requires a property name",
        hint: "Use: @add-variant #variant [as #new_id] Property[=Value];"
      });
      return null;
    }
    const declarations = body ? parseDeclarations(body, line, newId ?? sel.id, diagnostics, true) : undefined;
    return {
      kind: "add-variant",
      id: sel.id,
      ...(newId ? { newId } : {}),
      property: kv[1].trim(),
      ...(kv[2] !== undefined ? { value: unquote(kv[2]).trim() } : {}),
      ...(declarations && declarations.length > 0 ? { declarations } : {}),
      page,
      line
    };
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
    return parseRepeatAtRule(rest, line, body, page, diagnostics, parseInnerDsl);
  }

  return null;
}
