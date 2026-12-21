import { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { ViewportBox } from "../../core/geometry/cull";
import { resolvePageExportBounds } from "../../core/geometry/page-bounds";
import { measureDocument, measureElement } from "../../core/measure";
import { layoutDebug } from "../../core/layout-debug";
import { validateDocument } from "../../core/validate";
import { normalizeRuntimeDocument } from "../../core/dsl/normalize/runtime-document";
import { resolveExportDocument, exportCanvasAsDataUrl, exportCanvasAsSvgString } from "../../core/export";
import type { ExportOptions } from "../../core/export";
import { runCheckWith, withFindings, type CheckFinding, type CheckReport } from "../../core/check-report-core";
import { auditTextInk, DEFAULT_TOLERANCE, inkGateLevel } from "../../core/audit/text-ink";
import { collectTextInk, scaledTolerance } from "../canvas/text-ink-samples";
import { fontsSettled } from "../canvas/fonts-settled";
import { withExportSource } from "../canvas/export-source";

interface FishBridgeOptions {
  docRef: { current: DesignDocument };
  canvasContainerRef: { current: HTMLDivElement | null };
  zoom: number;
  pan: { x: number; y: number };
}

interface FishCheckOptions {
  doc?: unknown;
  strict?: boolean;
  geometry?: boolean;
  ink?: boolean;
  strictAssets?: boolean;
}

let live: FishBridgeOptions | null = null;
let installed = false;

function liveViewport(): ViewportBox | undefined {
  const canvas = live?.canvasContainerRef.current?.querySelector("svg");
  if (!canvas || !live) return undefined;
  const r = canvas.getBoundingClientRect();
  const { zoom, pan } = live;
  const zoomNow = zoom || 1;
  return {
    x: (-r.left + pan.x) / zoomNow,
    y: (-r.top + pan.y) / zoomNow,
    width: r.width / zoomNow,
    height: r.height / zoomNow
  };
}

export async function runLiveCheck(
  doc: DesignDocument,
  options: { strict?: boolean; geometry?: boolean; ink?: boolean; strictAssets?: boolean } = {}
): Promise<CheckReport> {
  const fontsReady = await fontsSettled();
  const base = runCheckWith(
    doc,
    {
      strict: options.strict,
      geometry: options.geometry,
      strictAssets: options.strictAssets
    },
    normalizeRuntimeDocument
  );
  if (!options.ink) return base.report;

  const liveContainer = live?.canvasContainerRef.current ?? null;
  const pageBounds = resolvePageExportBounds(doc, getActivePage(doc), { includeEffects: true });
  const collection = liveContainer
    ? await withExportSource(doc, live?.docRef ?? { current: doc }, liveContainer, [pageBounds], async (source) =>
        collectTextInk(doc, doc, source ?? document)
      )
    : collectTextInk(doc, doc);
  const tolerance = scaledTolerance(collection, DEFAULT_TOLERANCE);
  const inkAudit = auditTextInk(collection.samples, tolerance);
  const inkFindings: CheckFinding[] = inkAudit.map((finding) => ({
    source: "ink",
    level: inkGateLevel(finding),
    message: finding.message,
    elementId: finding.elementId,
    code: finding.rule
  }));
  return withFindings(base.report, inkFindings, options.strict ?? false, {
    ink: {
      measured: collection.samples.length > 0,
      fontsReady,
      zoom: Math.round(collection.zoom * 1000) / 1000,
      checked: collection.samples.length,
      skipped: collection.skipped,
      findings: inkAudit
    }
  });
}

function check(options: FishCheckOptions = {}): CheckReport | Promise<CheckReport> {
  if (options.ink && options.doc !== undefined) {
    throw new Error("__fish.check: ink audits the open document; omit `doc`");
  }
  const doc = options.doc !== undefined ? options.doc : live!.docRef.current;
  if (options.ink) return runLiveCheck(doc as DesignDocument, options);
  const base = runCheckWith(doc, {
    candidate: options.doc !== undefined,
    strict: options.strict,
    geometry: options.geometry,
    strictAssets: options.strictAssets
  }, normalizeRuntimeDocument);
  return base.report;
}

function exportThroughBridge<T>(
  options: ExportOptions | undefined,
  run: (doc: DesignDocument, source: HTMLElement | null, opts?: ExportOptions) => Promise<T>
): Promise<T> {
  const current = live!;
  const baseDoc = current.docRef.current;
  const doc = resolveExportDocument(baseDoc, options?.pageId);
  if (!doc) return Promise.reject(new Error(`Unknown page "${options?.pageId}"`));
  const crop = options?.bounds ?? resolvePageExportBounds(doc, getActivePage(doc), { includeEffects: true });
  const docRef = doc === baseDoc ? current.docRef : { current: doc };
  return withExportSource(doc, docRef, current.canvasContainerRef.current, [crop], (source) =>
    run(doc, source, options)
  );
}

function installBridge(): void {
  if (typeof window === "undefined") return;
  (window as any).__fish = {
    get doc() {
      return live!.docRef.current;
    },
    validate: () => validateDocument(live!.docRef.current),
    check,
    measure: (id: string) => measureElement(live!.docRef.current, id, liveViewport()),
    measureAll: () => measureDocument(live!.docRef.current, liveViewport()),
    layoutDebug: () => layoutDebug(live!.docRef.current),
    exportCanvasPng: (options?: ExportOptions) => exportThroughBridge(options, exportCanvasAsDataUrl),
    exportCanvasSvg: (options?: ExportOptions) => exportThroughBridge(options, exportCanvasAsSvgString),
    normalize: (candidate: unknown) => normalizeRuntimeDocument(candidate)
  };
}

export function useFishBridge(options: FishBridgeOptions): void {
  live = options;
  if (installed || typeof window === "undefined") return;
  installed = true;
  installBridge();
}
