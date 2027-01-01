
export const COLOR_TOKENS = {
  paper: "#0E0F12",
  "present-void": "#0E0F12",
  tooltip: "#1A1B20",
  "tooltip-ink": "#ECF3F8",
  panel: "#1A1B20",
  surface: "#1E1F24",
  raised: "#262830",
  field: "#292A2F",
  "field-active": "#363840",
  inset: "#292A2F",
  rule: "#2B2D35",
  "rule-strong": "#3B3E48",
  ink: { DEFAULT: "#ECF3F8", dim: "#9BA4AB", muted: "#666D76" },
  "swatch-ring": "rgba(255,255,255,.18)",
  brand: "#E8A33D",
  "brand-strong": "#E8A33D",
  "brand-icon": "#E8A33D",
  "brand-wash": { from: "brand", alpha: 0.14 },
  "brand-ink": "#2A1D08",
  "brand-ink-soft": "#503813",
  "canvas-select": "#3B82F6",
  component: "#B794FF",
  "code-accent": "#818CF8",
  "agent-cursor": "#0F766E",
  "agent-cursor-2": "#4F46E5",
  "agent-cursor-3": "#BE123C",
  "agent-cursor-4": "#0369A1",
  "agent-cursor-5": "#A21CAF",
  "agent-cursor-ink": "#FFFFFF",
  coral: "#FF5353",
  "snap-pink": "#FF5353",
  "measure-coral": "#FF5353",
  success: "#22C55E",
  selection: { from: "brand", alpha: 0.13 },
  "selection-hover": { from: "brand", alpha: 0.18 },
  "selection-subtree": { from: "brand", alpha: 0.05 },
  "selection-solid": "#31291C",
  "selection-subtree-solid": "#201D19",
  "selection-subtree-hover-solid": "#44351F",
  "paint-row-rule": "#262830",
  "paint-row-rule-open": "#4A4E5A"
};

export const RADIUS_TOKENS = {
  panel: "16px",
  ctl: "8px",
  swatch: "6px",
  popover: "14px",
  dock: "9999px",
  "dock-ctl": "9999px"
};

export const SHADOW_TOKENS = {
  panel: "0 0 0 1px #2B2D35, 0 1px 2px rgba(0,0,0,.28), 0 4px 14px -2px rgba(0,0,0,.32)",
  popover: "0 0 0 1px #2B2D35, 0 2px 6px rgba(0,0,0,.34), 0 10px 24px -4px rgba(0,0,0,.44)",
  modal: "0 0 0 1px #2B2D35, 0 4px 12px rgba(0,0,0,.4), 0 18px 36px -6px rgba(0,0,0,.52)",
  brand: "0 2px 10px rgba(232, 163, 61, 0.34)"
};

export const DURATION_TOKENS = {
  micro: "140ms",
  base: "240ms",
  slide: "340ms",
  pulse: "1.4s"
};

export const EASING_TOKENS = {
  snap: "cubic-bezier(.22, 1, .36, 1)",
  slide: "cubic-bezier(.22, 1, .36, 1)",
  soft: "cubic-bezier(.4, 0, .6, 1)"
};

const HEX_SHORT = /^#[0-9a-f]{3}$/i;
const HEX_FLAT = /^#[0-9a-f]{6}$/i;
const HEX_ALPHA = /^#([0-9a-f]{6})([0-9a-f]{2})$/i;
const RGB_FN = /^rgba?\(([^)]+)\)$/i;

function channels(hex) {
  const value = HEX_SHORT.test(hex)
    ? hex.slice(1).split("").map((c) => c + c).join("")
    : hex.slice(1);
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
}

function fullColor(value) {
  const alphaHex = HEX_ALPHA.exec(value);
  if (alphaHex) {
    const alpha = (parseInt(alphaHex[2], 16) / 255).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    return `rgb(${channels(`#${alphaHex[1]}`)} / ${alpha})`;
  }
  const fn = RGB_FN.exec(value);
  if (!fn) return value;
  const [r, g, b, a] = fn[1].split(",").map((part) => part.trim());
  return a === undefined ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${a})`;
}

function isFlat(value) {
  return typeof value === "string" && (HEX_SHORT.test(value) || HEX_FLAT.test(value));
}

function resolveTokens(tokens, prefix = [], out = {}) {
  for (const [key, value] of Object.entries(tokens)) {
    const name = key === "DEFAULT" ? prefix.join("-") : [...prefix, key].join("-");
    if (value && typeof value === "object" && !("from" in value)) {
      resolveTokens(value, [...prefix, key], out);
    } else {
      out[name] = value;
    }
  }
  return out;
}

const RESOLVED_TOKENS = resolveTokens(COLOR_TOKENS);

export const COLOR_NAMES = Object.keys(RESOLVED_TOKENS);
export const FLAT_COLOR_NAMES = COLOR_NAMES.filter((name) => isFlat(RESOLVED_TOKENS[name]));

function valueOf(name) {
  const value = RESOLVED_TOKENS[name];
  if (value === undefined) throw new Error(`Unknown colour token "${name}"`);
  return value;
}

export function color(name) {
  return isFlat(valueOf(name))
    ? `rgb(var(--fish-${name}) / <alpha-value>)`
    : `var(--fish-${name})`;
}

function cssColor(name, value) {
  if (isFlat(value)) return channels(value);
  if (typeof value === "string") return fullColor(value);
  if (value && typeof value === "object" && "from" in value) {
    return `rgb(var(--fish-${value.from}) / ${value.alpha})`;
  }
  throw new Error(`Unknown colour token shape for "${name}"`);
}

export function radius(name) {
  return `var(--fish-radius-${name})`;
}

export function shadow(name) {
  return `var(--fish-shadow-${name})`;
}

export function duration(name) {
  return `var(--fish-duration-${name})`;
}

export function easing(name) {
  return `var(--fish-ease-${name})`;
}

export function cssVariables() {
  const variables = {};
  for (const name of COLOR_NAMES) {
    variables[`--fish-${name}`] = cssColor(name, RESOLVED_TOKENS[name]);
  }
  for (const [name, value] of Object.entries(RADIUS_TOKENS)) {
    variables[`--fish-radius-${name}`] = value;
  }
  for (const [name, value] of Object.entries(SHADOW_TOKENS)) {
    variables[`--fish-shadow-${name}`] = value;
  }
  for (const [name, value] of Object.entries(DURATION_TOKENS)) {
    variables[`--fish-duration-${name}`] = value;
  }
  for (const [name, value] of Object.entries(EASING_TOKENS)) {
    variables[`--fish-ease-${name}`] = value;
  }
  return variables;
}
