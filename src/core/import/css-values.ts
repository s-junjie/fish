import { composeColorAlpha, parseColorAlpha } from "../geometry/color-utils";
import { readAffine, type AffineFields } from "../geometry/affine";
import { parseCssWideColor } from "../geometry/css-color-space";
import { linearGradientLineLength } from "../geometry/gradient-utils";
import { angleDegrees } from "../dsl/normalize/transform";
import type { ColorFilter, GradientStop, Paint } from "../dsl/types";
import { splitTopLevel } from "./split";

const HEX = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export interface CssColor {
  color: string;
  opacity?: number;
}

export function parseCssColor(raw: string): CssColor | null {
  const value = raw.trim().toLowerCase();
  if (!value || value === "transparent" || value === "rgba(0, 0, 0, 0)") return null;

  if (value.startsWith("#")) {
    if (value.length === 4) {
      return { color: `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`.toUpperCase() };
    }
    if (value.length === 7) return { color: value.toUpperCase() };
    if (value.length === 9) {
      const alpha = parseInt(value.slice(7, 9), 16) / 255;
      return { color: value.slice(0, 7).toUpperCase(), ...(alpha < 1 ? { opacity: alpha } : {}) };
    }
    return null;
  }

  const match = /^rgba?\(([^)]+)\)$/.exec(value);
  if (match) {
    const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      const [r, g, b, a] = parts;
      if (a !== undefined && a === 0) return null;
      return {
        color: `#${HEX(r)}${HEX(g)}${HEX(b)}`.toUpperCase(),
        ...(a !== undefined && a < 1 ? { opacity: a } : {})
      };
    }
  }

  return parseCssWideColor(value);
}

export function px(raw: string): number | undefined {
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : undefined;
}

const ABSOLUTE_UNITS = /^(?:\d+\.?\d*|\.\d+)(?:px|pt|pc|in|cm|mm|q)$/i;

export function absolutePx(raw: string): number | undefined {
  const value = raw.trim();
  if (value === "0") return 0;
  if (!ABSOLUTE_UNITS.test(value)) return undefined;
  return px(value);
}

export function parseObjectPosition(raw: string): { x: number; y: number } | undefined {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return undefined;
  const axis = (token: string): number | undefined => {
    if (token === "left" || token === "top") return 0;
    if (token === "right" || token === "bottom") return 1;
    if (token === "center") return 0.5;
    if (token.endsWith("%")) {
      const n = parseFloat(token);
      return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : undefined;
    }
    return undefined;
  };
  const x = parts.length === 2 && isVerticalKeyword(parts[0]) ? axis(parts[1]) : axis(parts[0]);
  const y = parts.length === 1 ? 0.5 : isVerticalKeyword(parts[0]) ? axis(parts[0]) : axis(parts[1]);
  if (x === undefined || y === undefined) return undefined;
  return { x, y };
}

function isVerticalKeyword(token: string): boolean {
  return token === "top" || token === "bottom";
}

function stopOffset(raw: string, axisLength: number): number | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return undefined;
  if (value.endsWith("%")) return n / 100;
  if (value.endsWith("px") && axisLength > 0) return n / axisLength;
  return n;
}

function radialLineLength(width: number, height: number): number {
  return Math.hypot(width, height) / 2;
}

function splitTop(raw: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of raw) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function parseStops(raw: string, axisLength: number): GradientStop[] {
  const stops: Array<{ color: string; offset: number | null }> = [];
  for (const part of splitTop(raw)) {
    const tokens = splitTopLevel(part.trim());
    if (tokens.length === 0) continue;
    const offsets: number[] = [];
    while (tokens.length > 1) {
      const parsedOffset = stopOffset(tokens[tokens.length - 1], axisLength);
      if (parsedOffset === undefined) break;
      offsets.unshift(parsedOffset);
      tokens.pop();
    }
    const colour = stopColor(tokens.join(" "));
    if (colour === null) continue;
    if (offsets.length === 0) stops.push({ color: colour, offset: null });
    else for (const off of offsets) stops.push({ color: colour, offset: off });
  }
  return spaceStops(stops);
}

function spaceStops(raw: Array<{ color: string; offset: number | null }>): GradientStop[] {
  const n = raw.length;
  if (n === 0) return [];
  const offsets = raw.map((s) => s.offset);
  if (offsets[0] === null) offsets[0] = 0;
  if (n > 1 && offsets[n - 1] === null) offsets[n - 1] = 1;

  let positioned = 0;
  for (let i = 1; i < n; i++) {
    if (offsets[i] !== null) {
      positioned = i;
      continue;
    }
    let next = i + 1;
    while (next < n && offsets[next] === null) next++;
    const from = offsets[positioned] as number;
    const to = next < n ? (offsets[next] as number) : 1;
    offsets[i] = from + ((to - from) * (i - positioned)) / (next - positioned);
  }

  let floor = 0;
  return raw.map((s, i) => {
    floor = Math.max(floor, offsets[i] as number);
    return { color: s.color, offset: Math.round(floor * 1e4) / 1e4 };
  });
}

export function isFullyTransparent(value: string): boolean {
  const v = value.trim().toLowerCase();
  if (v === "transparent" || v === "#0000" || v === "#00000000") return true;
  return parseCssWideColor(value)?.opacity === 0;
}

function stopColor(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (parseCssColor(value) === null) return isFullyTransparent(value) ? "#00000000" : null;
  const { hex6, alphaPct } = parseColorAlpha(value);
  return composeColorAlpha(hex6, alphaPct).toUpperCase();
}

function leadingColor(part: string): string {
  const match = /^(?:rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}|[a-zA-Z]+)/.exec(part.trim());
  return match ? match[0] : part.trim().split(/\s+/)[0] ?? "";
}

export function paintFromBackgroundImage(
  raw: string,
  width: number,
  height: number
): Paint | null {
  const value = raw.trim();
  if (!value || value === "none") return null;

  const linear = /^linear-gradient\(([\s\S]*)\)$/.exec(value);
  if (linear) {
    const parts = splitTop(linear[1]);
    if (parts.length < 2) return null;

    let angle = 180;
    let from = 0;
    const direction = parts[0];
    if (/^(?:-?[\d.]+deg|to\s)/.test(direction)) {
      from = 1;
      angle = /deg$/.test(direction) ? parseFloat(direction) : angleFromSide(direction, { width, height });
    }
    const stops = parseStops(parts.slice(from).join(", "), linearGradientLineLength(width, height, angle));
    if (stops.length < 2) return null;
    return {
      type: "linear-gradient",
      from: stops[0].color,
      to: stops[stops.length - 1].color,
      angle,
      stops
    };
  }

  const radial = /^radial-gradient\(([\s\S]*)\)$/.exec(value);
  if (radial) {
    const args = splitTop(radial[1]);
    const colourParts = args.filter((p) => stopColor(leadingColor(p)) !== null);
    const stops = parseStops(colourParts.join(", "), radialLineLength(width, height));
    if (stops.length < 2) return null;
    const centre = gradientCentre(args[0] ? args[0].split(/\s+/) : []);
    return {
      type: "radial-gradient",
      from: stops[0].color,
      to: stops[stops.length - 1].color,
      stops,
      ...(centre ? { center: centre } : {})
    };
  }

  const conic = /^conic-gradient\(([\s\S]*)\)$/.exec(value);
  if (conic) {
    let rest = conic[1].trim();
    let angle = 0;
    const from = /^from\s+([^\s,]+)\s*/i.exec(rest);
    if (from) {
      const parsedAngle = angleDegrees(from[1]);
      if (parsedAngle !== undefined) {
        angle = parsedAngle;
        rest = rest.slice(from[0].length);
      }
    }
    let centre: { x: number; y: number } | undefined;
    const at = /^at\s+([^,]+?)\s*,\s*/i.exec(rest);
    if (at) {
      centre = gradientCentre(["at", ...at[1].trim().split(/\s+/)]);
      rest = rest.slice(at[0].length);
    }
    const stops = parseStops(rest, 1);
    if (stops.length < 2) return null;
    return {
      type: "angular-gradient",
      from: stops[0].color,
      to: stops[stops.length - 1].color,
      angle,
      stops,
      ...(centre ? { center: centre } : {})
    };
  }

  return null;
}

export function angleFromSide(side: string, box?: { width: number; height: number }): number {
  const tokens = side.trim().split(/\s+/).filter((t) => t !== "to");
  const has = (word: string): boolean => tokens.includes(word);
  const vertical = has("top") ? -1 : has("bottom") ? 1 : 0;
  const horizontal = has("left") ? -1 : has("right") ? 1 : 0;

  if (!vertical && !horizontal) return 180;
  if (!vertical) return horizontal > 0 ? 90 : 270;
  if (!horizontal) return vertical > 0 ? 180 : 0;

  const width = Math.abs(box?.width ?? 0);
  const height = Math.abs(box?.height ?? 0);
  if (width <= 0 || height <= 0) {
    return horizontal > 0 ? (vertical > 0 ? 135 : 45) : vertical > 0 ? 225 : 315;
  }
  const deg = (Math.atan2(horizontal * width, -vertical * height) * 180) / Math.PI;
  return Math.round(((deg + 360) % 360) * 100) / 100;
}

function gradientCentre(args: string[]): { x: number; y: number } | undefined {
  const at = args.indexOf("at");
  if (at < 0) return undefined;
  const parts = args.slice(at + 1).join(" ").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return undefined;
  const fraction = (raw: string): number | undefined => {
    const value = raw.trim();
    if (value.endsWith("%")) {
      const n = Number.parseFloat(value);
      return Number.isFinite(n) ? n / 100 : undefined;
    }
    const keyed: Record<string, number> = { left: 0, center: 0.5, right: 1, top: 0, bottom: 1 };
    const hit = keyed[value];
    if (hit !== undefined) return hit;
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? clamp(n / 100, 0, 1) : undefined;
  };
  if (parts.length === 1) {
    const p = parts[0];
    if (p === "top" || p === "bottom") return { x: 0.5, y: fraction(p)! };
    const x = fraction(p);
    return x === undefined ? undefined : { x, y: 0.5 };
  }
  const verticalFirst = parts[0] === "top" || parts[0] === "bottom";
  const x = fraction(verticalFirst ? parts[1] : parts[0]);
  const y = fraction(verticalFirst ? parts[0] : parts[1]);
  return x === undefined || y === undefined ? undefined : { x, y };
}

export function backgroundImageUrls(raw: string): string[] {
  const urls: string[] = [];
  for (const match of raw.matchAll(/url\((["']?)([^"')]+)\1\)/g)) urls.push(match[2]);
  return urls;
}

export function backgroundLayers(raw: string): string[] {
  const value = raw.trim();
  if (!value || value === "none") return [];
  return splitTop(value);
}


export interface ParsedShadow {
  inset: boolean;
  color: string;
  offsetX: number;
  offsetY: number;
  blur: number;
  spread: number;
}

function lengthOf(token: string): number | undefined {
  const match = /^(-?[\d.]+)(px|rem)?$/i.exec(token);
  if (!match) return undefined;
  const n = parseFloat(match[1]);
  if (!Number.isFinite(n)) return undefined;
  return match[2]?.toLowerCase() === "rem" ? n * 16 : n;
}

export function parseBoxShadows(raw: string): ParsedShadow[] {
  const value = raw.trim();
  if (!value || value === "none") return [];
  const out: ParsedShadow[] = [];
  for (const part of splitTop(value)) {
    const inset = /(^|\s)inset(\s|$)/.test(part);
    const lengths: number[] = [];
    const colour: string[] = [];
    for (const token of splitTopLevel(part.replace(/(^|\s)inset(\s|$)/g, " ").trim())) {
      const n = lengthOf(token);
      if (n !== undefined && lengths.length < 4) lengths.push(n);
      else colour.push(token);
    }
    if (lengths.length < 2) continue;
    out.push({
      inset,
      color: colour.join(" ") || "rgba(0, 0, 0, 0.25)",
      offsetX: lengths[0],
      offsetY: lengths[1],
      blur: Math.max(0, lengths[2] ?? 0),
      spread: lengths[3] ?? 0
    });
  }
  return out;
}


export interface ParsedFilter {
  filter?: ColorFilter;
  blur?: number;
  shadows: ParsedShadow[];
  unsupported: string[];
}

const ratio = (raw: string): number | undefined => {
  const value = raw.trim();
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return undefined;
  return value.endsWith("%") ? n / 100 : n;
};

export function parseFilterValue(raw: string | undefined): ParsedFilter {
  const value = (raw ?? "").trim();
  const out: ParsedFilter = { shadows: [], unsupported: [] };
  if (!value || value === "none") return out;
  const filter: ColorFilter = {};
  for (const match of value.matchAll(/([a-z-]+)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    const name = match[1];
    const args = match[2].trim();
    switch (name) {
      case "brightness": {
        const v = ratio(args);
        if (v !== undefined) filter.brightness = v;
        break;
      }
      case "contrast": {
        const v = ratio(args);
        if (v !== undefined) filter.contrast = v;
        break;
      }
      case "saturate": {
        const v = ratio(args);
        if (v !== undefined) filter.saturation = v;
        break;
      }
      case "hue-rotate": {
        const v = px(args);
        if (v !== undefined) filter.hueRotate = v;
        break;
      }
      case "grayscale": {
        const v = ratio(args);
        if (v !== undefined) filter.grayscale = v;
        break;
      }
      case "invert": {
        const v = ratio(args);
        if (v !== undefined) filter.invert = v;
        break;
      }
      case "blur": {
        const v = px(args);
        if (v !== undefined) out.blur = Math.max(0, v * 2);
        break;
      }
      case "drop-shadow": {
        const [shadow] = parseBoxShadows(args);
        if (shadow) out.shadows.push(shadow);
        break;
      }
      default:
        out.unsupported.push(name);
    }
  }
  if (Object.keys(filter).length > 0) out.filter = filter;
  return out;
}


export function affineFromTransform(raw: string): AffineFields | undefined {
  const value = raw.trim();
  if (!value || value === "none") return undefined;
  const match = /^matrix\(([^)]+)\)$/.exec(value);
  if (!match) return undefined;
  const parts = match[1].split(",").map((s) => parseFloat(s.trim()));
  if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n))) return undefined;
  const [a, b, c, d, e, f] = parts;
  return readAffine({ a, b, c, d, e, f });
}

export function isCentredTransformOrigin(raw?: string, box?: { width: number; height: number }): boolean {
  const value = (raw ?? "").trim();
  if (!value) return true;
  const parts = splitTopLevel(value);
  if (parts.length < 2) return true;
  const centred = (part: string, size: number): boolean => {
    if (part === "50%" || part === "center") return true;
    const n = px(part);
    if (n === undefined || size <= 0) return false;
    return Math.abs(n - size / 2) < 0.5;
  };
  return centred(parts[0], box?.width ?? 0) && centred(parts[1], box?.height ?? 0);
}

export function isPureTranslation(raw: string): boolean {
  const match = /^matrix\(([^)]+)\)$/.exec(raw.trim());
  if (!match) return false;
  const parts = match[1].split(",").map((s) => parseFloat(s.trim()));
  if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n))) return false;
  const [a, b, c, d] = parts;
  return Math.abs(a - 1) < 1e-3 && Math.abs(b) < 1e-3 && Math.abs(c) < 1e-3 && Math.abs(d - 1) < 1e-3;
}

export function unrotateBox(
  rect: { x: number; y: number; width: number; height: number },
  degrees: number,
  skewX = 0,
  skewY = 0
): { x: number; y: number; width: number; height: number } {
  if (!degrees && !skewX && !skewY) return rect;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const tx = Math.tan((skewX * Math.PI) / 180);
  const ty = Math.tan((skewY * Math.PI) / 180);
  const a = Math.abs(cos - sin * ty);
  const b = Math.abs(cos * tx - sin);
  const c = Math.abs(sin + cos * ty);
  const d = Math.abs(sin * tx + cos);
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-6) return rect;
  const width = Math.max(0, (rect.width * d - rect.height * b) / det);
  const height = Math.max(0, (a * rect.height - c * rect.width) / det);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

export function sidewaysTextBox(
  rect: { x: number; y: number; width: number; height: number },
  ownRotation = 0
): { x: number; y: number; width: number; height: number; rotation: number } {
  const layout = unrotateBox(rect, ownRotation);
  const cx = layout.x + layout.width / 2;
  const cy = layout.y + layout.height / 2;
  return {
    x: cx - layout.height / 2,
    y: cy - layout.width / 2,
    width: layout.height,
    height: layout.width,
    rotation: ownRotation + 90
  };
}
