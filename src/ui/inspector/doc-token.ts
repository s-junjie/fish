import type { DesignDocument, DesignToken } from "../../core/dsl/types";
import { addTokenToDoc } from "../../core/interactions/style-ops";

export function ensureDocToken(
  docRef: { current: DesignDocument } | undefined,
  token: DesignToken
): void {
  if (!docRef || docRef.current.tokens?.some((t) => t.id === token.id)) return;
  docRef.current = addTokenToDoc(docRef.current, token);
}
