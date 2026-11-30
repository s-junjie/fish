
import type {
  ColorToken,
  ColorTokenValue,
  DesignToken,
  NumberToken,
  NumberTokenValue,
  TokenAliasRef
} from "./types";

export const DEFAULT_THEME = "default";

const MAX_ALIAS_DEPTH = 16;

export type TokenLookup = ReadonlyMap<string, DesignToken> | readonly DesignToken[];

export type TokenResolveError = "cycle" | "dangling" | "type-mismatch";

export type TokenResolution<T> =
  | { ok: true; value: T; isAlias: boolean; chain: string[] }
  | { ok: false; error: TokenResolveError; isAlias: true; chain: string[] };

export function isTokenAliasRef(value: unknown): value is TokenAliasRef {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as TokenAliasRef).ref === "string" &&
    (value as TokenAliasRef).ref.length > 0
  );
}

const arrayMapCache = new WeakMap<readonly DesignToken[], ReadonlyMap<string, DesignToken>>();

export function toTokenMap(tokens: TokenLookup): ReadonlyMap<string, DesignToken>;
export function toTokenMap(tokens?: TokenLookup): ReadonlyMap<string, DesignToken> | undefined;
export function toTokenMap(tokens?: TokenLookup): ReadonlyMap<string, DesignToken> | undefined {
  if (!tokens) return undefined;
  if (tokens instanceof Map) return tokens;
  if (Array.isArray(tokens)) {
    const cached = arrayMapCache.get(tokens);
    if (cached) return cached;
    const built = new Map<string, DesignToken>();
    for (const t of tokens) {
      if (!built.has(t.id)) built.set(t.id, t);
    }
    arrayMapCache.set(tokens, built);
    return built;
  }
  return tokens as ReadonlyMap<string, DesignToken>;
}

export function lookupToken(tokens: TokenLookup | undefined, id: string): DesignToken | undefined {
  return toTokenMap(tokens)?.get(id);
}

function resolveSlot<T extends string | number>(
  token: DesignToken,
  expectedType: "color" | "number",
  mode: string | undefined,
  tokens: ReadonlyMap<string, DesignToken> | undefined,
  isLiteral: (v: unknown) => v is T,
  visited: Set<string>,
  depth: number
): TokenResolution<T> {
  const slot =
    mode && token.modes && token.modes[mode] !== undefined
      ? token.modes[mode]
      : token.value;

  if (isLiteral(slot)) {
    return { ok: true, value: slot, isAlias: depth > 0, chain: [token.id] };
  }

  if (!isTokenAliasRef(slot)) {
    return { ok: false, error: "type-mismatch", isAlias: true, chain: [token.id] };
  }

  const targetId = slot.ref;
  if (visited.has(targetId) || depth >= MAX_ALIAS_DEPTH) {
    return { ok: false, error: "cycle", isAlias: true, chain: [token.id, targetId] };
  }

  const target = tokens?.get(targetId);
  if (!target) {
    return { ok: false, error: "dangling", isAlias: true, chain: [token.id, targetId] };
  }
  if (target.type !== expectedType) {
    return { ok: false, error: "type-mismatch", isAlias: true, chain: [token.id, targetId] };
  }

  const nextVisited = new Set(visited);
  nextVisited.add(targetId);
  const inner = resolveSlot(target, expectedType, mode, tokens, isLiteral, nextVisited, depth + 1);
  return {
    ...inner,
    isAlias: true,
    chain: [token.id, ...inner.chain]
  };
}

const isStringLiteral = (v: unknown): v is string => typeof v === "string";
const isFiniteNumberLiteral = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function resolveColorTokenValue(
  token: ColorToken,
  theme?: string,
  tokens?: TokenLookup
): TokenResolution<string> {
  return resolveSlot(
    token,
    "color",
    theme,
    toTokenMap(tokens),
    isStringLiteral,
    new Set([token.id]),
    0
  );
}

export function resolveNumberTokenValue(
  token: NumberToken,
  mode?: string,
  tokens?: TokenLookup
): TokenResolution<number> {
  return resolveSlot(
    token,
    "number",
    mode,
    toTokenMap(tokens),
    isFiniteNumberLiteral,
    new Set([token.id]),
    0
  );
}

export function tryColorTokenValue(
  token: ColorToken,
  theme?: string,
  tokens?: TokenLookup
): string | undefined {
  const res = resolveColorTokenValue(token, theme, tokens);
  return res.ok ? res.value : undefined;
}

export function tryNumberTokenValue(
  token: NumberToken,
  mode?: string,
  tokens?: TokenLookup
): number | undefined {
  const res = resolveNumberTokenValue(token, mode, tokens);
  return res.ok ? res.value : undefined;
}

export function colorTokenValue(
  token: ColorToken,
  theme?: string,
  tokens?: TokenLookup
): string {
  return tryColorTokenValue(token, theme, tokens) ?? "#000000";
}

export function numberTokenValue(
  token: NumberToken,
  mode?: string,
  tokens?: TokenLookup
): number {
  return tryNumberTokenValue(token, mode, tokens) ?? 0;
}

export function directTokenRefs(token: DesignToken): string[] {
  const refs: string[] = [];
  if (isTokenAliasRef(token.value)) refs.push(token.value.ref);
  if (token.modes) {
    for (const v of Object.values(token.modes)) {
      if (isTokenAliasRef(v)) refs.push(v.ref);
    }
  }
  return refs;
}

export function wouldTokenAliasCycle(
  tokens: TokenLookup,
  sourceId: string,
  targetId: string
): boolean {
  if (sourceId === targetId) return true;
  const map = toTokenMap(tokens);
  if (!map) return false;
  const seen = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === sourceId) return true;
    if (seen.has(curr)) continue;
    seen.add(curr);
    const tok = map.get(curr);
    if (!tok) continue;
    for (const nextRef of directTokenRefs(tok)) {
      stack.push(nextRef);
    }
  }
  return false;
}

export function collectDependentTokenIds(
  tokens: readonly DesignToken[],
  seedId: string
): Set<string> {
  const reverse = new Map<string, string[]>();
  for (const tok of tokens) {
    for (const refId of directTokenRefs(tok)) {
      const list = reverse.get(refId) ?? [];
      list.push(tok.id);
      reverse.set(refId, list);
    }
  }
  const affected = new Set<string>([seedId]);
  const queue = [seedId];
  while (queue.length > 0) {
    const curr = queue.pop()!;
    for (const parentId of reverse.get(curr) ?? []) {
      if (!affected.has(parentId)) {
        affected.add(parentId);
        queue.push(parentId);
      }
    }
  }
  return affected;
}

export function rawTokenSlot(
  token: ColorToken,
  modeId?: string,
  baseModeId?: string
): ColorTokenValue;
export function rawTokenSlot(
  token: NumberToken,
  modeId?: string,
  baseModeId?: string
): NumberTokenValue;
export function rawTokenSlot(
  token: DesignToken,
  modeId?: string,
  baseModeId?: string
): ColorTokenValue | NumberTokenValue;
export function rawTokenSlot(
  token: DesignToken,
  modeId?: string,
  baseModeId?: string
): ColorTokenValue | NumberTokenValue {
  if (modeId && modeId !== baseModeId && token.modes && token.modes[modeId] !== undefined) {
    return token.modes[modeId];
  }
  return token.value;
}

interface ModeSource {
  activeTheme?: unknown;
  activeNumberMode?: unknown;
  modes?: unknown;
  numberModes?: unknown;
}

function firstModeId(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined;
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const id = (entry as { id?: unknown }).id;
    if (typeof id === "string" && id) return id;
  }
  return undefined;
}

export function themeOf(doc: ModeSource): string {
  if (typeof doc.activeTheme === "string" && doc.activeTheme) return doc.activeTheme;
  return firstModeId(doc.modes) ?? DEFAULT_THEME;
}

export function numberModeOf(doc: ModeSource): string {
  if (typeof doc.activeNumberMode === "string" && doc.activeNumberMode) return doc.activeNumberMode;
  return firstModeId(doc.numberModes) ?? DEFAULT_THEME;
}
