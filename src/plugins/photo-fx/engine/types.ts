import type { FilmPresetId } from "./film";

export type FxCategory = "print" | "film" | "glitch" | "mosaic";

export type PatternMode = "dots" | "lines" | "bars" | "crosshatch" | "dither";

export type DitherAlgorithm = "bayer4" | "bayer8" | "floyd" | "atkinson";

export type ColorMode = "duotone" | "original";

export type TransitionMode = "none" | "horizontal" | "vertical" | "twoEnds" | "radial";

export type TransitionBlend = "overlay" | "reveal" | "fade";

export interface ColorPreset {
  id: string;
  dark: string;
  light: string;
}

export interface PhotoFxOptions {
  fxCategory: FxCategory;
  mode: PatternMode;
  ditherAlgo: DitherAlgorithm;
  gridSize: number;
  angle: number;
  contrast: number;
  barLevel: number;
  barFalloff: number;
  invert: boolean;
  colorMode: ColorMode;
  darkColor: string;
  lightColor: string;
  transparentBg: boolean;
  transitionMode: TransitionMode;
  transitionBlend: TransitionBlend;
  transitionSpread: number;
  transitionInvert: boolean;
  filmPreset: FilmPresetId;
  filmGrain: number;
  filmVignette: number;
  filmWarmth: number;
  filmFade: number;
  filmLightLeak: number;
  rgbSplit: number;
  scanlines: number;
  sliceShift: number;
  mosaicBlockSize: number;
}

export type RetroPrintOptions = PhotoFxOptions;

export const COLOR_PRESETS: ColorPreset[] = [
  { id: "violet", dark: "#381b35", light: "#f6f4f5" },
  { id: "mono", dark: "#18181b", light: "#fafafa" },
  { id: "cyber", dark: "#091226", light: "#00f0ff" },
  { id: "riso", dark: "#003b6d", light: "#ff6040" },
  { id: "emerald", dark: "#0c281e", light: "#e7f4eb" }
];

export const DEFAULT_OPTIONS: PhotoFxOptions = {
  fxCategory: "print",
  mode: "dots",
  ditherAlgo: "floyd",
  gridSize: 10,
  angle: 45,
  contrast: 1.1,
  barLevel: 0.78,
  barFalloff: 2.2,
  invert: false,
  colorMode: "duotone",
  darkColor: "#381b35",
  lightColor: "#f6f4f5",
  transparentBg: false,
  transitionMode: "none",
  transitionBlend: "overlay",
  transitionSpread: 0.5,
  transitionInvert: false,
  filmPreset: "classic35",
  filmGrain: 30,
  filmVignette: 20,
  filmWarmth: 8,
  filmFade: 12,
  filmLightLeak: 0,
  rgbSplit: 8,
  scanlines: 30,
  sliceShift: 15,
  mosaicBlockSize: 12
};
