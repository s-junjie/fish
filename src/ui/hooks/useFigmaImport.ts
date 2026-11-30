import { useCallback, useRef } from "preact/hooks";
import { getActivePage } from "../../core/dsl/document-ops";
import type { DesignDocument, DesignElement } from "../../core/dsl/types";
import { figmaImportErrorMessage, readFigmaImportFile } from "../../core/import/figma-file-read";
import type { ImportFigmaFileOutcome } from "../../core/import/figma-import";
import type { FigmaImportOptions } from "../../core/import/figma-types";
import { landFigmaImport } from "../../core/import/figma-landing";
import { FigmaExportError } from "../../core/import/figma-export";
import { describeImportRefusal, refuseFile } from "../../core/import/import-limits";
import { FigmaBundleError } from "../../core/import/figma-bundle";
import { withImportedDesignSystem } from "../../core/import/imported-tokens";
import { t } from "../../i18n";

interface UseFigmaImportOptions {
  docRef: { current: DesignDocument };
  commitSnapshot: (doc: DesignDocument) => void;
  select: (ids: Set<string>) => void;
  showHint?: (message: string) => void;
  setPan: (pan: { x: number; y: number }) => void;
  setZoom: (zoom: number) => void;
}

const MIN_ZOOM = 0.05;

export type ImportProgress = (stage: "images", done: number, total: number) => void;

export function useFigmaImport({
  docRef,
  commitSnapshot,
  select,
  showHint,
  setPan,
  setZoom
}: UseFigmaImportOptions) {
  const busyRef = useRef(false);

  const commitImport = useCallback(
    (result: ImportFigmaFileOutcome, extraNotes: string[], paste: boolean) => {
      const landing = landFigmaImport(docRef.current, result, { paste });

      commitSnapshot({ ...landing.doc, ...withImportedDesignSystem(landing.doc, result.tokens) });
      select(landing.landedIds);
      focusOn(landing.landed, setPan, setZoom);

      const { elementCount, pageCount, downgraded, unmapped, styleBindings, tokensCreated, stylesCreated } = result.report;
      const name = landing.ontoCurrentPage
        ? getActivePage(landing.doc).name
        : result.pages[result.activePageIndex].name;
      const partial = downgraded.length > 0;
      const message = landing.ontoCurrentPage
        ? t(partial ? "figmaImport.pastedPartial" : "figmaImport.pasted", {
            n: elementCount,
            name,
            k: downgraded.length
          })
        : t(partial ? "figmaImport.donePartial" : "figmaImport.done", {
            n: elementCount,
            name,
            k: partial ? downgraded.length : pageCount
          });
      const notes = [
        tokensCreated > 0 ? t("figmaImport.tokenNote", { n: tokensCreated }) : "",
        stylesCreated > 0 ? t("figmaImport.styleNote", { n: stylesCreated }) : "",
        styleBindings > 0 ? t("figmaImport.boundNote", { n: styleBindings }) : "",
        unmapped.length > 0 ? t("figmaImport.unmappedNote", { n: unmapped.length }) : "",
        ...extraNotes
      ].filter(Boolean);
      showHint?.(notes.length > 0 ? `${message} · ${notes.join(" · ")}` : message);
    },
    [docRef, commitSnapshot, select, showHint, setPan, setZoom]
  );

  const guarded = useCallback(
    async (
      read: (existing: FigmaImportOptions, onProgress?: ImportProgress) => Promise<{ result: ImportFigmaFileOutcome; notes: string[] }>,
      paste: boolean
    ) => {
      if (busyRef.current) return;
      busyRef.current = true;
      try {
        const { result, notes } = await read(
          { styles: docRef.current.styles ?? [], tokens: docRef.current.tokens ?? [] },
          (stage, done, total) => {
            if (stage === "images" && total > 0) showHint?.(t("figmaImport.progressImages", { n: done, k: total }));
          }
        );
        commitImport(result, notes, paste);
      } catch (err) {
        if (!(err instanceof FigmaExportError || err instanceof FigmaBundleError)) {
          console.error("Figma import failed:", err);
        }
        showHint?.(figmaImportErrorMessage(err));
      } finally {
        busyRef.current = false;
      }
    },
    [docRef, commitImport, showHint]
  );

  const importFigmaExport = useCallback(
    (file: File, options?: { paste?: boolean }) => {
      const oversize = refuseFile(file.size);
      if (oversize) {
        showHint?.(describeImportRefusal(oversize));
        return Promise.resolve();
      }
      return guarded(
        async (existing, report) => readFigmaImportFile(file, existing, { onProgress: report }),
        options?.paste === true
      );
    },
    [guarded, showHint]
  );

  return { importFigmaExport };
}

function focusOn(
  elements: DesignElement[],
  setPan: (pan: { x: number; y: number }) => void,
  setZoom: (zoom: number) => void
): void {
  const bounds = contentBounds(elements);
  if (!bounds) return;

  const left = document.querySelector('[data-ui-panel="left"]')?.getBoundingClientRect();
  const right = document.querySelector('[data-ui-panel="right"]')?.getBoundingClientRect();
  const x0 = left && left.width > 0 ? left.right : 0;
  const x1 = right && right.width > 0 ? right.left : window.innerWidth;
  const area =
    x1 - x0 > 120
      ? { left: x0, top: 0, width: x1 - x0, height: window.innerHeight }
      : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

  const width = Math.max(1, bounds.maxX - bounds.minX);
  const height = Math.max(1, bounds.maxY - bounds.minY);
  const zoom = Math.max(MIN_ZOOM, Math.min(1, (area.width * 0.9) / width, (area.height * 0.8) / height));
  setZoom(zoom);
  setPan({
    x: Math.round(area.left + (area.width - width * zoom) / 2 - bounds.minX * zoom),
    y: Math.round(area.top + (area.height - height * zoom) / 2 - bounds.minY * zoom)
  });
}

function contentBounds(elements: DesignElement[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (list: DesignElement[], ox: number, oy: number) => {
    for (const el of list) {
      if (el.visible === false) continue;
      const x = ox + el.x;
      const y = oy + el.y;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + el.width);
      maxY = Math.max(maxY, y + el.height);
      const children = (el as { children?: DesignElement[] }).children;
      if (children?.length) walk(children, x, y);
    }
  };
  walk(elements, 0, 0);
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}
