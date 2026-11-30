import { FontParseError, OutlineFont, parseOutlineFont } from "../../core/fonts";
import { LocalFontFace, readLocalFonts } from "../../core/fonts/local-font-access";


const GENERIC_CANDIDATES: Record<string, string[]> = {
  "sans-serif": [
    "Helvetica",
    "Helvetica Neue",
    "Arial",
    "Verdana",
    "Geneva",
    "PingFang SC",
    "PingFang HK",
    "PingFang TC",
    "Hiragino Sans",
    "Hiragino Sans GB",
    "Heiti SC",
    "Microsoft YaHei",
    "Noto Sans",
    "Segoe UI"
  ],
  serif: [
    "Times New Roman",
    "Times",
    "Georgia",
    "Palatino",
    "Songti SC",
    "SimSun",
    "Hiragino Mincho ProN",
    "Noto Serif"
  ],
  monospace: ["Menlo", "Monaco", "Courier New", "Courier", "Consolas", "Noto Sans Mono"],
  "system-ui": [
    "Helvetica Neue",
    "Helvetica",
    "Arial",
    "PingFang SC",
    "PingFang HK",
    "Segoe UI"
  ],
  "-apple-system": ["Helvetica Neue", "Helvetica", "PingFang SC", "PingFang HK"],
  blinkmacsystemfont: ["Helvetica Neue", "Helvetica", "PingFang SC", "PingFang HK"],
  cursive: ["Apple Chancery", "Comic Sans MS"],
  fantasy: ["Papyrus", "Impact"]
};

const PROBE_TEXT = "Hamburgefonstiv 0123456789 AVTo \u6c49\u5b57\u6d4b\u8bd5";
const PROBE_SIZE = 100;
const PROBE_TOLERANCE = 4;

export type OutlineFontFailure = "no-api" | "denied" | "empty" | "no-face" | "unreadable";

export type OutlineFontOutcome =
  | { ok: true; font: OutlineFont; face: string }
  | { ok: false; failure: OutlineFontFailure; detail: string };

const fontCache = new Map<string, OutlineFontOutcome>();
let measureCanvas: HTMLCanvasElement | null = null;

function splitStack(fontFamily: string): string[] {
  return fontFamily
    .split(",")
    .map((part) => part.trim().replace(/^["'](.*)["']$/, "$1"))
    .filter(Boolean);
}

function styleScore(style: string, weight: number, italic: boolean): number {
  const lower = style.toLowerCase();
  const faceItalic = lower.includes("italic") || lower.includes("oblique");
  const faceBold = /bold|heavy|black/.test(lower);
  const faceLight = /light|thin/.test(lower);
  const wantBold = weight >= 600;
  const wantLight = weight <= 300;

  let score = 0;
  if (faceItalic === italic) score += 4;
  if (faceBold === wantBold) score += 3;
  if (wantLight && faceLight) score += 1;
  if (!wantBold && !wantLight && !faceBold && !faceLight) score += 1;
  return score;
}

function facesNamed(list: LocalFontFace[], name: string): LocalFontFace[] {
  const wanted = name.toLowerCase();
  return list.filter((face) => face.family.toLowerCase() === wanted);
}

function bestFace(
  candidates: LocalFontFace[],
  weight: number,
  italic: boolean
): LocalFontFace | null {
  let best: LocalFontFace | null = null;
  let bestScore = -1;
  for (const face of candidates) {
    const score = styleScore(face.style, weight, italic);
    if (score > bestScore) {
      bestScore = score;
      best = face;
    }
  }
  return best;
}

function measureWidth(font: string): number {
  if (!measureCanvas) measureCanvas = document.createElement("canvas");
  const context = measureCanvas.getContext("2d");
  if (!context) return 0;
  context.font = font;
  return context.measureText(PROBE_TEXT).width;
}

function matchGeneric(
  available: string[],
  generic: string,
  weight: number,
  italic: boolean
): string | null {
  const style = `${italic ? "italic " : ""}${weight} ${PROBE_SIZE}px `;
  const target = measureWidth(`${style}${generic}`);
  if (!(target > 0)) return available[0] ?? null;

  let best: string | null = null;
  let bestDelta = Infinity;
  for (const name of available) {
    const delta = Math.abs(measureWidth(`${style}"${name}"`) - target);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = name;
    }
  }
  return bestDelta <= PROBE_TOLERANCE ? best : null;
}

function substituteGeneric(stack: string[], weight: number, italic: boolean): string | null {
  const style = `${italic ? "italic " : ""}${weight} ${PROBE_SIZE}px `;
  const target = measureWidth(`${style}${stack.join(", ")}`);
  if (!(target > 0)) return null;

  let best: string | null = null;
  let bestDelta = Infinity;
  for (const generic of Object.keys(GENERIC_CANDIDATES)) {
    const delta = Math.abs(measureWidth(`${style}${generic}`) - target);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = generic;
    }
  }
  return bestDelta <= PROBE_TOLERANCE ? best : null;
}

function closestByMeasurement(
  list: LocalFontFace[],
  stack: string[],
  weight: number,
  italic: boolean
): { family: string; delta: number } | null {
  const style = `${italic ? "italic " : ""}${weight} ${PROBE_SIZE}px `;
  const target = measureWidth(`${style}${stack.join(", ")}`);
  if (!(target > 0)) return null;

  const seen = new Set<string>();
  let best: string | null = null;
  let bestDelta = Infinity;
  for (const face of list) {
    if (seen.has(face.family)) continue;
    seen.add(face.family);
    const delta = Math.abs(measureWidth(`${style}"${face.family}"`) - target);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = face.family;
    }
  }
  return best ? { family: best, delta: bestDelta } : null;
}

function chooseFace(
  list: LocalFontFace[],
  stack: string[],
  weight: number,
  italic: boolean
): LocalFontFace | null {
  for (const name of stack) {
    const generic = GENERIC_CANDIDATES[name.toLowerCase()];
    if (!generic) {
      const face = bestFace(facesNamed(list, name), weight, italic);
      if (face) return face;
      continue;
    }
    const available = generic.filter((candidate) => facesNamed(list, candidate).length > 0);
    if (available.length === 0) continue;
    const picked = matchGeneric(available, name, weight, italic);
    if (!picked) continue;
    const face = bestFace(facesNamed(list, picked), weight, italic);
    if (face) return face;
  }

  const substitute = substituteGeneric(stack, weight, italic);
  if (substitute) {
    const generic = GENERIC_CANDIDATES[substitute];
    const available = generic.filter((candidate) => facesNamed(list, candidate).length > 0);
    const picked = available.length > 0 ? matchGeneric(available, substitute, weight, italic) : null;
    if (picked) return bestFace(facesNamed(list, picked), weight, italic);
  }
  return null;
}

export async function resolveOutlineFont(
  fontFamily: string,
  weight: number,
  italic: boolean
): Promise<OutlineFontOutcome> {
  const stack = splitStack(fontFamily);
  if (stack.length === 0) {
    return { ok: false, failure: "no-face", detail: "(empty font stack)" };
  }

  const key = `${stack.join(",")}|${weight}|${italic}`;
  const cached = fontCache.get(key);
  if (cached) return cached;

  const outcome = await resolveUncached(stack, weight, italic);
  fontCache.set(key, outcome);
  return outcome;
}

async function resolveUncached(
  stack: string[],
  weight: number,
  italic: boolean
): Promise<OutlineFontOutcome> {
  const granted = await readLocalFonts();
  if (!granted.ok) {
    return { ok: false, failure: granted.reason, detail: stack[0] };
  }
  const list = granted.faces;
  if (list.length === 0) {
    return { ok: false, failure: "empty", detail: stack[0] };
  }

  const face = chooseFace(list, stack, weight, italic);
  if (!face) {
    const closest = closestByMeasurement(list, stack, weight, italic);
    const near = closest
      ? `closest "${closest.family}" off by ${closest.delta.toFixed(1)}px`
      : "nothing measurable";
    return {
      ok: false,
      failure: "no-face",
      detail: `${stack.join(", ")} \u2014 ${list.length} faces, ${near}`
    };
  }

  try {
    const bytes = new Uint8Array(await (await face.blob()).arrayBuffer());
    return { ok: true, font: parseOutlineFont(bytes), face: face.family };
  } catch (error) {
    const why = error instanceof FontParseError ? error.code : "parse error";
    return { ok: false, failure: "unreadable", detail: `${face.family} (${why})` };
  }
}
