import type { ComponentElement, DesignDocument, DesignElement, InstanceElement, Paint, TextStyle } from "../../../core/dsl/types";
import { findElementById, findMasterComponent, findPage, getActivePage, resolveInstanceChildren, textSpec } from "../../_host";

export type QueryGroupBy = "type" | "fill" | "stroke" | "fontSize" | "parentId";
export type QueryField = "id" | "name" | "type" | "parentId" | "path" | "box" | "text" | "fill" | "stroke";

export interface NodeQueryFilter {
  type?: string | string[];
  name?: string;
  nameExact?: boolean;
  parentId?: string;
  componentId?: string;
  pageId?: string;
  directChildren?: boolean;
  fill?: string;
  tokenId?: string;
  unlinkedFills?: boolean;
  unlinkedStrokes?: boolean;
  fontSize?: number | { min?: number; max?: number };
  fontSizeMin?: number;
  fontSizeMax?: number;
  textContains?: string;
  groupBy?: QueryGroupBy;
  fields?: QueryField[];
  limit?: number;
  offset?: number;
}

export interface QueryNodesResult {
  hits: QueryNodeHit[];
  totalCount: number;
  truncated: boolean;
}

export interface QueryNodeHit {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  path: string[];
  box: { x: number; y: number; width: number; height: number };
  text?: string;
  fill?: string;
  stroke?: string;
}

export interface QueryNodeGroup {
  key: string;
  count: number;
  sampleIds: string[];
}

export interface QueryNodesGroupedResult {
  count: number;
  groupBy: QueryGroupBy;
  groups: QueryNodeGroup[];
  groupsTruncated?: number;
}

function compileNameMatcher(pattern: string, exact = false): (name: string) => boolean {
  const regexMatch = /^\/(.+)\/([gimsuy]*)$/.exec(pattern);
  if (regexMatch) {
    try {
      const re = new RegExp(regexMatch[1], regexMatch[2].replace(/[gy]/g, ""));
      return (name) => re.test(name);
    } catch {
      const needle = pattern.toLowerCase();
      return (name) => name.toLowerCase().includes(needle);
    }
  }
  const needle = pattern.toLowerCase();
  if (exact) return (name) => name.toLowerCase() === needle;
  return (name) => name.toLowerCase().includes(needle);
}

function resolveTokenIds(doc: DesignDocument, ref: string): Set<string> {
  const clean = ref.startsWith("$") ? ref.slice(1) : ref;
  const out = new Set<string>([ref, clean]);
  for (const token of doc.tokens ?? []) {
    if (token.id === ref || token.id === clean || token.name.toLowerCase() === clean.toLowerCase()) {
      out.add(token.id);
    }
  }
  return out;
}

function matchesFill(el: DesignElement, target: string, tokenSet: Set<string>): boolean {
  const needle = target.trim().toLowerCase();
  for (const paint of (el.fills ?? []) as Paint[]) {
    if (paint.enabled === false) continue;
    const any = paint as unknown as { color?: string; tokenId?: string; stops?: { color?: string; tokenId?: string }[] };
    if (any.tokenId && tokenSet.has(any.tokenId)) return true;
    if (typeof any.color === "string" && any.color.toLowerCase() === needle) return true;
    if (Array.isArray(any.stops)) {
      for (const s of any.stops) {
        if (s.tokenId && tokenSet.has(s.tokenId)) return true;
        if (typeof s.color === "string" && s.color.toLowerCase() === needle) return true;
      }
    }
  }
  return false;
}

function matchesToken(el: DesignElement, tokenSet: Set<string>): boolean {
  const any = el as unknown as {
    fills?: { tokenId?: string; stops?: { tokenId?: string }[] }[];
    strokes?: { tokenId?: string; paint?: { tokenId?: string; stops?: { tokenId?: string }[] } }[];
    effects?: { tokenId?: string; tokenBindings?: Record<string, string> }[];
    tokenBindings?: Record<string, string>;
  };
  if (any.tokenBindings && Object.values(any.tokenBindings).some((id) => tokenSet.has(id))) return true;
  for (const f of any.fills ?? []) {
    if (f.tokenId && tokenSet.has(f.tokenId)) return true;
    if (f.stops?.some((s) => s.tokenId && tokenSet.has(s.tokenId))) return true;
  }
  for (const s of any.strokes ?? []) {
    if (s.tokenId && tokenSet.has(s.tokenId)) return true;
    if (s.paint?.tokenId && tokenSet.has(s.paint.tokenId)) return true;
    if (s.paint?.stops?.some((st) => st.tokenId && tokenSet.has(st.tokenId))) return true;
  }
  for (const e of any.effects ?? []) {
    if (e.tokenId && tokenSet.has(e.tokenId)) return true;
    if (e.tokenBindings && Object.values(e.tokenBindings).some((id) => tokenSet.has(id))) return true;
  }
  return false;
}

function collectUnlinkedFillColors(el: DesignElement): string[] {
  const any = el as unknown as { fillStyleId?: unknown; fills?: Paint[] };
  if (typeof any.fillStyleId === "string" && any.fillStyleId) return [];
  const out: string[] = [];
  for (const paint of any.fills ?? []) {
    if (paint.enabled === false) continue;
    const p = paint as unknown as { color?: unknown; tokenId?: unknown; stops?: Array<{ color?: unknown; tokenId?: unknown }> };
    if (typeof p.tokenId === "string" && p.tokenId) continue;
    if (typeof p.color === "string" && p.color.trim()) {
      out.push(p.color.trim().toLowerCase());
    } else if (Array.isArray(p.stops)) {
      for (const stop of p.stops) {
        if (typeof stop.tokenId === "string" && stop.tokenId) continue;
        if (typeof stop.color === "string" && stop.color.trim()) {
          out.push(stop.color.trim().toLowerCase());
        }
      }
    }
  }
  return out;
}

function primaryFillLabel(doc: DesignDocument, el: DesignElement, onlyUnlinked: boolean): string | undefined {
  if (onlyUnlinked) return collectUnlinkedFillColors(el)[0];
  const any = el as unknown as { fills?: Paint[] };
  for (const paint of any.fills ?? []) {
    if (paint.enabled === false) continue;
    const p = paint as unknown as { color?: unknown; tokenId?: unknown };
    if (typeof p.tokenId === "string" && p.tokenId) {
      const tok = (doc.tokens ?? []).find((t) => t.id === p.tokenId);
      return tok ? `$${tok.name}` : `$${p.tokenId}`;
    }
    if (typeof p.color === "string" && p.color.trim()) return p.color.trim().toLowerCase();
  }
  return undefined;
}

type StrokeScan = {
  enabled?: boolean;
  color?: unknown;
  tokenId?: unknown;
  paint?: { color?: unknown; tokenId?: unknown; stops?: Array<{ color?: unknown; tokenId?: unknown }> };
};

function collectUnlinkedStrokeColors(el: DesignElement): string[] {
  const any = el as unknown as { strokeStyleId?: unknown; strokes?: StrokeScan[] };
  if (typeof any.strokeStyleId === "string" && any.strokeStyleId) return [];
  const out: string[] = [];
  for (const stroke of any.strokes ?? []) {
    if (stroke.enabled === false) continue;
    if (typeof stroke.tokenId === "string" && stroke.tokenId) continue;
    if (typeof stroke.paint?.tokenId === "string" && stroke.paint.tokenId) continue;
    const direct = typeof stroke.color === "string" ? stroke.color.trim().toLowerCase() : "";
    if (direct) {
      out.push(direct);
      continue;
    }
    const paintColor = typeof stroke.paint?.color === "string" ? stroke.paint.color.trim().toLowerCase() : "";
    if (paintColor) {
      out.push(paintColor);
      continue;
    }
    for (const stop of stroke.paint?.stops ?? []) {
      if (typeof stop.tokenId === "string" && stop.tokenId) continue;
      const stopColor = typeof stop.color === "string" ? stop.color.trim().toLowerCase() : "";
      if (stopColor) out.push(stopColor);
    }
  }
  return out;
}

function primaryStrokeLabel(doc: DesignDocument, el: DesignElement, onlyUnlinked: boolean): string | undefined {
  if (onlyUnlinked) return collectUnlinkedStrokeColors(el)[0];
  const any = el as unknown as { strokes?: StrokeScan[] };
  for (const stroke of any.strokes ?? []) {
    if (stroke.enabled === false) continue;
    const tokenId =
      typeof stroke.tokenId === "string" && stroke.tokenId
        ? stroke.tokenId
        : typeof stroke.paint?.tokenId === "string" && stroke.paint.tokenId
          ? stroke.paint.tokenId
          : "";
    if (tokenId) {
      const tok = (doc.tokens ?? []).find((t) => t.id === tokenId);
      return tok ? `$${tok.name}` : `$${tokenId}`;
    }
    const direct = typeof stroke.color === "string" ? stroke.color.trim().toLowerCase() : "";
    if (direct) return direct;
    const paintColor = typeof stroke.paint?.color === "string" ? stroke.paint.color.trim().toLowerCase() : "";
    if (paintColor) return paintColor;
  }
  return undefined;
}

function resolvedFontSize(el: DesignElement): number | undefined {
  if (el.type !== "text") return undefined;
  const text = el as DesignElement & { style?: TextStyle; spans?: unknown };
  return textSpec((text.style ?? {}) as TextStyle, text.spans as never).fontSize;
}

function matchesFontSize(el: DesignElement, rule: number | { min?: number; max?: number }): boolean {
  const size = resolvedFontSize(el);
  if (size === undefined) return false;
  if (typeof rule === "number") return Math.abs(size - rule) < 0.01;
  if (rule.min !== undefined && size < rule.min) return false;
  if (rule.max !== undefined && size > rule.max) return false;
  return true;
}

function walkMatchingNodes(
  doc: DesignDocument,
  filter: NodeQueryFilter,
  maxHits: number,
  onMatch: (el: DesignElement, parentId: string | null, path: string[]) => void
): void {
  const scoped = filter.pageId ? findPage(doc, filter.pageId) : getActivePage(doc);
  if (!scoped) return;
  const top = scoped.children ?? [];
  let roots: DesignElement[] = top;
  let rootParentId: string | null = null;
  let rootPath: string[] = [];

  if (filter.parentId) {
    let parent = findElementById(top, filter.parentId);
    if (!parent && !filter.pageId) {
      for (const p of doc.pages ?? []) {
        parent = findElementById(p.children ?? [], filter.parentId);
        if (parent) break;
      }
    }
    if (!parent) return;
    const ownChildren = (parent as { children?: DesignElement[] }).children ?? [];
    if (ownChildren.length === 0 && parent.type === "instance") {
      const inst = parent as InstanceElement;
      const master = findMasterComponent(doc, inst.componentId) as ComponentElement | null;
      roots = master ? resolveInstanceChildren(inst, master) : [];
    } else {
      roots = ownChildren;
    }
    rootParentId = parent.id;
    const chain: DesignElement[] = [];
    const trail = (els: DesignElement[], trailEls: DesignElement[]): boolean => {
      for (const el of els) {
        if (el.id === parent.id) {
          chain.push(...trailEls);
          return true;
        }
        const kids = (el as { children?: DesignElement[] }).children;
        if (kids?.length && trail([...kids], [...trailEls, el])) return true;
      }
      return false;
    };
    trail(top, []);
    rootPath = [...chain.map((el) => String(el.name ?? "") || el.id), String(parent.name ?? "") || parent.id];
  }

  const types = filter.type
    ? new Set(Array.isArray(filter.type) ? filter.type : [filter.type])
    : null;
  const nameMatches = filter.name ? compileNameMatcher(filter.name, Boolean(filter.nameExact)) : null;
  const fillTokens = filter.fill ? resolveTokenIds(doc, filter.fill) : null;
  const tokenSet = filter.tokenId ? resolveTokenIds(doc, filter.tokenId) : null;
  const textNeedle = filter.textContains ? filter.textContains.toLowerCase() : null;
  const componentTargetIds = filter.componentId ? resolveComponentTargetIds(doc, filter.componentId) : null;
  const fontSizeRule: number | { min?: number; max?: number } | undefined =
    filter.fontSize !== undefined
      ? filter.fontSize
      : filter.fontSizeMin !== undefined || filter.fontSizeMax !== undefined
        ? {
            ...(filter.fontSizeMin !== undefined ? { min: filter.fontSizeMin } : {}),
            ...(filter.fontSizeMax !== undefined ? { max: filter.fontSizeMax } : {})
          }
        : undefined;
  let count = 0;

  const walk = (els: DesignElement[], parentId: string | null, ancestors: string[]) => {
    for (const el of els) {
      if (count >= maxHits) return;
      let ok = true;
      if (types && !types.has(el.type)) ok = false;
      if (ok && componentTargetIds) {
        const instCid = el.type === "instance" ? (el as InstanceElement).componentId : undefined;
        if (!instCid || !componentTargetIds.has(instCid)) ok = false;
      }
      if (ok && nameMatches && !nameMatches(String(el.name ?? ""))) ok = false;
      if (ok && filter.fill && fillTokens && !matchesFill(el, filter.fill, fillTokens)) ok = false;
      if (ok && tokenSet && !matchesToken(el, tokenSet)) ok = false;
      if (ok && filter.unlinkedFills && collectUnlinkedFillColors(el).length === 0) ok = false;
      if (ok && filter.unlinkedStrokes && collectUnlinkedStrokeColors(el).length === 0) ok = false;
      if (ok && fontSizeRule !== undefined && !matchesFontSize(el, fontSizeRule)) ok = false;
      if (ok && textNeedle !== null) {
        const content = el.type === "text" ? String((el as { content?: string }).content ?? "") : "";
        if (!content.toLowerCase().includes(textNeedle)) ok = false;
      }
      if (ok) {
        count += 1;
        onMatch(el, parentId, ancestors);
      }
      if (!filter.directChildren) {
        const ownChildren = (el as { children?: DesignElement[] }).children;
        if (ownChildren?.length) {
          walk(ownChildren, el.id, [...ancestors, String(el.name ?? "") || el.id]);
        } else if (el.type === "instance") {
          const inst = el as InstanceElement;
          const master = findMasterComponent(doc, inst.componentId) as ComponentElement | null;
          const derived = master ? resolveInstanceChildren(inst, master) : [];
          if (derived.length > 0) {
            walk(derived, el.id, [...ancestors, String(el.name ?? "") || el.id]);
          }
        }
      }
    }
  };

  walk(roots, rootParentId, rootPath);
}

function resolveComponentTargetIds(doc: DesignDocument, targetId: string): Set<string> {
  const clean = targetId.startsWith("#") ? targetId.slice(1) : targetId;
  const ids = new Set<string>([clean]);
  const scan = (els: readonly DesignElement[]) => {
    for (const el of els) {
      if (el.id === clean && el.type === "componentSet") {
        for (const child of (el as { children?: DesignElement[] }).children ?? []) {
          if (child.type === "component") ids.add(child.id);
        }
      }
      const kids = (el as { children?: DesignElement[] }).children;
      if (kids?.length) scan(kids);
    }
  };
  for (const page of doc.pages ?? []) scan(page.children ?? []);
  if (!doc.pages?.length) scan(getActivePage(doc).children ?? []);
  return ids;
}

export function queryNodesWithMeta(doc: DesignDocument, filter: NodeQueryFilter = {}): QueryNodesResult {
  const limit = Math.max(1, Math.min(500, filter.limit ?? 100));
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const includeFill = Boolean(filter.unlinkedFills || filter.fields?.includes("fill"));
  const includeStroke = Boolean(filter.unlinkedStrokes || filter.fields?.includes("stroke"));
  const hits: QueryNodeHit[] = [];
  let totalCount = 0;
  walkMatchingNodes(doc, filter, Number.MAX_SAFE_INTEGER, (el, parentId, path) => {
    const idx = totalCount;
    totalCount += 1;
    if (idx < offset || hits.length >= limit) return;
    const hit: QueryNodeHit = {
      id: el.id,
      name: String(el.name ?? ""),
      type: el.type,
      parentId,
      path,
      box: {
        x: Math.round(el.x * 100) / 100,
        y: Math.round(el.y * 100) / 100,
        width: Math.round(el.width * 100) / 100,
        height: Math.round(el.height * 100) / 100
      }
    };
    if (el.type === "text") {
      hit.text = String((el as { content?: string }).content ?? "").slice(0, 80);
    }
    if (includeFill) {
      const fill = primaryFillLabel(doc, el, Boolean(filter.unlinkedFills));
      if (fill) hit.fill = fill;
    }
    if (includeStroke) {
      const stroke = primaryStrokeLabel(doc, el, Boolean(filter.unlinkedStrokes));
      if (stroke) hit.stroke = stroke;
    }
    hits.push(hit);
  });
  return { hits, totalCount, truncated: offset + hits.length < totalCount };
}

export function queryNodes(doc: DesignDocument, filter: NodeQueryFilter = {}): QueryNodeHit[] {
  return queryNodesWithMeta(doc, filter).hits;
}

export function projectQueryHits(
  hits: readonly QueryNodeHit[],
  fields: readonly QueryField[]
): Array<Record<string, unknown>> {
  const keep = new Set<QueryField>(["id", ...fields]);
  return hits.map((hit) => {
    const row: Record<string, unknown> = { id: hit.id };
    if (keep.has("name")) row.name = hit.name;
    if (keep.has("type")) row.type = hit.type;
    if (keep.has("parentId")) row.parentId = hit.parentId;
    if (keep.has("path")) row.path = hit.path;
    if (keep.has("box")) row.box = hit.box;
    if (keep.has("text") && hit.text !== undefined) row.text = hit.text;
    if (keep.has("fill") && hit.fill !== undefined) row.fill = hit.fill;
    if (keep.has("stroke") && hit.stroke !== undefined) row.stroke = hit.stroke;
    return row;
  });
}

const MAX_GROUPS = 50;
const MAX_SAMPLE_IDS = 8;

export function queryNodesGrouped(
  doc: DesignDocument,
  filter: NodeQueryFilter & { groupBy: QueryGroupBy }
): QueryNodesGroupedResult {
  const buckets = new Map<string, { count: number; sampleIds: string[] }>();
  let total = 0;
  const addToBucket = (key: string, id: string) => {
    let entry = buckets.get(key);
    if (!entry) {
      entry = { count: 0, sampleIds: [] };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.sampleIds.length < MAX_SAMPLE_IDS && !entry.sampleIds.includes(id)) {
      entry.sampleIds.push(id);
    }
  };

  walkMatchingNodes(doc, filter, 2000, (el, parentId) => {
    total += 1;
    if (filter.groupBy === "type") {
      addToBucket(el.type, el.id);
    } else if (filter.groupBy === "parentId") {
      addToBucket(parentId ?? "(root)", el.id);
    } else if (filter.groupBy === "fontSize") {
      const size = resolvedFontSize(el);
      addToBucket(size !== undefined ? `${Math.round(size * 100) / 100}px` : "(non-text)", el.id);
    } else if (filter.groupBy === "stroke") {
      const keys = filter.unlinkedStrokes
        ? [...new Set(collectUnlinkedStrokeColors(el))]
        : (() => {
            const label = primaryStrokeLabel(doc, el, false);
            return label ? [label] : ["(none)"];
          })();
      for (const k of keys) addToBucket(k, el.id);
    } else if (filter.groupBy === "fill") {
      const keys = filter.unlinkedFills
        ? [...new Set(collectUnlinkedFillColors(el))]
        : (() => {
            const label = primaryFillLabel(doc, el, false);
            return label ? [label] : ["(none)"];
          })();
      for (const k of keys) addToBucket(k, el.id);
    }
  });

  const sorted: QueryNodeGroup[] = [...buckets.entries()]
    .map(([key, v]) => ({ key, count: v.count, sampleIds: v.sampleIds }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const maxGroups = filter.limit ? Math.max(1, Math.min(MAX_GROUPS, filter.limit)) : MAX_GROUPS;
  const groupsTruncated = sorted.length > maxGroups ? sorted.length - maxGroups : undefined;
  return {
    count: total,
    groupBy: filter.groupBy,
    groups: sorted.slice(0, maxGroups),
    ...(groupsTruncated ? { groupsTruncated } : {})
  };
}
