import type { DesignDocument, DesignElement, DesignToken, Effect, GradientStop, Paint } from "../../../../core/dsl/types";
import { toCssElementView } from "../../../../core/dsl/css-view";
import { formatSelectorId, type PrintFlatDslOptions } from "./types";

const SKIP_KEYS = new Set(["id", "type", "name", "children", "tokenBindings", "visible"]);

function formatStopColor(color: string, tokenId: string | undefined, doc?: DesignDocument): string {
  if (tokenId && doc?.tokens) {
    const tok = doc.tokens.find((t) => t.id === tokenId);
    if (tok) return `var(--${tok.name})`;
  }
  return color;
}

function formatGradientStops(
  stops: readonly GradientStop[] | undefined,
  from: string,
  to: string,
  fromOffset: number | undefined,
  toOffset: number | undefined,
  doc?: DesignDocument
): string {
  if (stops && stops.length >= 2) {
    return stops
      .map((s) => `${formatStopColor(s.color, s.tokenId, doc)} ${Math.round(s.offset * 1000) / 10}%`)
      .join(", ");
  }
  const fOff = Math.round((fromOffset ?? 0) * 1000) / 10;
  const tOff = Math.round((toOffset ?? 1) * 1000) / 10;
  return `${from} ${fOff}%, ${to} ${tOff}%`;
}

function projectSingleGradientFill(fills: readonly Paint[], doc?: DesignDocument): string | null {
  if (fills.length !== 1) return null;
  const f = fills[0];
  if (f.enabled === false) return null;
  if (f.opacity !== undefined && f.opacity < 1) return null;
  if (f.blendMode) return null;
  if (f.type === "linear-gradient") {
    const angle = Number.isFinite(f.angle) ? Math.round(f.angle * 10) / 10 : 90;
    const stops = formatGradientStops(f.stops, f.from, f.to, f.fromOffset, f.toOffset, doc);
    return `linear-gradient(${angle}deg, ${stops})`;
  }
  if (f.type === "radial-gradient") {
    const stops = formatGradientStops(f.stops, f.from, f.to, f.fromOffset, f.toOffset, doc);
    const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
    const headParts: string[] = [];
    if (f.rx !== undefined || f.ry !== undefined || f.radius !== undefined) {
      const rx = f.rx ?? f.radius ?? 0.5;
      const ry = f.ry ?? f.radius ?? 0.5;
      headParts.push(`${pct(rx)} ${pct(ry)}`);
    }
    if (f.center && (f.center.x !== 0.5 || f.center.y !== 0.5 || headParts.length > 0)) {
      headParts.push(`at ${pct(f.center.x)} ${pct(f.center.y)}`);
    }
    return headParts.length > 0 ? `radial-gradient(${headParts.join(" ")}, ${stops})` : `radial-gradient(${stops})`;
  }
  return null;
}

function extractBackdropBlur(effects: readonly Effect[]): { css: string | null; rest: Effect[] } {
  const activeBlurs = effects.filter(
    (e): e is Extract<Effect, { type: "backdrop-blur" }> => e.type === "backdrop-blur" && e.enabled !== false && e.blur > 0
  );
  if (activeBlurs.length === 0) return { css: null, rest: [...effects] };
  const blur = Math.round((activeBlurs[activeBlurs.length - 1].blur / 2) * 100) / 100;
  const rest = effects.filter((e) => !(e.type === "backdrop-blur" && e.enabled !== false && e.blur > 0));
  return { css: `blur(${blur}px)`, rest };
}

function formatValue(key: string, value: unknown): string | null {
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
  return JSON.stringify(value);
}

function printTokens(tokens: readonly DesignToken[]): string[] {
  if (tokens.length === 0) return [];
  const blocks: string[] = [];
  const baseLines = tokens.map((t) => {
    const val = t.type === "number" ? `${t.value}px` : String(t.value);
    return `  --${t.name}: ${val};`;
  });
  blocks.push([":root {", ...baseLines, "}"].join("\n"));

  const modeNames = new Set<string>();
  for (const t of tokens) {
    if (t.modes) for (const m of Object.keys(t.modes)) modeNames.add(m);
  }
  for (const mode of modeNames) {
    const modeLines: string[] = [];
    for (const t of tokens) {
      const mv = t.modes?.[mode];
      if (mv !== undefined) {
        const val = t.type === "number" ? `${mv}px` : String(mv);
        modeLines.push(`  --${t.name}: ${val};`);
      }
    }
    if (modeLines.length > 0) {
      blocks.push([`:root[theme="${mode}"] {`, ...modeLines, "}"].join("\n"));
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
    const view = { ...toCssElementView(el, doc) };

    if (Array.isArray(view.fills) && view.background === undefined) {
      const grad = projectSingleGradientFill(view.fills as Paint[], doc);
      if (grad) {
        view.background = grad;
        delete view.fills;
      }
    }
    if (Array.isArray(view.effects) && view["backdrop-filter"] === undefined) {
      const extracted = extractBackdropBlur(view.effects as Effect[]);
      if (extracted.css) {
        view["backdrop-filter"] = extracted.css;
        if (extracted.rest.length === 0) delete view.effects;
        else view.effects = extracted.rest;
      }
    }

    const sizing =
      view.sizing && typeof view.sizing === "object" && !Array.isArray(view.sizing)
        ? (view.sizing as Record<string, unknown>)
        : undefined;
    const sizingManagedW = typeof sizing?.width === "string";
    const sizingManagedH = typeof sizing?.height === "string";

    const children = (el as { children?: DesignElement[] }).children;
    const printableChildren = Array.isArray(children) && depth < maxDepth ? children : [];
    const lines: string[] = [];
    const namePart = el.name ? ` ${JSON.stringify(el.name)}` : "";
    lines.push(`${formatSelectorId(el.id)} ${el.type}${namePart} {`);

    if (el.visible === false) lines.push(`  display: none;`);
    for (const [key, val] of Object.entries(view)) {
      if (SKIP_KEYS.has(key)) continue;
      if (key === "style" && typeof val === "object" && val !== null) continue;
      if (key === "width" && sizingManagedW) continue;
      if (key === "height" && sizingManagedH) continue;
      if (key === "sizing" && typeof val === "object" && val !== null) {
        const s = val as Record<string, unknown>;
        if (typeof s.width === "string") lines.push(`  width: ${s.width};`);
        if (typeof s.height === "string") lines.push(`  height: ${s.height};`);
        continue;
      }
      const formatted = formatValue(key, val);
      if (formatted !== null) lines.push(`  ${key}: ${formatted};`);
    }
    if (printableChildren.length > 0) {
      lines.push(`  children: ${printableChildren.map((c) => formatSelectorId(c.id)).join(", ")};`);
    } else if (Array.isArray(children) && children.length > 0 && depth >= maxDepth) {
      lines.push(`  /* ${children.length} child node(s) omitted at maxDepth=${maxDepth} */`);
    }
    lines.push("}");
    chunks.push(lines.join("\n"));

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
