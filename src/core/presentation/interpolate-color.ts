import { hexToRgb, parseColorAlpha } from "../geometry/color-utils";

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;
const round2 = (n: number): number => Math.round(n * 100) / 100;

export function lerpColor(from: string, to: string, p: number): string {
  const a = parseColorAlpha(from);
  const b = parseColorAlpha(to);
  const ra = hexToRgb(a.hex6);
  const rb = hexToRgb(b.hex6);
  const alpha = round2(lerp(a.alphaPct / 100, b.alphaPct / 100, p));
  return `rgba(${Math.round(lerp(ra.r, rb.r, p))}, ${Math.round(lerp(ra.g, rb.g, p))}, ${Math.round(lerp(ra.b, rb.b, p))}, ${alpha})`;
}

export function transparentColor(color: string): string {
  const { r, g, b } = hexToRgb(parseColorAlpha(color).hex6);
  return `rgba(${r}, ${g}, ${b}, 0)`;
}
