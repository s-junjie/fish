
import type { ColorToken, DesignToken, NumberToken } from "../types";
import { normalizeTokens } from "./tokens";
import { numberModeOf, themeOf, tryColorTokenValue, tryNumberTokenValue } from "../token-value";
import { normalizeVarName, splitTopComma, type TokenVarFallback, type Variables } from "./resolve-values-core";
import { isPlainObject, type NormalizationRepair } from "./shared";

const TOKEN_REF = /^\$([A-Za-z0-9._/-]+)$/;

export function parseTokenRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = TOKEN_REF.exec(value.trim());
  return match ? match[1] : null;
}

export function parseVarCall(value: unknown): { rawName: string; varName: string; fallback?: string } | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 6 || trimmed.slice(0, 4).toLowerCase() !== "var(") return null;
  let depth = 1;
  let close = -1;
  for (let i = 4; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close !== trimmed.length - 1) return null;
  const { name, fallback } = splitTopComma(trimmed.slice(4, close));
  const rawName = name.trim();
  const varName = normalizeVarName(rawName);
  if (!varName) return null;
  return { rawName, varName, fallback };
}

export const tokenSlugOf = (name: string): string => name.trim().toLowerCase().replace(/[\s/]+/g, "-");
const slugOf = tokenSlugOf;

export interface TokenRefTable {
  byId: Map<string, DesignToken>;
  byName: Map<string, DesignToken[]>;
  bySlug: Map<string, DesignToken[]>;
  dropped: Set<string>;
  empty: boolean;
}

export function buildTokenRefTable(rawTokens: unknown): TokenRefTable {
  const tokens = normalizeTokens(rawTokens);
  const byId = new Map<string, DesignToken>();
  const byName = new Map<string, DesignToken[]>();
  const bySlug = new Map<string, DesignToken[]>();
  const dropped = new Set<string>();

  if (Array.isArray(rawTokens)) {
    for (const entry of rawTokens) {
      if (isPlainObject(entry) && typeof entry.name === "string" && entry.name.trim()) {
        dropped.add(entry.name.trim());
      }
    }
  }

  const push = (map: Map<string, DesignToken[]>, key: string, token: DesignToken) => {
    const list = map.get(key);
    if (list) list.push(token);
    else map.set(key, [token]);
  };

  for (const token of tokens) {
    byId.set(token.id, token);
    push(byName, token.name, token);
    push(bySlug, slugOf(token.name), token);
    push(bySlug, slugOf(token.id), token);
    dropped.delete(token.name);
  }

  return {
    byId,
    byName,
    bySlug,
    dropped,
    empty: !Array.isArray(rawTokens) || rawTokens.length === 0
  };
}

export type TokenResolution =
  | { token: DesignToken }
  | { error: "unknown" | "ambiguous" | "dropped"; ref: string };

export function resolveTokenRef(ref: string, table: TokenRefTable): TokenResolution {
  const byId = table.byId.get(ref);
  if (byId) return { token: byId };

  const byName = table.byName.get(ref);
  if (byName?.length === 1) return { token: byName[0] };
  if (byName && byName.length > 1) return { error: "ambiguous", ref };

  const slug = slugOf(ref);
  const bySlug = table.bySlug.get(slug);
  if (bySlug?.length === 1) return { token: bySlug[0] };
  if (bySlug && bySlug.length > 1) return { error: "ambiguous", ref };

  for (const name of table.dropped) if (slugOf(name) === slug) return { error: "dropped", ref };
  return { error: "unknown", ref };
}

export interface ShorthandModes {
  activeTheme?: unknown;
  activeNumberMode?: unknown;
  modes?: unknown;
  numberModes?: unknown;
}

export interface TokenSlotContext {
  table: TokenRefTable;
  theme: string;
  numberMode: string;
  vars?: Variables;
}

export type SlotResolution =
  | { token: DesignToken; label: string }
  | { error: "unknown" | "ambiguous" | "dropped"; label: string };

export const colorOf = (token: DesignToken, ctx: TokenSlotContext): string | undefined =>
  token.type === "color" ? tryColorTokenValue(token as ColorToken, ctx.theme, ctx.table.byId) : undefined;

export const numberOf = (token: DesignToken, ctx: TokenSlotContext): number | undefined =>
  token.type === "number" ? tryNumberTokenValue(token as NumberToken, ctx.numberMode, ctx.table.byId) : undefined;

export function reportSlotError(
  error: "unknown" | "ambiguous" | "dropped" | "type",
  label: string,
  where: string,
  wants: "colour" | "number",
  repairs: NormalizationRepair[]
): void {
  const message =
    error === "unknown"
      ? `${label} names no token; the declaration was dropped`
      : error === "ambiguous"
        ? `${label} matches more than one token by name; nothing was bound`
        : error === "dropped"
          ? `${label} names a token whose value was dropped; nothing was bound`
          : `${label} is not a ${wants} token`;
  repairs.push({ kind: "token", path: `${where}`, message });
}

export function resolveSlotRef(
  value: unknown,
  table: TokenRefTable,
  vars?: Variables,
  depth = 0
): SlotResolution | null {
  if (depth > 8) return null;
  const dollar = parseTokenRef(value);
  if (dollar !== null) {
    const found = resolveTokenRef(dollar, table);
    return "token" in found
      ? { token: found.token, label: `"$${dollar}"` }
      : { error: found.error, label: `"$${dollar}"` };
  }

  const call = parseVarCall(value);
  if (!call) return null;
  if (vars && Object.prototype.hasOwnProperty.call(vars, call.varName)) return null;

  let found: TokenResolution =
    call.rawName !== call.varName ? resolveTokenRef(call.rawName, table) : { error: "unknown", ref: call.varName };
  if ("error" in found && found.error === "unknown") {
    found = resolveTokenRef(call.varName, table);
  }
  const label = `"var(${call.rawName})"`;
  if ("token" in found) return { token: found.token, label };
  if (found.error === "unknown") {
    if (call.fallback !== undefined && call.fallback.trim() !== "") {
      return resolveSlotRef(call.fallback, table, vars, depth + 1);
    }
    return null;
  }
  return { error: found.error, label };
}

export function finishColorSlot(
  resolved: SlotResolution,
  ctx: TokenSlotContext,
  where: string,
  repairs: NormalizationRepair[]
): { token: ColorToken; color: string } | null {
  if ("error" in resolved) {
    reportSlotError(resolved.error, resolved.label, where, "colour", repairs);
    return null;
  }
  const color = colorOf(resolved.token, ctx);
  if (color === undefined) {
    reportSlotError("type", resolved.label, where, "colour", repairs);
    return null;
  }
  return { token: resolved.token as ColorToken, color };
}

export function finishNumberSlot(
  resolved: SlotResolution,
  ctx: TokenSlotContext,
  where: string,
  repairs: NormalizationRepair[]
): { token: NumberToken; value: number } | null {
  if ("error" in resolved) {
    reportSlotError(resolved.error, resolved.label, where, "number", repairs);
    return null;
  }
  const value = numberOf(resolved.token, ctx);
  if (value === undefined) {
    reportSlotError("type", resolved.label, where, "number", repairs);
    return null;
  }
  return { token: resolved.token as NumberToken, value };
}

export function lookupToken(value: unknown, table: TokenRefTable): DesignToken | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const ref = text.startsWith("$") ? parseTokenRef(text) : text;
  if (!ref) return undefined;
  const found = resolveTokenRef(ref, table);
  return "token" in found ? found.token : undefined;
}

export function createTokenVarResolver(
  rawTokens: unknown,
  modes: ShorthandModes
): TokenVarFallback | undefined {
  const table = buildTokenRefTable(rawTokens);
  if (table.empty) return undefined;
  const docTheme = themeOf(modes);
  const docNumberMode = numberModeOf(modes);
  return (key, nodeModes) => {
    let found = resolveTokenRef(key, table);
    if ("error" in found && found.error === "unknown") {
      found = resolveTokenRef(`--${key}`, table);
    }
    if (!("token" in found)) return undefined;
    const tok = found.token;
    if (tok.type === "color") {
      return tryColorTokenValue(tok as ColorToken, nodeModes?.theme || docTheme, table.byId);
    }
    const v = tryNumberTokenValue(tok as NumberToken, nodeModes?.numberMode || docNumberMode, table.byId);
    return v !== undefined ? `${v}px` : undefined;
  };
}
