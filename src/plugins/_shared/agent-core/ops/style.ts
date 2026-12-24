import type { DesignDocument, DesignElement, DesignStyle, EffectStyle, PaintStyle, StrokeStyle, TextElement, TextStyleDefinition } from "../../../../core/dsl/types";
import {
  addStyleToDoc,
  bindCompositeStrokeStyle,
  bindEffectStyle,
  bindFillStyle,
  bindTextStyle,
  createId,
  findElementById,
  mapElements,
  normalizeStyleDraft,
  relayoutDocumentTree,
  updateStyleInDoc
} from "../../../_host";
import { queryNodes, type NodeQueryFilter } from "../query";
import { isObj, str } from "./op-primitives";
import type { OpStepResult } from "./core-ops";

const STYLE_TYPES = ["paint", "text", "effect", "stroke"] as const;
type AgentStyleType = (typeof STYLE_TYPES)[number];

function isStyleType(value: unknown): value is AgentStyleType {
  return typeof value === "string" && (STYLE_TYPES as readonly string[]).includes(value);
}

function styleSummary(styles: readonly DesignStyle[]): string {
  return styles
    .slice(0, 10)
    .map((s) => `${s.id} "${s.name}" (${s.styleType})`)
    .join(", ");
}

function buildRawStyle(
  raw: Record<string, unknown>,
  styleType: AgentStyleType,
  id: string,
  name: string,
  description?: string
): { ok: true; rawStyle: Record<string, unknown> } | { ok: false; error: string } {
  const rawStyle: Record<string, unknown> = {
    id,
    name,
    styleType,
    ...(description ? { description } : {})
  };
  if (styleType === "text") {
    if (!isObj(raw.style)) {
      return { ok: false, error: 'text style needs "style": { "fontFamily": "...", "fontSize": 48, "fontWeight": 700, "lineHeight": 1.05, ... }' };
    }
    const rawLh = raw.style.lineHeight ?? raw.style["line-height"];
    if (typeof rawLh === "number" && Number.isFinite(rawLh) && rawLh > 5) {
      return {
        ok: false,
        error: `text style lineHeight ${rawLh} is a unitless multiplier (${rawLh}× fontSize) — write "${rawLh}px" for pixels or a multiplier like 1.2`
      };
    }
    rawStyle.style = raw.style;
    return { ok: true, rawStyle };
  }
  if (styleType === "paint") {
    const paints =
      raw.paints ??
      raw.fills ??
      (typeof raw.background === "string" && raw.background.trim() ? [raw.background.trim()] : undefined);
    if (!Array.isArray(paints) || paints.length === 0) {
      return { ok: false, error: 'paint style needs "paints": [{ "type": "solid", "color": "$token" | "#hex" }] (or fills / background)' };
    }
    rawStyle.paints = paints;
    return { ok: true, rawStyle };
  }
  if (styleType === "stroke") {
    if (raw.strokes !== undefined) rawStyle.strokes = raw.strokes;
    else if (raw.border !== undefined) rawStyle.border = raw.border;
    else return { ok: false, error: 'stroke style needs "strokes": [{ "width": 1, "color": "#..." }] or a CSS "border"' };
    return { ok: true, rawStyle };
  }
  if (!Array.isArray(raw.effects) || raw.effects.length === 0) {
    return { ok: false, error: 'effect style needs "effects": [{ "type": "drop-shadow", "color": "#...", "offset": { "x": 0, "y": 8 }, "blur": 24 }]' };
  }
  rawStyle.effects = raw.effects;
  return { ok: true, rawStyle };
}

export function applyUpsertStyleOp(args: {
  doc: DesignDocument;
  raw: Record<string, unknown>;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, raw, fail } = args;
  const styles = doc.styles ?? [];
  const requestedId = str(raw.id)?.trim();
  const requestedName = str(raw.name)?.trim();
  const requestedType = str(raw.styleType) ?? str(raw.type);

  let existing = requestedId ? styles.find((s) => s.id === requestedId) : undefined;
  if (!existing && requestedName) {
    const lower = requestedName.toLowerCase();
    const matches = styles.filter((s) => s.name.toLowerCase() === lower);
    if (matches.length > 1) {
      return fail(`style name "${requestedName}" matches ${matches.length} styles (${matches.map((s) => s.id).join(", ")}); pass "id" instead`);
    }
    const match = matches[0];
    if (match && requestedType && isStyleType(requestedType) && match.styleType !== requestedType) {
      return fail(
        `style name "${requestedName}" is already used by ${match.styleType} style "${match.id}" — pick another name or pass "id": "${match.id}" to update it`,
        match.id
      );
    }
    existing = match;
  }

  if (requestedType && !isStyleType(requestedType)) {
    return fail(`unsupported styleType "${requestedType}" — use paint | text | effect | stroke`);
  }
  if (requestedId && existing && requestedType && isStyleType(requestedType) && existing.styleType !== requestedType) {
    return fail(`style "${existing.id}" is a ${existing.styleType} style; styleType cannot change to "${requestedType}"`, existing.id);
  }
  const styleType = (isStyleType(requestedType) ? requestedType : existing?.styleType) as AgentStyleType | undefined;
  if (!styleType) {
    return fail('upsert-style needs "styleType": "paint" | "text" | "effect" | "stroke"');
  }
  const name = requestedName || existing?.name || "";
  if (!name) return fail('upsert-style needs a "name" (e.g. "type/heading", "surface/card")');
  const duplicateName = styles.find(
    (s) => s.id !== existing?.id && s.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicateName) {
    return fail(`style name "${name}" is already used by ${duplicateName.styleType} style "${duplicateName.id}" — pick another name or pass "id": "${duplicateName.id}" to update it`);
  }
  const id = existing?.id ?? (requestedId || createId(`style_${styleType}`));
  const description = str(raw.description)?.trim();
  const built = buildRawStyle(raw, styleType, id, name, description);
  if (!built.ok) return fail(built.error, existing?.id ?? id);

  const normalized = normalizeStyleDraft(doc, built.rawStyle);
  if (normalized.errors.length > 0) return fail(normalized.errors[0], existing?.id ?? id);
  const normalizedStyle = normalized.style;
  if (!normalizedStyle) return fail("style could not be normalized (empty result)", existing?.id ?? id);

  const nextDoc = existing
    ? updateStyleInDoc(doc, normalizedStyle)
    : addStyleToDoc(doc, normalizedStyle);
  const boundNote = existing ? " (bound layers resynced)" : "";
  return {
    doc: nextDoc,
    outcome: {
      op: "upsert-style",
      ok: true,
      detail: `${existing ? "updated" : "created"} ${styleType} style "${normalizedStyle.name}" (${normalizedStyle.id})${boundNote}`,
      id: normalizedStyle.id,
      ...(normalized.notes.length > 0 ? { notes: normalized.notes } : {})
    }
  };
}

export function applyApplyStyleOp(args: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  raw: Record<string, unknown>;
  commit: (els: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, raw, commit, fail } = args;
  const ref = str(raw.style) ?? str(raw.styleId);
  if (!ref) return fail('apply-style needs "style": "<style id or name>"');
  const styles = doc.styles ?? [];
  let style = styles.find((s) => s.id === ref);
  if (!style) {
    const lower = ref.toLowerCase();
    const matches = styles.filter((s) => s.name.toLowerCase() === lower);
    if (matches.length > 1) {
      return fail(`style name "${ref}" matches ${matches.length} styles (${matches.map((s) => s.id).join(", ")}); pass its id`);
    }
    style = matches[0];
  }
  if (!style) {
    const available = styleSummary(styles);
    return fail(`no style "${ref}"${available ? ` (available: ${available})` : " — create one with upsert-style first"}`);
  }

  let ids: string[] = [];
  if (Array.isArray(raw.targetIds)) {
    ids = raw.targetIds.filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim());
  }
  if (isObj(raw.query)) {
    const hits = queryNodes(doc, raw.query as NodeQueryFilter).map((h) => h.id);
    if (ids.length > 0) {
      const hitSet = new Set(hits);
      ids = ids.filter((id) => hitSet.has(id));
    } else {
      ids = hits;
    }
  }
  if (targetId && !ids.includes(targetId)) ids = [targetId, ...ids];
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return fail("apply-style needs `targetId`, `targetIds`, or `query` (matched 0 element(s))");
  }
  for (const id of uniqueIds) {
    const el = findElementById(els, id);
    if (!el) return fail(`no element with id "${id}" on the active page`, id);
    if (style.styleType === "text" && el.type !== "text") {
      return fail(`text style "${style.name}" can only bind text elements; "${id}" is a ${el.type}`, id);
    }
  }

  const idSet = new Set(uniqueIds);
  const nextEls = mapElements(els, (el) => {
    if (!idSet.has(el.id)) return el;
    switch (style.styleType) {
      case "paint":
        return bindFillStyle(el, style as PaintStyle, doc.activeTheme);
      case "text":
        return bindTextStyle(el as TextElement, style as TextStyleDefinition);
      case "stroke":
        return bindCompositeStrokeStyle(el, style as StrokeStyle);
      case "effect":
        return bindEffectStyle(el, style as EffectStyle);
      default:
        return el;
    }
  });
  const finalEls = style.styleType === "text" ? relayoutDocumentTree(nextEls) : nextEls;
  return {
    doc: commit(finalEls),
    outcome: {
      op: "apply-style",
      ok: true,
      detail: `applied ${style.styleType} style "${style.name}" (${style.id}) to ${uniqueIds.length} element(s)`,
      id: uniqueIds[0]
    }
  };
}

function stripStyleIdFromElement(el: DesignElement, styleId: string): DesignElement {
  const rec = el as unknown as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = { ...rec };
  for (const field of ["fillStyleId", "textStyleId", "strokeStyleId", "effectStyleId"] as const) {
    if (next[field] === styleId) {
      delete next[field];
      changed = true;
    }
  }
  if (Array.isArray(next.overrides)) {
    const filtered = (next.overrides as Array<{ property?: string; value?: unknown }>).filter(
      (o) => !(o.property?.endsWith("StyleId") && o.value === styleId)
    );
    if (filtered.length !== (next.overrides as unknown[]).length) {
      next.overrides = filtered;
      changed = true;
    }
  }
  return changed ? (next as unknown as DesignElement) : el;
}

export function applyRemoveStyleOp(args: {
  doc: DesignDocument;
  raw: Record<string, unknown>;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, raw, fail } = args;
  const ref = str(raw.id)?.trim() ?? str(raw.style)?.trim() ?? str(raw.name)?.trim();
  if (!ref) return fail('remove-style needs "id" or "name"');
  const styles = doc.styles ?? [];
  let target = styles.find((s) => s.id === ref);
  if (!target) {
    const lower = ref.toLowerCase();
    const matches = styles.filter((s) => s.name.toLowerCase() === lower);
    if (matches.length > 1) {
      return fail(`style name "${ref}" matches ${matches.length} styles (${matches.map((s) => s.id).join(", ")}); pass its id`);
    }
    target = matches[0];
  }
  if (!target) {
    const available = styleSummary(styles);
    return fail(`no style "${ref}"${available ? ` (available: ${available})` : ""}`);
  }
  const remaining = styles.filter((s) => s.id !== target!.id);
  const nextPages = (doc.pages ?? []).map((p) => ({
    ...p,
    children: mapElements(p.children ?? [], (el) => stripStyleIdFromElement(el, target!.id))
  }));
  return {
    doc: { ...doc, styles: remaining, pages: nextPages, updatedAt: new Date().toISOString() },
    outcome: {
      op: "remove-style",
      ok: true,
      detail: `removed ${target.styleType} style "${target.name}" (${target.id}) and unbound layers`,
      id: target.id
    }
  };
}

export function applyUnbindStyleOp(args: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  raw: Record<string, unknown>;
  commit: (els: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, raw, commit, fail } = args;
  const rawType = str(raw.styleType)?.trim() ?? str(raw.type)?.trim() ?? "all";
  if (rawType !== "all" && !isStyleType(rawType)) {
    return fail(`unsupported styleType "${rawType}" — use paint | text | effect | stroke | all`);
  }
  let ids: string[] = [];
  if (Array.isArray(raw.targetIds)) {
    ids = raw.targetIds.filter((v): v is string => typeof v === "string" && Boolean(v.trim())).map((v) => v.trim());
  }
  if (isObj(raw.query)) {
    const hits = queryNodes(doc, raw.query as NodeQueryFilter).map((h) => h.id);
    if (ids.length > 0) {
      const hitSet = new Set(hits);
      ids = ids.filter((id) => hitSet.has(id));
    } else {
      ids = hits;
    }
  }
  if (targetId && !ids.includes(targetId)) ids = [targetId, ...ids];
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length === 0) {
    return fail("unbind-style needs `targetId`, `targetIds`, or `query` (matched 0 element(s))");
  }
  for (const id of uniqueIds) {
    if (!findElementById(els, id)) return fail(`no element with id "${id}" on the active page`, id);
  }
  const fields: readonly string[] =
    rawType === "all"
      ? ["fillStyleId", "textStyleId", "strokeStyleId", "effectStyleId"]
      : rawType === "paint"
        ? ["fillStyleId"]
        : rawType === "text"
          ? ["textStyleId"]
          : rawType === "stroke"
            ? ["strokeStyleId"]
            : ["effectStyleId"];
  const idSet = new Set(uniqueIds);
  const nextEls = mapElements(els, (el) => {
    if (!idSet.has(el.id)) return el;
    const rec = el as unknown as Record<string, unknown>;
    let changed = false;
    const next: Record<string, unknown> = { ...rec };
    for (const f of fields) {
      if (next[f] !== undefined) {
        delete next[f];
        changed = true;
      }
    }
    return changed ? (next as unknown as DesignElement) : el;
  });
  return {
    doc: commit(nextEls),
    outcome: {
      op: "unbind-style",
      ok: true,
      detail: `unbound ${rawType} style(s) from ${uniqueIds.length} element(s)`,
      id: uniqueIds[0]
    }
  };
}
