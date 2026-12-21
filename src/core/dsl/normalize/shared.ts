import type { DesignDocument, DesignElement, ElementType, SizeMode, TextStyle } from "../types";
import type { Overflow } from "../overflow";
import { ELEMENT_TYPES as ELEMENT_TYPE_VALUES } from "../schema-enums";

export const ELEMENT_TYPES = ELEMENT_TYPE_VALUES;
export type { ElementType };

export const FONT_WEIGHT_WORDS: Record<string, number> = {
  thin: 100,
  hairline: 100,
  extralight: 200,
  "extra-light": 200,
  light: 300,
  book: 400,
  regular: 400,
  normal: 400,
  medium: 500,
  semibold: 600,
  "semi-bold": 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  "extra-bold": 800,
  black: 900,
  heavy: 900
};

export const ALIGN_ALIASES: Record<string, TextStyle["align"]> = {
  left: "left",
  start: "left",
  center: "center",
  centre: "center",
  middle: "center",
  right: "right",
  end: "right",
  justify: "justify"
};

export const VERTICAL_ALIGN_ALIASES: Record<string, TextStyle["verticalAlign"]> = {
  top: "top",
  start: "top",
  middle: "middle",
  center: "middle",
  centre: "middle",
  bottom: "bottom",
  end: "bottom"
};

export const FIT_ALIASES: Record<string, "cover" | "contain" | "fill" | "crop"> = {
  cover: "cover",
  contain: "contain",
  fill: "fill",
  crop: "crop",
  "scale-down": "contain",
  "scale-down-to-fit": "contain",
  none: "fill",
  stretch: "fill",
  "fill-box": "fill"
};

export const SIZE_MODE_ALIASES: Record<string, SizeMode> = {
  fixed: "fixed",
  manual: "fixed",
  none: "fixed",
  "fit-content": "fit-content",
  fitcontent: "fit-content",
  content: "fit-content",
  fit: "fit-content",
  hug: "fit-content",
  auto: "fit-content",
  "max-content": "max-content",
  maxcontent: "max-content",
  nowrap: "max-content",
  "no-wrap": "max-content",
  "auto-width": "max-content",
  fill: "fill",
  stretch: "fill",
  grow: "fill"
};

export type RepairKind =
  | "document"
  | "canvas"
  | "element"
  | "type"
  | "effect"
  | "paint"
  | "stroke"
  | "text"
  | "image"
  | "layout"
  | "sizing"
  | "metadata"
  | "token"
  | "dropped-property";

export interface NormalizationRepair {
  kind: RepairKind;
  path: string;
  message: string;
  severity?: "info";
}

export interface NormalizeContext {
  canvas?: { width?: number; height?: number };
  preserveUnknown?: boolean;
}

export interface RawComponentBox {
  width?: unknown;
  height?: unknown;
}

export type RawComponentBoxes = ReadonlyMap<string, RawComponentBox>;

export interface NormalizeResult {
  document: DesignDocument;
  repairs: NormalizationRepair[];
}


export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const asNumber = (v: unknown): number | undefined => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const trimmed = v.trim();
    const match = trimmed.match(/^-?\d*\.?\d+/);
    if (match) {
      const parsed = Number(match[0]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
};

export const lengthUnit = (v: unknown): string | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? "" : undefined;
  if (typeof v !== "string") return undefined;
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  if (/^[+-]?\d*\.?\d+$/.test(trimmed)) return "";
  const match = trimmed.match(/^[+-]?\d*\.?\d+\s*([a-z%]+)$/i);
  return match ? match[1].toLowerCase() : undefined;
};

export const pxLength = (v: unknown): number | undefined => {
  const unit = lengthUnit(v);
  if (unit === "" || unit === "px") return asNumber(v);
  return undefined;
};

export const asBoolean = (v: unknown): boolean | undefined =>
  typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined;

export function normalizeOverflow(
  el: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[]
): NormalizedOverflow {
  const shorthand = readOverflowShorthand(el.overflow, `${path}/overflow`, repairs);
  const x =
    readOverflowValue(el.overflowX ?? el["overflow-x"], `${path}/overflow-x`, repairs) ??
    shorthand?.x ??
    "visible";
  const y =
    readOverflowValue(el.overflowY ?? el["overflow-y"], `${path}/overflow-y`, repairs) ??
    shorthand?.y ??
    "visible";

  let fx = x;
  let fy = y;
  if (fx === "visible" && fy !== "visible") {
    fx = "hidden";
    repairs.push({
      kind: "element",
      path: `${path}/overflow-x`,
      message: `overflow-x visible beside a clipping overflow-y ${fy}; clipped instead`
    });
  } else if (fy === "visible" && fx !== "visible") {
    fy = "hidden";
    repairs.push({
      kind: "element",
      path: `${path}/overflow-y`,
      message: `overflow-y visible beside a clipping overflow-x ${fx}; clipped instead`
    });
  }

  if (fx === "visible" && fy === "visible") return {};
  if (fx === fy) return { overflow: fx };
  return { overflowX: fx, overflowY: fy };
}

export interface NormalizedOverflow {
  overflow?: Overflow;
  overflowX?: Overflow;
  overflowY?: Overflow;
}

const OVERFLOW_ALIASES: Record<string, Overflow> = {
  visible: "visible",
  hidden: "hidden",
  clip: "hidden",
  auto: "auto",
  scroll: "auto"
};

function readOverflowValue(
  raw: unknown,
  path: string,
  repairs: NormalizationRepair[]
): Overflow | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  const mapped = OVERFLOW_ALIASES[value];
  if (mapped) return mapped;
  repairs.push({
    kind: "element",
    path,
    message: `"overflow: ${value}" is not one of visible | hidden | auto; ignored`
  });
  return undefined;
}

function readOverflowShorthand(
  raw: unknown,
  path: string,
  repairs: NormalizationRepair[]
): { x: Overflow; y: Overflow } | undefined {
  if (typeof raw !== "string") return undefined;
  const tokens = raw.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return undefined;
  if (tokens.length > 2) {
    repairs.push({
      kind: "element",
      path,
      message: `"overflow: ${tokens.join(" ")}" takes one or two values; ignored`
    });
    return undefined;
  }
  const values = tokens.map((token) => OVERFLOW_ALIASES[token]);
  if (values.some((value) => value === undefined)) {
    repairs.push({
      kind: "element",
      path,
      message: `"overflow: ${tokens.join(" ")}" is not one of visible | hidden | auto; ignored`
    });
    return undefined;
  }
  return values.length === 1
    ? { x: values[0], y: values[0] }
    : { x: values[0], y: values[1] };
}

export function normalizeScrollOffset(raw: unknown): number | undefined {
  const n = asNumber(raw);
  if (n === undefined) return undefined;
  return Math.max(0, n);
}

export function normalizeVisible(
  el: Record<string, unknown>,
  path: string,
  repairs: NormalizationRepair[]
): boolean | undefined {
  const dsl = asBoolean(el.visible);
  const raw = el.visibility;
  if (typeof raw !== "string" || !raw.trim()) return dsl;
  const value = canonicalKey(raw);
  const css = value === "visible" ? true : value === "hidden" || value === "collapse" ? false : undefined;
  if (css === undefined) {
    repairs.push({
      kind: "element",
      path: `${path}/visibility`,
      message: `visibility "${raw}" is not one of visible | hidden | collapse; ignored`
    });
    return dsl;
  }
  if (dsl !== undefined && dsl !== css) {
    repairs.push({
      kind: "element",
      path: `${path}/visibility`,
      message: `visibility "${raw}" and visible ${dsl} disagree; kept visible`
    });
    return dsl;
  }
  return dsl ?? css;
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const opacityValue = (v: unknown): number | undefined => {
  if (typeof v === "string") {
    const percent = /^([+-]?\d*\.?\d+)\s*%$/.exec(v.trim());
    if (percent) return clamp(Number(percent[1]) / 100, 0, 1);
  }
  const n = asNumber(v);
  return n === undefined ? undefined : clamp(n, 0, 1);
};

export const canonicalKey = (v: string) =>
  v
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

export const camelCase = (v: string): string =>
  canonicalKey(v).replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

