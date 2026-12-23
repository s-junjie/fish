import type { DesignDocument, DesignElement, Effect, Paint, Stroke } from "./types";
import { spellElement } from "./css-spelling";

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

function projectSingleSolidFill(fills: readonly Paint[], doc?: DesignDocument): string | undefined {
  if (fills.length !== 1) return undefined;
  const fill = fills[0];
  if (fill.type !== "solid" || fill.enabled === false) return undefined;
  if (fill.tokenId && doc?.tokens) {
    const tok = doc.tokens.find((t) => t.id === fill.tokenId);
    if (tok) return `$${tok.name}`;
  }
  return formatColorWithOpacity(fill.color, fill.opacity);
}

function projectSingleBorder(strokes: readonly Stroke[], doc?: DesignDocument): string | undefined {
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
    if (tok) color = `$${tok.name}`;
  }
  return `${s.width}px ${style} ${formatColorWithOpacity(color, s.opacity)}`;
}

function projectSingleShadow(effects: readonly Effect[]): string | undefined {
  if (effects.length !== 1) return undefined;
  const e = effects[0];
  if (e.enabled === false) return undefined;
  if (e.type !== "drop-shadow" && e.type !== "inner-shadow") return undefined;
  const inset = e.type === "inner-shadow" ? "inset " : "";
  const x = e.offset?.x ?? 0;
  const y = e.offset?.y ?? 0;
  const blur = e.blur ?? 0;
  const spread = e.spread ? ` ${e.spread}px` : "";
  return `${inset}${x}px ${y}px ${blur}px${spread} ${e.color}`;
}

export function toCssElementView(el: DesignElement, doc?: DesignDocument): Record<string, unknown> {
  const spelled = spellElement(el as unknown as Record<string, unknown>);
  const out: Record<string, unknown> = { ...spelled };

  const fills = (el as { fills?: Paint[] }).fills;
  if (Array.isArray(fills)) {
    if (fills.length === 0) {
      delete out.fills;
    } else {
      const solid = projectSingleSolidFill(fills, doc);
      if (solid !== undefined) {
        if (el.type === "text") {
          if (out.color === undefined) out.color = solid;
        } else {
          out.background = solid;
        }
        delete out.fills;
      }
    }
  }

  const strokes = el.strokes;
  if (Array.isArray(strokes)) {
    if (strokes.length === 0) {
      delete out.strokes;
    } else {
      const border = projectSingleBorder(strokes, doc);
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
      const shadow = projectSingleShadow(effects);
      if (shadow !== undefined) {
        const key = el.type === "text" && effects[0].type === "drop-shadow" ? "text-shadow" : "box-shadow";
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

  return out;
}
