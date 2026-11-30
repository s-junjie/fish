import { useRef } from "preact/hooks";
import type { DesignDocument } from "../../core/dsl/types";
import { refreshFontStatus } from "../../core/fonts/font-status";

export function useFontStatusSync(doc: DesignDocument | null): void {
  const synced = useRef<DesignDocument | null>(null);
  if (synced.current !== doc) {
    synced.current = doc;
    refreshFontStatus(doc);
  }
}
