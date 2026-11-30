import { DesignDocument } from "../../core/dsl/types";
import { ViewportBox } from "../../core/geometry/cull";
import { measureDocument, measureElement } from "../../core/measure";
import { layoutDebug } from "../../core/layout-debug";
import { validateDocument } from "../../core/validate";
import { normalizeRuntimeDocument } from "../../core/dsl/normalize/runtime-document";
import { exportCanvasAsDataUrl, exportCanvasAsSvgString } from "../../core/export";
import type { ExportOptions } from "../../core/export";
import { runCheckWith, withFindings, type CheckFinding, type CheckReport } from "../../core/check-report-core";
import { auditTextInk, DEFAULT_TOLERANCE } from "../../core/audit/text-ink";
import { collectTextInk, scaledTolerance } from "../canvas/text-ink-samples";
import { fontsSettled } from "../canvas/fonts-settled";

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

function check(options: FishCheckOptions = {}): CheckReport | Promise<CheckReport> {
  if (options.ink && options.doc !== undefined) {
    throw new Error("__fish.check: ink audits the open document; omit `doc`");
  }
  const doc = options.doc !== undefined ? options.doc : live!.docRef.current;
  const base = runCheckWith(doc, {
    candidate: options.doc !== undefined,
    strict: options.strict,
    geometry: options.geometry
  }, normalizeRuntimeDocument);
  if (!options.ink) return base.report;

  return (async (): Promise<CheckReport> => {
    const fontsReady = await fontsSettled();
    const current = live!.docRef.current;
    const collection = collectTextInk(current, current);
    const tolerance = scaledTolerance(collection, DEFAULT_TOLERANCE);
    const inkAudit = auditTextInk(collection.samples, tolerance);
    const inkFindings: CheckFinding[] = inkAudit.map((finding) => ({
      source: "ink",
      level: finding.level,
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
  })();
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
    exportCanvasPng: (options?: ExportOptions) =>
      exportCanvasAsDataUrl(live!.docRef.current, live!.canvasContainerRef.current, options),
    exportCanvasSvg: (options?: ExportOptions) =>
      exportCanvasAsSvgString(live!.docRef.current, live!.canvasContainerRef.current, options),
    normalize: (candidate: unknown) => normalizeRuntimeDocument(candidate)
  };
}

export function useFishBridge(options: FishBridgeOptions): void {
  live = options;
  if (installed || typeof window === "undefined") return;
  installed = true;
  installBridge();
}
