import type { DesignDocument, DesignElement, Effect, GradientStop, Paint, Stroke } from "./types";
import { spellElement } from "./css-spelling";
import { tokenSlugOf } from "./normalize/token-var-bridge";

export interface CssViewOptions {
  tokenFormat?: "dollar" | "var";
}

export function formatTokenRef(name: string, opts?: CssViewOptions): string {
  if (opts?.tokenFormat === "var") {
    const slug = tokenSlugOf(name);
    return `var(--${slug || name})`;
  }
  return `$${name}`;
}

function formatColorWithOpacity(color: string, opacity: number | undefined): string {
  if (opacity === undefined || opacity >= 1) return color;
  const alpha = Math.round(opacity * 1000) / 1000;
  if (color.startsWith("#")) {
    const hex = color.slice(1);
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
    }
  }
  return color;
}

function formatStopColor(color: string, tokenId: string | undefined, doc?: DesignDocument, opts?: CssViewOptions): string {
  if (tokenId && doc?.tokens) {
    const tok = doc.tokens.find((t) => t.id === tokenId);
    if (tok) return formatTokenRef(tok.name, opts);
  }
  return color;
}

function formatGradientStops(
  stops: readonly GradientStop[] | undefined,
  from: string,
  to: string,
  fromOffset: number | undefined,
  toOffset: number | undefined,
  doc?: DesignDocument,
  opts?: CssViewOptions
): string {
  if (stops && stops.length >= 2) {
    return stops
      .map((s) => `${formatStopColor(s.color, s.tokenId, doc, opts)} ${Math.round(s.offset * 1000) / 10}%`)
      .join(", ");
  }
  const fOff = Math.round((fromOffset ?? 0) * 1000) / 10;
  const tOff = Math.round((toOffset ?? 1) * 1000) / 10;
  return `${from} ${fOff}%, ${to} ${tOff}%`;
}

function projectSinglePaintLayer(fill: Paint, doc?: DesignDocument, opts?: CssViewOptions): string | undefined {
  if (fill.enabled === false) return undefined;
  if (fill.blendMode) return undefined;
  if (fill.type === "solid") {
    if (fill.tokenId && doc?.tokens) {
      const tok = doc.tokens.find((t) => t.id === fill.tokenId);
      if (tok) return formatTokenRef(tok.name, opts);
    }
    return formatColorWithOpacity(fill.color, fill.opacity);
  }
  if (fill.opacity !== undefined && fill.opacity < 1) return undefined;
  if (fill.type === "linear-gradient") {
    const angle = Number.isFinite(fill.angle) ? Math.round(fill.angle * 10) / 10 : 90;
    const stops = formatGradientStops(fill.stops, fill.from, fill.to, fill.fromOffset, fill.toOffset, doc, opts);
    return `linear-gradient(${angle}deg, ${stops})`;
  }
  if (fill.type === "radial-gradient") {
    const stops = formatGradientStops(fill.stops, fill.from, fill.to, fill.fromOffset, fill.toOffset, doc, opts);
    const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
    const headParts: string[] = [];
    if (fill.rx !== undefined || fill.ry !== undefined || fill.radius !== undefined) {
      const rx = fill.rx ?? fill.radius ?? 0.5;
      const ry = fill.ry ?? fill.radius ?? 0.5;
      headParts.push(`${pct(rx)} ${pct(ry)}`);
    }
    if (fill.center && (fill.center.x !== 0.5 || fill.center.y !== 0.5 || headParts.length > 0)) {
      headParts.push(`at ${pct(fill.center.x)} ${pct(fill.center.y)}`);
    }
    return headParts.length > 0 ? `radial-gradient(${headParts.join(" ")}, ${stops})` : `radial-gradient(${stops})`;
  }
  return undefined;
}

function projectFills(fills: readonly Paint[], doc?: DesignDocument, opts?: CssViewOptions): string | undefined {
  if (fills.length === 0) return undefined;
  const layers: string[] = [];
  for (let i = fills.length - 1; i >= 0; i -= 1) {
    const projected = projectSinglePaintLayer(fills[i], doc, opts);
    if (projected === undefined) return undefined;
    layers.push(projected);
  }
  return layers.join(", ");
}

function projectSingleBorder(strokes: readonly Stroke[], doc?: DesignDocument, opts?: CssViewOptions): string | undefined {
  if (strokes.length !== 1) return undefined;
  const s = strokes[0];
  if (s.enabled === false) return undefined;
  if (s.align !== undefined && s.align !== "inside") return undefined;
  if (s.side !== undefined && s.side !== "all") return undefined;
  if (s.dashArray && s.dashArray.length > 0) return undefined;
  const style = s.style ?? "solid";
  let color = s.color ?? "#000000";
  if (s.tokenId && doc?.tokens) {
    const tok = doc.tokens.find((t) => t.id === s.tokenId);
    if (tok) color = formatTokenRef(tok.name, opts);
  }
  return `${s.width}px ${style} ${formatColorWithOpacity(color, s.opacity)}`;
}

function formatShadowEffect(e: Extract<Effect, { type: "drop-shadow" | "inner-shadow" }>): string {
  const inset = e.type === "inner-shadow" ? "inset " : "";
  const x = e.offset?.x ?? 0;
  const y = e.offset?.y ?? 0;
  const blur = e.blur ?? 0;
  const spread = e.spread ? ` ${e.spread}px` : "";
  return `${inset}${x}px ${y}px ${blur}px${spread} ${e.color}`;
}

function projectShadows(effects: readonly Effect[]): string | undefined {
  if (effects.length === 0) return undefined;
  const out: string[] = [];
  for (let i = effects.length - 1; i >= 0; i -= 1) {
    const e = effects[i];
    if (e.enabled === false) return undefined;
    if (e.type !== "drop-shadow" && e.type !== "inner-shadow") return undefined;
    if (e.blendMode || e.tokenId) return undefined;
    out.push(formatShadowEffect(e));
  }
  return out.join(", ");
}

const HTML_REF_PREFIX = "fish-html:";

function resolveSrcdocRef(value: unknown, doc?: DesignDocument): string | undefined {
  if (typeof value !== "string" || !value.startsWith(HTML_REF_PREFIX)) return undefined;
  const resolved = doc?.htmlSources?.[value.slice(HTML_REF_PREFIX.length)]?.text;
  return resolved ? resolved : undefined;
}

function expandNestedHtmlSrcdocs(nodes: unknown[], doc: DesignDocument): unknown[] {
  let changed = false;
  const mapped = nodes.map((node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return node;
    const rec = node as Record<string, unknown>;
    let next = rec;
    if (rec.type === "html") {
      const resolved = resolveSrcdocRef(rec.srcdoc, doc);
      if (resolved !== undefined) {
        next = { ...next, srcdoc: resolved };
        changed = true;
      }
    }
    if (Array.isArray(next.children)) {
      const nextChildren = expandNestedHtmlSrcdocs(next.children, doc);
      if (nextChildren !== next.children) {
        next = { ...next, children: nextChildren };
        changed = true;
      }
    }
    return next;
  });
  return changed ? mapped : nodes;
}

export function toCssElementView(
  el: DesignElement,
  doc?: DesignDocument,
  opts?: CssViewOptions
): Record<string, unknown> {
  const spelled = spellElement(el as unknown as Record<string, unknown>);
  const out: Record<string, unknown> = { ...spelled };

  const fills = (el as { fills?: Paint[] }).fills;
  if (Array.isArray(fills)) {
    if (fills.length === 0) {
      delete out.fills;
    } else if (el.type === "text" && fills.length === 1 && fills[0].type === "solid") {
      const solid = projectSinglePaintLayer(fills[0], doc, opts);
      if (solid !== undefined) {
        if (out.color === undefined) out.color = solid;
        delete out.fills;
      }
    } else if (el.type !== "text") {
      const bg = projectFills(fills, doc, opts);
      if (bg !== undefined) {
        out.background = bg;
        delete out.fills;
      }
    }
  }

  const strokes = el.strokes;
  if (Array.isArray(strokes)) {
    if (strokes.length === 0) {
      delete out.strokes;
    } else {
      const border = projectSingleBorder(strokes, doc, opts);
      if (border !== undefined) {
        out.border = border;
        delete out.strokes;
      }
    }
  }

  const effects = el.effects;
  if (Array.isArray(effects)) {
    if (effects.length === 0) {
      delete out.effects;
    } else {
      const shadow = projectShadows(effects);
      if (shadow !== undefined) {
        const key = el.type === "text" && effects.every((e) => e.type === "drop-shadow") ? "text-shadow" : "box-shadow";
        out[key] = shadow;
        delete out.effects;
      }
    }
  }

  if (out.sizing && typeof out.sizing === "object" && !Array.isArray(out.sizing)) {
    const s = { ...(out.sizing as Record<string, unknown>) };
    if (s.width === "fixed") delete s.width;
    if (s.height === "fixed") delete s.height;
    if (Object.keys(s).length === 0) delete out.sizing;
    else out.sizing = s;
  }

  if (el.tokenBindings && doc?.tokens?.length) {
    const tokenById = new Map(doc.tokens.map((t) => [t.id, t]));
    const refFor = (id: string | undefined): string | undefined => {
      if (!id) return undefined;
      const tok = tokenById.get(id);
      return tok ? formatTokenRef(tok.name, opts) : undefined;
    };
    const bindings = el.tokenBindings;
    const directMap: ReadonlyArray<readonly [string, string]> = [
      ["gap", "gap"],
      ["row-gap", "row-gap"],
      ["rowGap", "row-gap"],
      ["column-gap", "column-gap"],
      ["columnGap", "column-gap"],
      ["width", "width"],
      ["height", "height"],
      ["borderRadius", "border-radius"],
      ["border-radius", "border-radius"],
      ["borderTopLeftRadius", "border-top-left-radius"],
      ["border-top-left-radius", "border-top-left-radius"],
      ["borderTopRightRadius", "border-top-right-radius"],
      ["border-top-right-radius", "border-top-right-radius"],
      ["borderBottomRightRadius", "border-bottom-right-radius"],
      ["border-bottom-right-radius", "border-bottom-right-radius"],
      ["borderBottomLeftRadius", "border-bottom-left-radius"],
      ["border-bottom-left-radius", "border-bottom-left-radius"],
      ["padding", "padding"],
      ["strokeWidth", "stroke-width"],
      ["stroke-width", "stroke-width"],
      ["fontSize", "font-size"],
      ["font-size", "font-size"],
      ["lineHeight", "line-height"],
      ["line-height", "line-height"],
      ["letterSpacing", "letter-spacing"],
      ["letter-spacing", "letter-spacing"]
    ];
    for (const [bindKey, cssKey] of directMap) {
      const ref = refFor(bindings[bindKey]);
      if (ref !== undefined) out[cssKey] = ref;
    }
    const padSideMap: ReadonlyArray<readonly [string, string, number]> = [
      ["paddingTop", "padding-top", 0],
      ["paddingRight", "padding-right", 1],
      ["paddingBottom", "padding-bottom", 2],
      ["paddingLeft", "padding-left", 3]
    ];
    const boundPadSides: Array<{ cssKey: string; index: number; ref: string }> = [];
    for (const [camel, kebab, index] of padSideMap) {
      const ref = refFor(bindings[camel] ?? bindings[kebab]);
      if (ref !== undefined) boundPadSides.push({ cssKey: kebab, index, ref });
    }
    if (boundPadSides.length > 0 && !bindings.padding) {
      if (Array.isArray(out.padding) && out.padding.length === 4) {
        const tuple = out.padding.map((v) => (typeof v === "number" ? `${v}px` : String(v)));
        for (const side of boundPadSides) tuple[side.index] = side.ref;
        out.padding = tuple.join(" ");
      } else if (typeof out.padding === "number") {
        const tuple = [0, 1, 2, 3].map(() => `${out.padding}px`);
        for (const side of boundPadSides) tuple[side.index] = side.ref;
        out.padding = tuple.join(" ");
      } else {
        for (const side of boundPadSides) out[side.cssKey] = side.ref;
      }
    }
  }

  if (doc?.htmlSources) {
    if (el.type === "html") {
      const resolved = resolveSrcdocRef(out.srcdoc, doc);
      if (resolved !== undefined) out.srcdoc = resolved;
    }
    if (Array.isArray(out.children)) {
      out.children = expandNestedHtmlSrcdocs(out.children, doc);
    }
  }

  return out;
}
