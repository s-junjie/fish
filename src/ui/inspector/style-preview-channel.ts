import { createContext } from "preact";
import { useContext, useMemo, useRef } from "preact/hooks";
import type { DesignDocument, DesignStyle } from "../../core/dsl/types";
import { previewStyleInDoc } from "../../core/interactions/style-ops";

export interface StylePreview {
  preview(style: DesignStyle, elementIds?: readonly string[]): void;
  discard(): void;
}

const INERT: StylePreview = {
  preview() {},
  discard() {}
};

export const StylePreviewContext = createContext<StylePreview>(INERT);

export function useStylePreview(): StylePreview {
  return useContext(StylePreviewContext);
}

export function useStylePreviewController(
  docRef: { current: DesignDocument },
  setDoc: (updater: (doc: DesignDocument) => DesignDocument) => void
): StylePreview {
  const before = useRef<DesignDocument | null>(null);
  const shown = useRef<DesignDocument | null>(null);

  return useMemo<StylePreview>(
    () => ({
      preview(style, elementIds = []) {
        const current = docRef.current;
        if (!before.current) before.current = current;
        const next = previewStyleInDoc(current, style, elementIds);
        shown.current = next;
        setDoc(() => next);
      },
      discard() {
        const original = before.current;
        const previewed = shown.current;
        before.current = null;
        shown.current = null;
        if (!original || docRef.current !== previewed) return;
        setDoc(() => original);
      }
    }),
    [docRef, setDoc]
  );
}
