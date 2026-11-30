
import type {
  DesignDocument,
  DesignStyle,
  DesignToken
} from "../dsl/types";

export interface StyleTables {
  tokens: readonly DesignToken[];
  styles: readonly DesignStyle[];
}

export function styleTables(doc: Pick<DesignDocument, "tokens" | "styles">): StyleTables {
  return { tokens: doc.tokens ?? [], styles: doc.styles ?? [] };
}

const styleMaps = new WeakMap<readonly DesignStyle[], { map: Map<string, DesignStyle>; length: number }>();
const tokenMaps = new WeakMap<readonly DesignToken[], { map: Map<string, DesignToken>; length: number }>();

export function tokenMap(tokens: readonly DesignToken[]): Map<string, DesignToken> {
  const cached = tokenMaps.get(tokens);
  if (cached && cached.length === tokens.length) return cached.map;
  const map = new Map(tokens.map((token) => [token.id, token]));
  tokenMaps.set(tokens, { map, length: tokens.length });
  return map;
}

export function styleMap(styles: readonly DesignStyle[]): Map<string, DesignStyle> {
  const cached = styleMaps.get(styles);
  if (cached && cached.length === styles.length) return cached.map;
  const map = new Map(styles.map((style) => [style.id, style]));
  styleMaps.set(styles, { map, length: styles.length });
  return map;
}

export { colorTokenValue, numberTokenValue } from "../dsl/token-value";
