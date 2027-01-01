import type { FishCommentsDocument } from "../../../core/comments/types";
import type { ComponentOverride, DesignDocument, DesignElement, Paint, TextElement } from "../../../core/dsl/types";
import { countElements, declaresFallback, findPage, flattenElements, getActivePage, splitFontStack } from "../../_host";

export type ReconComponentSlot = {
  id: string;
  name?: string;
  type: string;
  text?: string;
};

export type Recon = {
  components: {
    id: string;
    name: string;
    page?: string;
    uses: number;
    slots?: ReconComponentSlot[];
  }[];
  sets: {
    id: string;
    name: string;
    page?: string;
    variants: number;
    uses: number;
    properties: string[];
  }[];
  styles: { id: string; name: string; styleType: string; bound: number }[];
  styleGaps: { paint: number; text: number; stroke: number; effect: number };
  tokenBound: { paint: number; text: number; stroke: number; effect: number };
  tokens: { color: string[]; number: string[] };
  tokenValues?: Record<string, string | number>;
  tokenValuesTruncated?: number;
  modes?: {
    activeTheme?: string;
    themes?: string[];
    activeNumberMode?: string;
    numberModes?: string[];
  };
  shaders?: { id: string; name: string }[];
  codeModules?: { id: string; name: string; lang: string; props?: string[] }[];
  assets: {
    id: string;
    name: string;
    width?: number;
    height?: number;
    usedBy?: { id: string; name: string }[];
  }[];
  fonts: { family: string; weight?: number | string; src: boolean; fallback: boolean }[];
  pages: number;
  elements: number;
};

export interface BriefOutlineNode {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  childCount?: number;
  childrenTruncated?: number;
  children?: BriefOutlineNode[];
}

export interface SceneBrief {
  version: string;
  activePage: { id: string; name: string };
  scopedPage?: { id: string; name: string };
  pages: Array<{ id: string; name: string; elementCount: number; active?: boolean }>;
  background?: Paint;
  canvas?: DesignDocument["canvas"];
  recon: Recon;
  outline: BriefOutlineNode[];
  outlineTruncated?: number;
  selection: Array<{ id: string; name: string; type: string; width: number; height: number }>;
  viewport?: { x: number; y: number; width: number; height: number; zoom: number };
  openComments: Array<{ id: string; elementId?: string; messages: number; preview: string }>;
}

const MAX_RECON_SLOTS = 8;

function hasImageFill(el: Record<string, unknown>): boolean {
  return Array.isArray(el.fills) && el.fills.some((f) => f && typeof f === "object" && (f as { type?: unknown }).type === "image");
}

function collectComponentSlots(children: DesignElement[] | undefined): ReconComponentSlot[] {
  const textSlots: ReconComponentSlot[] = [];
  const otherSlots: ReconComponentSlot[] = [];
  const walk = (els: DesignElement[] | undefined) => {
    for (const el of els ?? []) {
      const any = el as unknown as Record<string, unknown>;
      const id = String(any.id ?? "");
      const name = typeof any.name === "string" && any.name.trim() ? any.name.trim() : undefined;
      if (id) {
        if (any.type === "text") {
          const raw = typeof any.content === "string" ? any.content.replace(/\s+/g, " ").trim() : "";
          const text = raw ? (raw.length > 32 ? `${raw.slice(0, 32)}…` : raw) : undefined;
          textSlots.push({ id, ...(name ? { name } : {}), type: "text", ...(text ? { text } : {}) });
        } else if (any.type === "instance" || hasImageFill(any)) {
          otherSlots.push({ id, ...(name ? { name } : {}), type: String(any.type) });
        }
      }
      walk((any.children as DesignElement[] | undefined) ?? undefined);
    }
  };
  walk(children);
  return [...textSlots, ...otherSlots].slice(0, MAX_RECON_SLOTS);
}

export function reconDocument(doc: DesignDocument): Recon {
  const components: Array<Recon["components"][number] & { order: number }> = [];
  const sets: Array<Recon["sets"][number] & { variantIds: string[]; order: number }> = [];
  const seen = new Set<string>();
  const instanceUses = new Map<string, number>();
  const styleUse = new Map<string, number>();
  const assetUses = new Map<string, Map<string, string>>();
  const recordAssetUse = (assetId: unknown, elId: string, elName: string) => {
    if (typeof assetId !== "string" || !assetId || !elId) return;
    let map = assetUses.get(assetId);
    if (!map) {
      map = new Map<string, string>();
      assetUses.set(assetId, map);
    }
    if (!map.has(elId)) map.set(elId, elName);
  };
  const styleGaps: Recon["styleGaps"] = { paint: 0, text: 0, stroke: 0, effect: 0 };
  const tokenBound: Recon["tokenBound"] = { paint: 0, text: 0, stroke: 0, effect: 0 };
  const bound = (styleId: unknown) => {
    if (typeof styleId === "string" && styleId) styleUse.set(styleId, (styleUse.get(styleId) ?? 0) + 1);
  };
  const paints = (v: unknown): boolean => Array.isArray(v) && v.length > 0;
  const namesColorToken = (p: unknown): boolean => {
    if (!p || typeof p !== "object") return false;
    const paint = p as { tokenId?: unknown; stops?: unknown };
    if (typeof paint.tokenId === "string" && paint.tokenId) return true;
    return Array.isArray(paint.stops) && paint.stops.some(namesColorToken);
  };
  const hasBindings = (v: unknown): boolean =>
    Boolean(v) && typeof v === "object" && Object.keys(v as object).length > 0;

  const walk = (els: DesignElement[] | undefined, pageName?: string) => {
    for (const el of els ?? []) {
      const any = el as unknown as Record<string, unknown>;
      const id = String(any.id ?? "");
      const elName = String(any.name ?? "");
      if (typeof any.assetId === "string" && any.assetId) recordAssetUse(any.assetId, id, elName);
      if (Array.isArray(any.fills)) {
        for (const fill of any.fills as Array<{ assetId?: unknown }>) {
          if (fill && typeof fill.assetId === "string") recordAssetUse(fill.assetId, id, elName);
        }
      }
      if (any.type === "instance" && typeof any.componentId === "string" && any.componentId) {
        instanceUses.set(any.componentId, (instanceUses.get(any.componentId) ?? 0) + 1);
      }
      if (id && !seen.has(id)) {
        seen.add(id);
        if (any.type === "component") {
          const slots = collectComponentSlots((any.children as DesignElement[] | undefined) ?? undefined);
          components.push({
            id,
            name: String(any.name ?? ""),
            ...(pageName ? { page: pageName } : {}),
            uses: 0,
            ...(slots.length > 0 ? { slots } : {}),
            order: components.length
          });
        } else if (any.type === "componentSet") {
          const kids = (any.children ?? []) as Record<string, unknown>[];
          const props = new Set<string>();
          const variantIds: string[] = [];
          for (const k of kids) {
            if (typeof k.id === "string" && k.id) variantIds.push(k.id);
            for (const p of Object.keys((k.variantProperties ?? {}) as Record<string, unknown>)) {
              props.add(p);
            }
          }
          sets.push({
            id,
            name: String(any.name ?? ""),
            ...(pageName ? { page: pageName } : {}),
            variants: kids.length,
            uses: 0,
            properties: [...props],
            variantIds,
            order: sets.length
          });
        }
      }
      bound(any.fillStyleId);
      bound(any.strokeStyleId);
      bound(any.effectStyleId);
      if (any.type === "text") {
        bound(any.textStyleId);
        if (!any.textStyleId) {
          if (hasBindings(any.tokenBindings)) tokenBound.text += 1;
          else styleGaps.text += 1;
        }
      } else if (!any.fillStyleId && paints(any.fills)) {
        if ((any.fills as unknown[]).some(namesColorToken)) tokenBound.paint += 1;
        else styleGaps.paint += 1;
      }
      if (!any.strokeStyleId && paints(any.strokes)) {
        const rows = any.strokes as { tokenId?: unknown; paint?: unknown }[];
        if (rows.some((s) => (typeof s?.tokenId === "string" && s.tokenId) || namesColorToken(s?.paint))) {
          tokenBound.stroke += 1;
        } else {
          styleGaps.stroke += 1;
        }
      }
      if (!any.effectStyleId && paints(any.effects)) {
        const rows = any.effects as { tokenId?: unknown; tokenBindings?: unknown }[];
        if (rows.some((e) => (typeof e?.tokenId === "string" && e.tokenId) || hasBindings(e?.tokenBindings))) {
          tokenBound.effect += 1;
        } else {
          styleGaps.effect += 1;
        }
      }
      for (const o of (any.overrides as ComponentOverride[] | undefined) ?? []) {
        if (o.property.endsWith("StyleId") && typeof o.value === "string") bound(o.value);
        if (o.property === "assetId" && typeof o.value === "string") recordAssetUse(o.value, id, elName);
        if (o.property === "fills" && Array.isArray(o.value)) {
          for (const fill of o.value as Array<{ assetId?: unknown }>) {
            if (fill && typeof fill.assetId === "string") recordAssetUse(fill.assetId, id, elName);
          }
        }
      }
      walk((any.children as DesignElement[] | undefined) ?? undefined, pageName);
    }
  };

  const multiPage = (doc.pages?.length ?? 0) > 1;
  for (const p of doc.pages ?? []) walk(p.children, multiPage ? (p.name ?? p.id) : undefined);

  const resolvedComponents: Recon["components"] = components
    .map(({ order, ...comp }) => ({ ...comp, uses: instanceUses.get(comp.id) ?? 0, order }))
    .sort((a, b) => b.uses - a.uses || a.order - b.order)
    .map(({ order: _order, ...comp }) => comp);
  const resolvedSets: Recon["sets"] = sets
    .map(({ variantIds, order, ...set }) => ({
      ...set,
      uses:
        (instanceUses.get(set.id) ?? 0) +
        variantIds.reduce((sum, vid) => sum + (instanceUses.get(vid) ?? 0), 0),
      order
    }))
    .sort((a, b) => b.uses - a.uses || a.order - b.order)
    .map(({ order: _order, ...set }) => set);

  const styles: Recon["styles"] = (doc.styles ?? []).map((s) => ({
    id: s.id,
    name: String(s.name ?? ""),
    styleType: s.styleType,
    bound: styleUse.get(s.id) ?? 0
  }));
  const tokens: Recon["tokens"] = { color: [], number: [] };
  const tokenValues: Record<string, string | number> = {};
  const allTokens = doc.tokens ?? [];
  for (const t of allTokens) {
    (t.type === "color" ? tokens.color : tokens.number).push(t.name);
    if (Object.keys(tokenValues).length < 40) {
      const val = t.value;
      tokenValues[t.name] =
        typeof val === "string" || typeof val === "number"
          ? val
          : `$${val.ref}`;
    }
  }
  const tokenValuesTruncated = allTokens.length > 40 ? allTokens.length - 40 : undefined;

  const themes = (doc.modes ?? []).map((m) => m.id);
  const numberModes = (doc.numberModes ?? []).map((m) => m.id);
  const hasModes = Boolean(
    themes.length > 0 || numberModes.length > 0 || doc.activeTheme || doc.activeNumberMode
  );
  const modes = hasModes
    ? {
        ...(doc.activeTheme ? { activeTheme: doc.activeTheme } : {}),
        ...(themes.length > 0 ? { themes } : {}),
        ...(doc.activeNumberMode ? { activeNumberMode: doc.activeNumberMode } : {}),
        ...(numberModes.length > 0 ? { numberModes } : {})
      }
    : undefined;
  const shaders =
    doc.shaders && doc.shaders.length > 0
      ? doc.shaders.map((s) => ({ id: s.id, name: s.name }))
      : undefined;
  const codeModules =
    doc.codeModules && doc.codeModules.length > 0
      ? doc.codeModules.map((m) => ({
          id: m.id,
          name: m.name,
          lang: m.lang,
          ...(m.props && m.props.length > 0 ? { props: m.props.map((p) => p.name) } : {})
        }))
      : undefined;

  const fallbackFamilies = familiesWithFallback(doc);

  return {
    components: resolvedComponents,
    sets: resolvedSets,
    styles,
    styleGaps,
    tokenBound,
    tokens,
    ...(Object.keys(tokenValues).length > 0 ? { tokenValues } : {}),
    ...(tokenValuesTruncated ? { tokenValuesTruncated } : {}),
    ...(modes ? { modes } : {}),
    ...(shaders ? { shaders } : {}),
    ...(codeModules ? { codeModules } : {}),
    assets: (() => {
      const deduped = new Map<
        string,
        { id: string; name: string; width?: number; height?: number; usedBy?: { id: string; name: string }[] }
      >();
      for (const a of doc.assets ?? []) {
        if (!a?.id) continue;
        const prev = deduped.get(a.id);
        const w = typeof a.width === "number" && a.width > 0 ? a.width : prev?.width;
        const h = typeof a.height === "number" && a.height > 0 ? a.height : prev?.height;
        const usesMap = assetUses.get(a.id);
        const usedBy =
          usesMap && usesMap.size > 0
            ? [...usesMap.entries()].slice(0, 6).map(([uid, uname]) => ({ id: uid, name: uname }))
            : undefined;
        deduped.set(a.id, {
          id: a.id,
          name: prev?.name || a.name,
          ...(w !== undefined ? { width: w } : {}),
          ...(h !== undefined ? { height: h } : {}),
          ...(usedBy ? { usedBy } : {})
        });
      }
      return [...deduped.values()];
    })(),
    fonts: (doc.fonts ?? []).map((f) => ({
      family: f.family,
      ...(f.weight !== undefined ? { weight: f.weight } : {}),
      src: Boolean(f.src),
      fallback: declaresFallback(f.family) || splitFontStack(f.family).some((n) => fallbackFamilies.has(n.toLowerCase()))
    })),
    pages: doc.pages?.length || 1,
    elements: countElements(doc)
  };
}

function familiesWithFallback(doc: DesignDocument): Set<string> {
  const out = new Set<string>();
  const roots = doc.pages?.length ? doc.pages.flatMap((page) => page.children ?? []) : getActivePage(doc).children ?? [];
  for (const el of flattenElements(roots)) {
    if (el.type !== "text") continue;
    const text = el as TextElement;
    const stacks = [text.style?.fontFamily, ...(text.spans ?? []).map((span) => span?.style?.fontFamily)];
    for (const stack of stacks) {
      if (!declaresFallback(stack)) continue;
      for (const name of splitFontStack(stack)) out.add(name.toLowerCase());
    }
  }
  return out;
}

function outlineNode(el: DesignElement, depth: number, maxDepth: number, maxBranch: number): BriefOutlineNode {
  const children = (el as { children?: DesignElement[] }).children;
  const node: BriefOutlineNode = {
    id: el.id,
    name: el.name ?? "",
    type: el.type,
    x: Math.round(el.x * 100) / 100,
    y: Math.round(el.y * 100) / 100,
    width: Math.round(el.width * 100) / 100,
    height: Math.round(el.height * 100) / 100
  };
  if (children?.length) {
    node.childCount = children.length;
    if (depth < maxDepth) {
      node.children = children.slice(0, maxBranch).map((c) => outlineNode(c, depth + 1, maxDepth, maxBranch));
      if (children.length > maxBranch) node.childrenTruncated = children.length - maxBranch;
    }
  }
  return node;
}

export function buildSceneBrief(
  doc: DesignDocument,
  opts: {
    selectedIds?: ReadonlySet<string>;
    comments?: FishCommentsDocument;
    viewport?: { x: number; y: number; width: number; height: number; zoom: number } | null;
    maxDepth?: number;
    maxTopLayers?: number;
    pageId?: string;
  } = {}
): SceneBrief {
  const docActive = getActivePage(doc);
  const target = opts.pageId ? (findPage(doc, opts.pageId) ?? docActive) : docActive;
  const page = target;
  const maxDepth = opts.maxDepth ?? 2;
  const maxTop = opts.maxTopLayers ?? 30;
  const topChildren = page.children ?? [];
  const outline = topChildren.slice(0, maxTop).map((el) => outlineNode(el, 1, maxDepth, 16));
  const outlineTruncated = topChildren.length > maxTop ? topChildren.length - maxTop : undefined;
  const selectedSet = opts.selectedIds ?? new Set<string>();
  const selection =
    selectedSet.size > 0
      ? flattenElements(page.children ?? [])
          .filter((el) => selectedSet.has(el.id))
          .map((el) => ({
            id: el.id,
            name: el.name ?? "",
            type: el.type,
            width: Math.round(el.width * 100) / 100,
            height: Math.round(el.height * 100) / 100
          }))
      : [];
  const openComments = (opts.comments?.threads ?? [])
    .filter((t) => t.status === "open" && t.pageId === page.id)
    .slice(0, 12)
    .map((t) => ({
      id: t.id,
      ...(t.target.elementId ? { elementId: t.target.elementId } : {}),
      messages: t.messages.length,
      preview: (t.messages[0]?.content ?? "").slice(0, 120)
    }));

  const rawPages = doc.pages && doc.pages.length > 0 ? doc.pages : [docActive];
  const pages = rawPages.map((p) => ({
    id: p.id,
    name: p.name ?? p.id,
    elementCount: flattenElements(p.children ?? []).length,
    ...(p.id === docActive.id ? { active: true } : {})
  }));

  const bg = page.background ?? page.canvas?.background ?? doc.canvas?.background;
  const rawCanvas = page.canvas ?? doc.canvas;
  const boundedCanvas =
    rawCanvas && (rawCanvas.width !== undefined || rawCanvas.height !== undefined)
      ? {
          ...(rawCanvas.width !== undefined ? { width: rawCanvas.width } : {}),
          ...(rawCanvas.height !== undefined ? { height: rawCanvas.height } : {})
        }
      : undefined;

  return {
    version: doc.version,
    activePage: { id: docActive.id, name: docActive.name ?? docActive.id },
    ...(page.id !== docActive.id ? { scopedPage: { id: page.id, name: page.name ?? page.id } } : {}),
    pages,
    ...(bg ? { background: bg } : {}),
    ...(boundedCanvas ? { canvas: boundedCanvas } : {}),
    recon: reconDocument(doc),
    outline,
    ...(outlineTruncated ? { outlineTruncated } : {}),
    selection,
    ...(selectedSet.size === 0 && opts.viewport
      ? {
          viewport: {
            x: Math.round(opts.viewport.x),
            y: Math.round(opts.viewport.y),
            width: Math.round(opts.viewport.width),
            height: Math.round(opts.viewport.height),
            zoom: Math.round(opts.viewport.zoom * 100) / 100
          }
        }
      : {}),
    openComments
  };
}
