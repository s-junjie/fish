
import { createId, sanitizeElementId } from "../../_host";

export type AuthoredId =
  | { id: string; renamedFrom?: string }
  | { conflict: string }
  | null;

export function claimAuthoredId(raw: string | null | undefined, taken: Set<string>): AuthoredId {
  const written = (raw ?? "").trim();
  if (!written) return null;
  const id = sanitizeElementId(written);
  if (taken.has(id)) return { conflict: written };
  taken.add(id);
  return id === written ? { id } : { id, renamedFrom: written };
}

export function minterFor(authoredId: string | null): (kind: string) => string {
  let claimed = false;
  return (kind) => {
    if (!claimed && authoredId) {
      claimed = true;
      return authoredId;
    }
    return createId(kind);
  };
}
