import type { DesignDocument, DesignElement, Paint, Stroke } from "../../../../core/dsl/types";
import { colorTokenColor } from "../../../_host";
import { isObj } from "./op-primitives";
import type { OpStepResult } from "./core-ops";

interface ColorTarget {
  color: string;
  tokenId?: string;
}

interface RecolorStats {
  colors: number;
  elements: number;
  boundSkipped: number;
  styleSkipped: number;
}

type RecolorMap = Map<string, ColorTarget>;

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export function normalizeRecolorColor(raw: string): string | undefined {
  const value = raw.trim().toLowerCase();
  if (value === "transparent") return value;
  const match = HEX_COLOR.exec(value);
  if (!match) return undefined;
  const digits = match[1];
  if (digits.length === 3 || digits.length === 4) {
    return `#${[...digits].map((d) => d + d).join("")}`;
  }
  return value;
}

function slugOf(name: string): string {
  return name.trim().toLowerCase().replace(/[\s/]+/g, "-");
}

function resolveColorToken(doc: DesignDocument, ref: string): { id: string; color: string } | undefined {
  const clean = ref.trim().replace(/^\$/, "").trim();
  if (!clean) return undefined;
  const lower = clean.toLowerCase();
  const token = (doc.tokens ?? []).find(
    (t) =>
      t.type === "color" &&
      (t.id === clean || t.name.toLowerCase() === lower || slugOf(t.name) === lower)
  );
  if (!token || token.type !== "color") return undefined;
  const color = colorTokenColor(token, doc.activeTheme, doc.tokens);
  return color ? { id: token.id, color } : { id: token.id, color: "#000000" };
}

function buildMap(doc: DesignDocument, rawMap: unknown): { ok: true; map: RecolorMap } | { ok: false; error: string } {
  if (!isObj(rawMap)) return { ok: false, error: 'recolor needs "map": { "#RRGGBB": "#RRGGBB" | "$token", ... }' };
  const entries = Object.entries(rawMap);
  if (entries.length === 0) return { ok: false, error: "recolor `map` is empty" };
  const map: RecolorMap = new Map();
  for (const [from, toRaw] of entries) {
    const fromKey = normalizeRecolorColor(from);
    if (!fromKey) {
      return {
        ok: false,
        error: `recolor map key "${from}" is not a hex colour (write "#RRGGBB" / "#RGB" / "transparent")`
      };
    }
    if (typeof toRaw !== "string" || !toRaw.trim()) {
      return { ok: false, error: `recolor map value for "${from}" must be a hex colour or "$token"` };
    }
    const to = toRaw.trim();
    if (to.startsWith("$")) {
      const token = resolveColorToken(doc, to);
      if (!token) {
        const available = (doc.tokens ?? [])
          .filter((t) => t.type === "color")
          .slice(0, 8)
          .map((t) => `$${t.name}`)
          .join(", ");
        return {
          ok: false,
          error: `recolor target "${to}" names no colour token${available ? ` (available: ${available})` : ""}`
        };
      }
      map.set(fromKey, { color: token.color, tokenId: token.id });
      continue;
    }
    const toKey = normalizeRecolorColor(to);
    if (!toKey) {
      return { ok: false, error: `recolor target for "${from}" is "${to}", which is not a hex colour or $token` };
    }
    map.set(fromKey, { color: toKey });
  }
  return { ok: true, map };
}

function targetFor(map: RecolorMap, color: unknown): ColorTarget | undefined {
  if (typeof color !== "string") return undefined;
  const key = normalizeRecolorColor(color);
  return key ? map.get(key) : undefined;
}

function bindColor(
  holder: { color?: string; tokenId?: string },
  target: ColorTarget,
  includeBound: boolean,
  stats: RecolorStats
): { next: Record<string, unknown>; changed: boolean } | "bound" {
  if (holder.tokenId && !includeBound) {
    stats.boundSkipped += 1;
    return "bound";
  }
  if (holder.tokenId && includeBound && target.tokenId && holder.tokenId === target.tokenId) {
    return { next: holder as Record<string, unknown>, changed: false };
  }
  const next: Record<string, unknown> = { ...holder, color: target.color };
  if (target.tokenId) next.tokenId = target.tokenId;
  else delete next.tokenId;
  stats.colors += 1;
  return { next, changed: true };
}

function recolorPaint(paint: Paint, map: RecolorMap, includeBound: boolean, stats: RecolorStats): Paint | undefined {
  const any = paint as unknown as Record<string, unknown>;
  if (paint.type === "solid") {
    const target = targetFor(map, any.color);
    if (!target) return undefined;
    const bound = bindColor(any as { color?: string; tokenId?: string }, target, includeBound, stats);
    if (bound === "bound") return undefined;
    return bound.changed ? (bound.next as unknown as Paint) : undefined;
  }
  if (paint.type === "pattern") {
    let next: Record<string, unknown> | null = null;
    for (const key of ["foreground", "background"] as const) {
      const target = targetFor(map, any[key]);
      if (!target) continue;
      next ??= { ...any };
      next[key] = target.color;
      stats.colors += 1;
    }
    return next ? (next as unknown as Paint) : undefined;
  }
  if (
    paint.type === "linear-gradient" ||
    paint.type === "radial-gradient" ||
    paint.type === "angular-gradient" ||
    paint.type === "diamond-gradient"
  ) {
    let next: Record<string, unknown> | null = null;
    const stops = Array.isArray(any.stops) ? (any.stops as Array<Record<string, unknown>>) : undefined;
    if (stops && stops.length > 0) {
      let stopsChanged = false;
      const nextStops = stops.map((stop) => {
        const target = targetFor(map, stop.color);
        if (!target) return stop;
        const bound = bindColor(stop as { color?: string; tokenId?: string }, target, includeBound, stats);
        if (bound === "bound") return stop;
        if (!bound.changed) return stop;
        stopsChanged = true;
        return bound.next;
      });
      if (!stopsChanged) return undefined;
      return {
        ...any,
        from: (nextStops[0] as { color?: string }).color ?? any.from,
        to: (nextStops[nextStops.length - 1] as { color?: string }).color ?? any.to,
        stops: nextStops
      } as unknown as Paint;
    }
    for (const key of ["from", "to"] as const) {
      const target = targetFor(map, any[key]);
      if (!target) continue;
      next ??= { ...any };
      next[key] = target.color;
      stats.colors += 1;
    }
    return next ? (next as unknown as Paint) : undefined;
  }
  return undefined;
}

function recolorStroke(stroke: Stroke, map: RecolorMap, includeBound: boolean, stats: RecolorStats): Stroke | undefined {
  const any = stroke as unknown as Record<string, unknown>;
  const paint = any.paint;
  if (isObj(paint)) {
    const changedPaint = recolorPaint(paint as unknown as Paint, map, includeBound, stats);
    return changedPaint ? ({ ...any, paint: changedPaint } as unknown as Stroke) : undefined;
  }
  const target = targetFor(map, any.color);
  if (!target) return undefined;
  const bound = bindColor(any as { color?: string; tokenId?: string }, target, includeBound, stats);
  if (bound === "bound" || !bound.changed) return undefined;
  return bound.next as unknown as Stroke;
}

function recolorEffect(effect: unknown, map: RecolorMap, includeBound: boolean, stats: RecolorStats): unknown {
  if (!isObj(effect)) return undefined;
  if (effect.type !== "drop-shadow" && effect.type !== "inner-shadow") return undefined;
  const target = targetFor(map, effect.color);
  if (!target) return undefined;
  const bound = bindColor(effect as { color?: string; tokenId?: string }, target, includeBound, stats);
  if (bound === "bound" || !bound.changed) return undefined;
  return bound.next;
}

function recolorElement(
  el: DesignElement,
  map: RecolorMap,
  includeBound: boolean,
  stats: RecolorStats
): DesignElement {
  const any = el as unknown as Record<string, unknown>;
  let next: Record<string, unknown> | null = null;
  const ensure = () => (next ??= { ...any });

  const fills = Array.isArray(any.fills) ? (any.fills as Paint[]) : undefined;
  if (fills && fills.length > 0) {
    if (typeof any.fillStyleId === "string" && any.fillStyleId) {
      stats.styleSkipped += 1;
    } else {
      let changed = false;
      const nextFills = fills.map((paint) => {
        const p = recolorPaint(paint, map, includeBound, stats);
        if (!p) return paint;
        changed = true;
        return p;
      });
      if (changed) {
        ensure().fills = nextFills;
        if (includeBound && typeof next!.fillStyleId === "string") delete next!.fillStyleId;
      }
    }
  }

  const strokes = Array.isArray(any.strokes) ? (any.strokes as Stroke[]) : undefined;
  if (strokes && strokes.length > 0) {
    if (typeof any.strokeStyleId === "string" && any.strokeStyleId) {
      stats.styleSkipped += 1;
    } else {
      let changed = false;
      const nextStrokes = strokes.map((stroke) => {
        const s = recolorStroke(stroke, map, includeBound, stats);
        if (!s) return stroke;
        changed = true;
        return s;
      });
      if (changed) {
        ensure().strokes = nextStrokes;
        if (includeBound && typeof next!.strokeStyleId === "string") delete next!.strokeStyleId;
      }
    }
  }

  const effects = Array.isArray(any.effects) ? (any.effects as unknown[]) : undefined;
  if (effects && effects.length > 0) {
    let changed = false;
    const nextEffects = effects.map((effect) => {
      const e = recolorEffect(effect, map, includeBound, stats);
      if (!e) return effect;
      changed = true;
      return e;
    });
    if (changed) ensure().effects = nextEffects;
  }

  if (Array.isArray(any.spans)) {
    let changed = false;
    const nextSpans = (any.spans as Array<Record<string, unknown>>).map((span) => {
      const style = isObj(span.style) ? span.style : null;
      const target = style ? targetFor(map, style.color) : undefined;
      if (!style || !target) return span;
      stats.colors += 1;
      changed = true;
      return { ...span, style: { ...style, color: target.color } };
    });
    if (changed) ensure().spans = nextSpans;
  }

  return next ? (next as unknown as DesignElement) : el;
}

export function applyRecolorOp(args: {
  doc: DesignDocument;
  els: DesignElement[];
  targetId: string | undefined;
  raw: Record<string, unknown>;
  commit: (els: DesignElement[]) => DesignDocument;
  fail: (detail: string, id?: string) => OpStepResult;
}): OpStepResult {
  const { doc, els, targetId, raw, commit, fail } = args;
  const built = buildMap(doc, raw.map);
  if (!built.ok) return fail(built.error, targetId);
  const includeBound = raw.includeBound === true;
  const stats: RecolorStats = { colors: 0, elements: 0, boundSkipped: 0, styleSkipped: 0 };
  let firstChangedId: string | undefined;

  const walk = (el: DesignElement, inside: boolean): DesignElement => {
    const here = inside || (targetId !== undefined && el.id === targetId);
    const recolored = here ? recolorElement(el, built.map, includeBound, stats) : el;
    if (recolored !== el) {
      stats.elements += 1;
      if (!firstChangedId) firstChangedId = recolored.id;
    }
    let next = recolored;
    const kids = (next as { children?: DesignElement[] }).children;
    if (Array.isArray(kids) && kids.length > 0) {
      let kidsChanged = false;
      const nextKids = kids.map((child) => {
        const mapped = walk(child, here);
        if (mapped !== child) kidsChanged = true;
        return mapped;
      });
      if (kidsChanged) next = { ...next, children: nextKids } as DesignElement;
    }
    return next;
  };

  const nextEls = els.map((el) => walk(el, targetId === undefined));
  if (stats.colors === 0) {
    const notes = recolorSkipNotes(stats);
    return {
      doc,
      outcome: {
        op: "recolor",
        ok: true,
        detail: "recolor matched 0 colour(s) — nothing changed",
        ...(targetId ? { id: targetId } : {}),
        ...(notes.length > 0 ? { notes } : {})
      }
    };
  }

  const notes = recolorSkipNotes(stats);
  const detail = `recolored ${stats.colors} colour slot(s) across ${stats.elements} element(s)`;
  return {
    doc: commit(nextEls),
    outcome: {
      op: "recolor",
      ok: true,
      detail,
      id: targetId ?? firstChangedId,
      ...(notes.length > 0 ? { notes } : {})
    }
  };
}

function recolorSkipNotes(stats: RecolorStats): string[] {
  const notes: string[] = [];
  if (stats.boundSkipped > 0) {
    notes.push(`${stats.boundSkipped} token-bound colour(s) left unchanged; pass "includeBound": true to rewrite them`);
  }
  if (stats.styleSkipped > 0) {
    notes.push(`${stats.styleSkipped} paint-style-bound element(s) skipped; edit the style or pass "includeBound": true`);
  }
  return notes;
}
