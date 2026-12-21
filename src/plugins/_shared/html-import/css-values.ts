import type { AffineFields } from "../../../core/geometry/affine";
import type { CssColor, ParsedFilter, ParsedShadow } from "../../../core/dsl/normalize/css-values";
import {
  absolutePx,
  angleFromSide,
  backgroundLayers,
  isFullyTransparent,
  paintFromBackgroundImage,
  parseBoxShadows,
  parseCssColor,
  parseFilterValue,
  px,
  readAffine,
  splitTopLevelWhitespace
} from "../../_host";

export {
  absolutePx,
  angleFromSide,
  backgroundLayers,
  isFullyTransparent,
  paintFromBackgroundImage,
  parseBoxShadows,
  parseCssColor,
  parseFilterValue,
  px,
  type CssColor,
  type ParsedFilter,
  type ParsedShadow
};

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

export function backgroundImageUrls(raw: string): string[] {
  const urls: string[] = [];
  for (const match of raw.matchAll(/url\((["']?)([^"')]+)\1\)/g)) urls.push(match[2]);
  return urls;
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
  const parts = splitTopLevelWhitespace(value);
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
