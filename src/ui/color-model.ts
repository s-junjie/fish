import {
  hexToHsl,
  hexToHsv,
  hexToRgb,
  hslToHex,
  hsvToHex,
  rgbToHex
} from "../core/geometry/color-utils";
import { t } from "../i18n";


export type ColorNotation = "hex" | "rgb" | "hsl" | "hsb";

export const COLOR_NOTATIONS: ColorNotation[] = ["hex", "rgb", "hsl", "hsb"];

const NOTATION_LABEL_KEY: Record<ColorNotation, string> = {
  hex: "colorNotation.hex",
  rgb: "colorNotation.rgb",
  hsl: "colorNotation.hsl",
  hsb: "colorNotation.hsb"
};

export const notationLabel = (notation: ColorNotation) => t(NOTATION_LABEL_KEY[notation]);

export interface Channel {
  key: string;
  value: number;
  min: number;
  max: number;
}

const ch = (key: string, value: number, max: number): Channel => ({ key, value, min: 0, max });

const rgbChannels = (hex6: string): Channel[] => {
  const { r, g, b } = hexToRgb(hex6);
  return [ch("R", r, 255), ch("G", g, 255), ch("B", b, 255)];
};

const hslChannels = (hex6: string, isHsb?: boolean): Channel[] => {
  const c = (isHsb ? hexToHsv(hex6) : hexToHsl(hex6)) as any;
  return [ch("H", Math.round(c.h), 360), ch("S", Math.round(c.s), 100), ch(isHsb ? "B" : "L", Math.round(isHsb ? c.v : c.l), 100)];
};

export function notationChannels(notation: ColorNotation, hex6: string): Channel[] {
  if (notation === "rgb") return rgbChannels(hex6);
  if (notation === "hsl") return hslChannels(hex6);
  if (notation === "hsb") return hslChannels(hex6, true);
  return [];
}

export function applyChannel(notation: ColorNotation, hex6: string, index: number, value: number): string {
  if (notation === "rgb") {
    const { r, g, b } = hexToRgb(hex6);
    const next = [r, g, b];
    next[index] = Math.round(clamp(value, 0, 255));
    return rgbToHex(next[0], next[1], next[2]);
  }
  const isHsl = notation === "hsl";
  if (isHsl || notation === "hsb") {
    const fn = isHsl ? hexToHsl : hexToHsv;
    const toHex = isHsl ? hslToHex : hsvToHex;
    const c = fn(hex6) as any;
    const keys = isHsl ? ["h", "s", "l"] : ["h", "s", "v"];
    c[keys[index]] = clamp(value, 0, index === 0 ? 360 : 100);
    return toHex(c);
  }
  return hex6;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));