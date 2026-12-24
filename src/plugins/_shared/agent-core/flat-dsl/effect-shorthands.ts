import type { Effect } from "../../../../core/dsl/types";
import { splitCommaListOutsideQuotes } from "./lexer";

const LIQUID_GLASS_KEY_MAP: Record<string, string> = {
  frost: "frost",
  refraction: "refraction",
  depth: "depth",
  dispersion: "dispersion",
  "light-angle": "lightAngle",
  lightangle: "lightAngle",
  "light-intensity": "lightIntensity",
  lightintensity: "lightIntensity",
  splay: "splay"
};

const TEAR_SIDES = new Set(["top", "right", "bottom", "left"]);
const TEAR_PROFILES = new Set(["torn", "scallop", "zigzag"]);

function parseNumericToken(raw: string): number | undefined {
  const m = /^(-?\d+(?:\.\d+)?)(?:px|deg|%)?$/i.exec(raw.trim());
  return m ? Number(m[1]) : undefined;
}

export function parseLiquidGlassBackdropFilter(
  raw: string
): { effects: Array<Record<string, unknown>>; error?: string } | null {
  if (!/\bliquid-glass\s*\(/i.test(raw)) return null;
  const effects: Array<Record<string, unknown>> = [];
  const fnRe = /([a-z-]+)\s*\(([^)]*)\)/gi;
  let match: RegExpExecArray | null;
  let consumed = 0;
  while ((match = fnRe.exec(raw)) !== null) {
    consumed += 1;
    const fnName = match[1].toLowerCase();
    const argsStr = match[2].trim();
    if (fnName === "blur") {
      const n = parseNumericToken(argsStr);
      if (n === undefined || n < 0) return { effects: [], error: `invalid blur("${argsStr}") in backdrop-filter` };
      effects.push({ type: "backdrop-blur", blur: n * 2, enabled: true });
      continue;
    }
    if (fnName === "liquid-glass") {
      const effect: Record<string, unknown> = { type: "liquid-glass", enabled: true };
      if (argsStr) {
        for (const part of splitCommaListOutsideQuotes(argsStr)) {
          const kv = /^([a-z-]+)(?:\s*[:=]\s*|\s+)(.+)$/i.exec(part.trim());
          if (!kv) {
            return { effects: [], error: `invalid liquid-glass() parameter "${part}" (use e.g. frost 12, depth 10)` };
          }
          const mapped = LIQUID_GLASS_KEY_MAP[kv[1].toLowerCase()];
          if (!mapped) {
            return { effects: [], error: `unknown liquid-glass() parameter "${kv[1]}"` };
          }
          const num = parseNumericToken(kv[2]);
          if (num === undefined) {
            return { effects: [], error: `liquid-glass() parameter "${kv[1]}" expects a number (got "${kv[2]}")` };
          }
          effect[mapped] = num;
        }
      }
      effects.push(effect);
      continue;
    }
    return { effects: [], error: `unsupported backdrop-filter function "${fnName}()" alongside liquid-glass()` };
  }
  if (consumed === 0) return null;
  return { effects };
}

export function parseTearShorthand(
  raw: string
): { effects: Array<Record<string, unknown>>; error?: string } {
  const effects: Array<Record<string, unknown>> = [];
  const parts = splitCommaListOutsideQuotes(raw);
  if (parts.length === 0) {
    return { effects: [], error: `empty tear declaration` };
  }
  for (const part of parts) {
    const m = /^(edge|hole|scrap)\s*\(([^)]*)\)$/i.exec(part.trim());
    if (!m) {
      return {
        effects: [],
        error: `invalid tear shorthand "${part}" (use edge(bottom, scale 150), hole(inset 12), or scrap(...))`
      };
    }
    const form = m[1].toLowerCase();
    const argsStr = m[2].trim();
    const effect: Record<string, unknown> = { type: "tear", form, enabled: true };
    if (argsStr) {
      for (const arg of splitCommaListOutsideQuotes(argsStr)) {
        const trimmed = arg.trim();
        if (!trimmed) continue;
        if (form === "edge" && !effect.side && TEAR_SIDES.has(trimmed.toLowerCase())) {
          effect.side = trimmed.toLowerCase();
          continue;
        }
        if (!effect.profile && TEAR_PROFILES.has(trimmed.toLowerCase())) {
          effect.profile = trimmed.toLowerCase();
          continue;
        }
        const kv = /^([a-z-]+)(?:\s*[:=]\s*|\s+)(.+)$/i.exec(trimmed);
        if (!kv) {
          return { effects: [], error: `invalid tear() parameter "${trimmed}"` };
        }
        const k = kv[1].toLowerCase();
        const v = kv[2].trim();
        if (k === "side") {
          const s = v.toLowerCase();
          if (!TEAR_SIDES.has(s)) return { effects: [], error: `invalid tear side "${v}"` };
          effect.side = s;
        } else if (k === "profile") {
          const p = v.toLowerCase();
          if (!TEAR_PROFILES.has(p)) return { effects: [], error: `invalid tear profile "${v}"` };
          effect.profile = p;
        } else if (k === "at") {
          const nums = v.split(/\s+/).map(parseNumericToken);
          if (nums.length === 1 && nums[0] !== undefined) effect.at = nums[0];
          else if (nums.length === 2 && nums[0] !== undefined && nums[1] !== undefined) effect.at = [nums[0], nums[1]];
          else return { effects: [], error: `invalid tear "at" value "${v}"` };
        } else if (k === "inset") {
          const nums = v.split(/\s+/).map(parseNumericToken);
          if (nums.length === 1 && nums[0] !== undefined) effect.inset = nums[0];
          else if (nums.length === 4 && nums.every((n) => n !== undefined)) effect.inset = nums as number[];
          else return { effects: [], error: `invalid tear "inset" value "${v}"` };
        } else if (k === "scale" || k === "roughness" || k === "fiber" || k === "seed") {
          const n = parseNumericToken(v);
          if (n === undefined) return { effects: [], error: `tear "${k}" expects a number (got "${v}")` };
          effect[k] = n;
        } else {
          return { effects: [], error: `unknown tear parameter "${k}"` };
        }
      }
    }
    if (form === "edge" && !effect.side) {
      return { effects: [], error: `tear edge() requires a side (top | right | bottom | left)` };
    }
    effects.push(effect);
  }
  return { effects };
}

export function formatLiquidGlassCss(effect: Extract<Effect, { type: "liquid-glass" }>): string {
  const parts: string[] = [];
  if (effect.frost !== undefined) parts.push(`frost ${effect.frost}`);
  if (effect.refraction !== undefined) parts.push(`refraction ${effect.refraction}`);
  if (effect.depth !== undefined) parts.push(`depth ${effect.depth}`);
  if (effect.dispersion !== undefined) parts.push(`dispersion ${effect.dispersion}`);
  if (effect.lightAngle !== undefined) parts.push(`light-angle ${effect.lightAngle}`);
  if (effect.lightIntensity !== undefined) parts.push(`light-intensity ${effect.lightIntensity}`);
  if (effect.splay !== undefined) parts.push(`splay ${effect.splay}`);
  return `liquid-glass(${parts.join(", ")})`;
}

export function formatTearCss(effect: Extract<Effect, { type: "tear" }>): string {
  const form = effect.form ?? "edge";
  const parts: string[] = [];
  if (form === "edge" && effect.side) parts.push(effect.side);
  if (effect.profile && effect.profile !== "torn") parts.push(`profile ${effect.profile}`);
  if (effect.at !== undefined) {
    parts.push(`at ${Array.isArray(effect.at) ? effect.at.join(" ") : effect.at}`);
  }
  if (effect.scale !== undefined) parts.push(`scale ${effect.scale}`);
  if ("roughness" in effect && effect.roughness !== undefined) parts.push(`roughness ${effect.roughness}`);
  if ("fiber" in effect && effect.fiber !== undefined) parts.push(`fiber ${effect.fiber}`);
  if (effect.seed !== undefined) parts.push(`seed ${effect.seed}`);
  if (effect.inset !== undefined) {
    parts.push(`inset ${Array.isArray(effect.inset) ? effect.inset.join(" ") : effect.inset}`);
  }
  return `${form}(${parts.join(", ")})`;
}
