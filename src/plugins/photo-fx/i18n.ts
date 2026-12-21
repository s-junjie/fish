export interface RetroPrintStrings {
  title: string;
  selectImageHint: string;
  preview: string;
  mode: string;
  modeDots: string;
  modeLines: string;
  modeBars: string;
  modeCrosshatch: string;
  modeDither: string;
  ditherType: string;
  ditherBayer4: string;
  ditherBayer8: string;
  ditherFloyd: string;
  ditherAtkinson: string;
  dotSize: string;
  stripeSpacing: string;
  barLevel: string;
  barFalloff: string;
  angle: string;
  contrast: string;
  invert: string;
  colorMode: string;
  duotone: string;
  originalColor: string;
  darkColor: string;
  lightColor: string;
  transparentBg: string;
  presets: string;
  presetViolet: string;
  presetMono: string;
  presetCyber: string;
  presetRiso: string;
  presetEmerald: string;
  applyMode: string;
  asNewLayer: string;
  replaceCurrent: string;
  applyBtn: string;
  processing: string;
  successHint: string;
  transition: string;
  transitionMode: string;
  transNone: string;
  transHorizontal: string;
  transVertical: string;
  transTwoEnds: string;
  transRadial: string;
  transitionBlend: string;
  blendOverlay: string;
  blendReveal: string;
  blendFade: string;
  transSpread: string;
  transInvert: string;
}

const en: RetroPrintStrings = {
  title: "Retro Print & Halftone",
  selectImageHint: "Select an image on canvas to begin",
  preview: "Preview",
  mode: "Pattern Style",
  modeDots: "Halftone Dots",
  modeLines: "Stripes (Lines)",
  modeBars: "Bar Screen (Hard Edge)",
  modeCrosshatch: "Crosshatch",
  modeDither: "Pixel Dither",
  ditherType: "Algorithm",
  ditherBayer4: "Bayer 4×4",
  ditherBayer8: "Bayer 8×8",
  ditherFloyd: "Floyd-Steinberg",
  ditherAtkinson: "Atkinson",
  dotSize: "Grid Size",
  stripeSpacing: "Stripe Spacing",
  barLevel: "Ink Level",
  barFalloff: "Width Falloff",
  angle: "Angle",
  contrast: "Contrast",
  invert: "Invert",
  colorMode: "Color",
  duotone: "Duotone",
  originalColor: "Original",
  darkColor: "Ink",
  lightColor: "Paper",
  transparentBg: "Transparent",
  presets: "Palettes",
  presetViolet: "Editorial Violet",
  presetMono: "Classic Mono",
  presetCyber: "Cyber Neon",
  presetRiso: "Risograph Warm",
  presetEmerald: "Vintage Emerald",
  applyMode: "Destination",
  asNewLayer: "New Layer",
  replaceCurrent: "Replace Fill",
  applyBtn: "Apply to Canvas",
  processing: "Processing…",
  successHint: "Applied retro print effect to canvas",
  transition: "Transition",
  transitionMode: "Transition Direction",
  transNone: "None (Full)",
  transHorizontal: "Horizontal (Left to Right)",
  transVertical: "Vertical (Top to Bottom)",
  transTwoEnds: "Top & Bottom (Two Ends)",
  transRadial: "Radial",
  transitionBlend: "Blend Style",
  blendOverlay: "Overlay on Photo",
  blendReveal: "Photo to Pattern",
  blendFade: "Pattern Only",
  transSpread: "Fade Range",
  transInvert: "Invert Direction"
};

export function getStrings(_locale: string = "en"): RetroPrintStrings {
  return en;
}
