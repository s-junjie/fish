import type { DesignDocument, DesignElement, DesignToken, Effect, ElementStateStyle, InstanceElement } from "../../../../core/dsl/types";
import { toCssElementView } from "../../../../core/dsl/css-view";
import { formatLiquidGlassCss, formatTearCss } from "./effect-shorthands";
import { formatSelectorId, type PrintFlatDslOptions } from "./types";

const SKIP_KEYS = new Set(["id", "type", "name", "children", "tokenBindings", "visible", "hover", "pressed"]);

function extractCssEffects(effects: readonly Effect[]): {
  backdropFilter: string | null;
  tear: string | null;
  boxShadow: string | null;
  rest: Effect[];
} {
  const backdropParts: string[] = [];
  const tearParts: string[] = [];
  const shadowParts: string[] = [];
  const rest: Effect[] = [];

  for (const e of effects) {
    if (e.enabled === false) {
      rest.push(e);
      continue;
    }
    if (e.type === "backdrop-blur" && e.blur > 0) {
      const cssBlur = Math.round((e.blur / 2) * 100) / 100;
      backdropParts.push(`blur(${cssBlur}px)`);
      continue;
    }
    if (e.type === "liquid-glass") {
      backdropParts.push(formatLiquidGlassCss(e));
      continue;
    }
    if (e.type === "tear") {
      tearParts.push(formatTearCss(e));
      continue;
    }
    if ((e.type === "drop-shadow" || e.type === "inner-shadow") && !e.blendMode && !e.tokenId) {
      const inset = e.type === "inner-shadow" ? "inset " : "";
      const x = e.offset?.x ?? 0;
      const y = e.offset?.y ?? 0;
      const blur = e.blur ?? 0;
      const spread = e.spread ? ` ${e.spread}px` : "";
      shadowParts.unshift(`${inset}${x}px ${y}px ${blur}px${spread} ${e.color}`);
      continue;
    }
    rest.push(e);
  }

  return {
    backdropFilter: backdropParts.length > 0 ? backdropParts.join(" ") : null,
    tear: tearParts.length > 0 ? tearParts.join(", ") : null,
    boxShadow: shadowParts.length > 0 ? shadowParts.join(", ") : null,
    rest
  };
}

function sanitizeTokenIdsForExport(value: unknown, tokenIdToName: ReadonlyMap<string, string>): unknown {
  if (tokenIdToName.size === 0 || value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeTokenIdsForExport(item, tokenIdToName));
  }
  const obj = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "tokenId" && typeof v === "string") {
      out[k] = tokenIdToName.get(v) ?? v;
    } else if (k === "tokenBindings" && v && typeof v === "object" && !Array.isArray(v)) {
      const nextBindings: Record<string, unknown> = {};
      for (const [bk, bv] of Object.entries(v as Record<string, unknown>)) {
        nextBindings[bk] = typeof bv === "string" ? (tokenIdToName.get(bv) ?? bv) : bv;
      }
      out[k] = nextBindings;
    } else {
      out[k] = sanitizeTokenIdsForExport(v, tokenIdToName);
    }
  }
  return out;
}

function buildTokenIdToNameMap(doc?: DesignDocument): Map<string, string> {
  const map = new Map<string, string>();
  for (const t of doc?.tokens ?? []) {
    if (t.id && t.name) map.set(t.id, t.name);
  }
  return map;
}

function formatValue(key: string, value: unknown, tokenIdToName?: ReadonlyMap<string, string>): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    if (key === "content" || key === "srcdoc" || key === "d") return JSON.stringify(value);
    if (/^[A-Za-z0-9_#%.,:/()\s-]+$/.test(value) && !value.includes("\n") && value.trim() === value) {
      return value;
    }
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (key === "width" || key === "height" || key === "gap" || key === "border-radius" || key === "font-size") {
      return `${value}px`;
    }
    return String(value);
  }
  if (typeof value === "boolean") return String(value);
  if (key === "padding" && Array.isArray(value)) {
    return value.map((v) => `${v}px`).join(" ");
  }
  const sanitized = tokenIdToName && tokenIdToName.size > 0 ? sanitizeTokenIdsForExport(value, tokenIdToName) : value;
  return JSON.stringify(sanitized);
}

function printStateBlock(
  el: DesignElement,
  pseudo: ":hover" | ":active",
  state: ElementStateStyle,
  doc?: DesignDocument,
  tokenIdToName?: ReadonlyMap<string, string>
): string | null {
  const synthetic = {
    id: el.id,
    type: el.type,
    x: 0,
    y: 0,
    width: el.width,
    height: el.height,
    ...state
  } as unknown as DesignElement;
  const view = { ...toCssElementView(synthetic, doc, { tokenFormat: "var" }) };
  delete view.x;
  delete view.y;
  delete view.width;
  delete view.height;
  if (Array.isArray(view.effects)) {
    const extracted = extractCssEffects(view.effects as Effect[]);
    if (extracted.backdropFilter && view["backdrop-filter"] === undefined) view["backdrop-filter"] = extracted.backdropFilter;
    if (extracted.tear && view.tear === undefined) view.tear = extracted.tear;
    if (extracted.boxShadow && view["box-shadow"] === undefined && view["text-shadow"] === undefined) {
      view["box-shadow"] = extracted.boxShadow;
    }
    if (extracted.rest.length === 0) delete view.effects;
    else view.effects = extracted.rest;
  }
  const lines: string[] = [];
  for (const [key, val] of Object.entries(view)) {
    if (SKIP_KEYS.has(key) || key === "sizing" || key === "style") continue;
    const formatted = formatValue(key, val, tokenIdToName);
    if (formatted !== null) lines.push(`  ${key}: ${formatted};`);
  }
  if (lines.length === 0) return null;
  return [`${formatSelectorId(el.id)}${pseudo} {`, ...lines, "}"].join("\n");
}

function printTokens(tokens: readonly DesignToken[]): string[] {
  if (tokens.length === 0) return [];
  const blocks: string[] = [];
  const baseLines = tokens.map((t) => {
    const val = t.type === "number" ? `${t.value}px` : String(t.value);
    return `  --${t.name}: ${val};`;
  });
  blocks.push([":root {", ...baseLines, "}"].join("\n"));

  const colorModes = new Set<string>();
  const numberModes = new Set<string>();
  for (const t of tokens) {
    if (!t.modes) continue;
    for (const m of Object.keys(t.modes)) {
      if (t.type === "number") numberModes.add(m);
      else colorModes.add(m);
    }
  }
  for (const mode of colorModes) {
    const modeLines: string[] = [];
    for (const t of tokens) {
      if (t.type === "number") continue;
      const mv = t.modes?.[mode];
      if (mv !== undefined) modeLines.push(`  --${t.name}: ${String(mv)};`);
    }
    if (modeLines.length > 0) {
      blocks.push([`:root[theme="${mode}"] {`, ...modeLines, "}"].join("\n"));
    }
  }
  for (const mode of numberModes) {
    const modeLines: string[] = [];
    for (const t of tokens) {
      if (t.type !== "number") continue;
      const mv = t.modes?.[mode];
      if (mv !== undefined) modeLines.push(`  --${t.name}: ${mv}px;`);
    }
    if (modeLines.length > 0) {
      blocks.push([`:root[number-mode="${mode}"] {`, ...modeLines, "}"].join("\n"));
    }
  }
  return blocks;
}

export function printElementsToFlatDsl(
  elements: readonly DesignElement[],
  doc?: DesignDocument,
  opts?: PrintFlatDslOptions
): string {
  const maxNodes = opts?.maxNodes ?? 200;
  const maxDepth = opts?.maxDepth ?? Infinity;
  const tokenIdToName = buildTokenIdToNameMap(doc);
  const chunks: string[] = [];

  if (opts?.page) {
    chunks.push(`@page ${JSON.stringify(opts.page)};`);
  }
  if (opts?.includeTokens && doc?.tokens?.length) {
    chunks.push(...printTokens(doc.tokens));
  }

  let count = 0;
  let truncated = false;

  const visit = (el: DesignElement, depth: number) => {
    if (count >= maxNodes) {
      truncated = true;
      return;
    }
    count += 1;
    const view = { ...toCssElementView(el, doc, { tokenFormat: "var" }) };

    if (Array.isArray(view.effects)) {
      const extracted = extractCssEffects(view.effects as Effect[]);
      if (extracted.backdropFilter && view["backdrop-filter"] === undefined) {
        view["backdrop-filter"] = extracted.backdropFilter;
      }
      if (extracted.tear && view.tear === undefined) {
        view.tear = extracted.tear;
      }
      if (extracted.boxShadow && view["box-shadow"] === undefined && view["text-shadow"] === undefined) {
        view[el.type === "text" ? "text-shadow" : "box-shadow"] = extracted.boxShadow;
      }
      if (extracted.rest.length === 0) delete view.effects;
      else view.effects = extracted.rest;
    }

    const sizing =
      view.sizing && typeof view.sizing === "object" && !Array.isArray(view.sizing)
        ? (view.sizing as Record<string, unknown>)
        : undefined;
    const sizingManagedW = typeof sizing?.width === "string";
    const sizingManagedH = typeof sizing?.height === "string";

    const children = (el as { children?: DesignElement[] }).children;
    const printableChildren = Array.isArray(children) && depth < maxDepth ? children : [];
    const isInstanceBlock = el.type === "instance" && typeof (el as InstanceElement).componentId === "string";
    const lines: string[] = [];
    if (isInstanceBlock) {
      const compId = (el as InstanceElement).componentId;
      lines.push(`@instance ${formatSelectorId(el.id)} of ${formatSelectorId(compId)} {`);
    } else {
      const namePart = el.name ? ` ${JSON.stringify(el.name)}` : "";
      lines.push(`${formatSelectorId(el.id)} ${el.type}${namePart} {`);
    }

    if (el.visible === false) lines.push(`  display: none;`);
    for (const [key, val] of Object.entries(view)) {
      if (SKIP_KEYS.has(key)) continue;
      if (isInstanceBlock && (key === "componentId" || key === "overrides")) continue;
      if (key === "style" && typeof val === "object" && val !== null) continue;
      if (key === "width" && sizingManagedW) continue;
      if (key === "height" && sizingManagedH) continue;
      if (key === "sizing" && typeof val === "object" && val !== null) {
        const s = val as Record<string, unknown>;
        if (typeof s.width === "string") lines.push(`  width: ${s.width};`);
        if (typeof s.height === "string") lines.push(`  height: ${s.height};`);
        continue;
      }
      const formatted = formatValue(key, val, tokenIdToName);
      if (formatted !== null) lines.push(`  ${key}: ${formatted};`);
    }
    if (isInstanceBlock) {
      const overrides = (el as InstanceElement).overrides ?? [];
      if (overrides.length > 0) {
        const grouped = new Map<string, Array<{ property: string; value: unknown }>>();
        for (const ov of overrides) {
          const list = grouped.get(ov.targetId) ?? [];
          list.push({ property: ov.property, value: ov.value });
          grouped.set(ov.targetId, list);
        }
        for (const [targetId, props] of grouped.entries()) {
          const ovLines: string[] = [];
          for (const { property, value } of props) {
            const formatted = formatValue(property, value, tokenIdToName);
            if (formatted !== null) ovLines.push(`    ${property}: ${formatted};`);
          }
          if (ovLines.length > 0) {
            lines.push(`  override ${JSON.stringify(targetId)} {`);
            lines.push(...ovLines);
            lines.push(`  }`);
          }
        }
      }
    }
    if (printableChildren.length > 0) {
      lines.push(`  children: ${printableChildren.map((c) => formatSelectorId(c.id)).join(", ")};`);
    } else if (Array.isArray(children) && children.length > 0 && depth >= maxDepth) {
      lines.push(`  /* ${children.length} child node(s) omitted at maxDepth=${maxDepth} */`);
    }
    lines.push("}");
    chunks.push(lines.join("\n"));

    if (el.hover) {
      const hoverBlock = printStateBlock(el, ":hover", el.hover, doc, tokenIdToName);
      if (hoverBlock) chunks.push(hoverBlock);
    }
    if (el.pressed) {
      const activeBlock = printStateBlock(el, ":active", el.pressed, doc, tokenIdToName);
      if (activeBlock) chunks.push(activeBlock);
    }

    for (const child of printableChildren) {
      visit(child, depth + 1);
    }
  };

  for (const el of elements) {
    visit(el, 0);
  }
  if (truncated) {
    chunks.push(`/* truncated at maxNodes=${maxNodes} */`);
  }
  return chunks.join("\n\n");
}
