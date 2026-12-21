import { useRef } from "preact/hooks";
import { useRefEffect } from "./lifecycle";
import type { DesignDocument } from "../../core/dsl/types";
import { normalizeRuntimeDocument } from "../../core/dsl/normalize/runtime-document";
import { parseLenientJson } from "../../core/dsl/lenient-json";
import { findPage, getActivePage } from "../../core/dsl/document-ops";
import { parseReportRequest, screenshotPlan } from "../../core/export-request";
import { hasExplicitCanvasSize, resolvePageExportBounds } from "../../core/geometry/page-bounds";
import { measureElement } from "../../core/measure";
import { validateDocument } from "../../core/validate";
import { laidOutDocument } from "../../core/layout-report";
import { AUDITED_RULES, auditTextInk, DEFAULT_TOLERANCE } from "../../core/audit/text-ink";
import { collectTextInk, scaledTolerance } from "../canvas/text-ink-samples";
import { fontsSettled } from "../canvas/fonts-settled";
import { scopeValidate } from "../../core/report-scope";
import type { CompileDiagnostic } from "../../core/compile";

const REPORT_ID = "fish-report";

interface Ref<T> {
  current: T;
}

function rawBlockRepairs(): { repairs: unknown[]; parseError?: string } {
  const block = document.getElementById("design-doc");
  if (!block?.textContent?.trim()) return { repairs: [] };
  try {
    return { repairs: normalizeRuntimeDocument(parseLenientJson(block.textContent)).repairs as unknown[] };
  } catch (err) {
    return { repairs: [], parseError: err instanceof Error ? err.message : String(err) };
  }
}

function rawBlockDocument(): unknown {
  const block = document.getElementById("design-doc");
  if (!block?.textContent?.trim()) return null;
  try {
    return parseLenientJson(block.textContent);
  } catch {
    return null;
  }
}

function writeReportScript(report: Record<string, unknown>): void {
  let el = document.getElementById(REPORT_ID) as HTMLScriptElement | null;
  if (!el) {
    el = document.createElement("script");
    el.id = REPORT_ID;
    el.type = "application/json";
    document.body.appendChild(el);
  }
  el.textContent = JSON.stringify(report).replace(/</g, "\\u003c");
}

function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => setTimeout(resolve, 20);
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(done));
    } else {
      done();
    }
  });
}

function measurePageInk(live: DesignDocument, rawDoc: unknown, fontsReady: boolean, auditTolerance?: number) {
  const collection = collectTextInk(live, rawDoc);
  const px = auditTolerance ?? DEFAULT_TOLERANCE.x;
  const tolerance = scaledTolerance(collection, { x: px, y: px });
  const findings = auditTextInk(collection.samples, tolerance);
  return {
    ok: !findings.some((f) => f.level === "error"),
    fontsReady,
    zoom: Math.round(collection.zoom * 1000) / 1000,
    tolerance,
    checked: collection.samples.length,
    skipped: collection.skipped,
    findings,
    rules: [...AUDITED_RULES]
  };
}

export function useHeadlessReport(
  doc: DesignDocument,
  docRef: Ref<DesignDocument>,
  switchPage?: (pageId: string) => void
): [{ x: number; y: number } | null, (el: Element | null) => void] {
  const request = typeof window !== "undefined" ? parseReportRequest(window.location.search) : null;
  const multiAuditStartedRef = useRef(false);
  const host = useRefEffect<Element>(() => {
    if (!request) return;

    if (request.audit && request.auditPages && request.auditPages.length > 0 && switchPage) {
      if (multiAuditStartedRef.current) return;
      multiAuditStartedRef.current = true;
      let cancelled = false;
      const runBatchAudit = async () => {
        const raw = rawBlockRepairs();
        const rawDoc = rawBlockDocument();
        const fontsReady = await fontsSettled();
        const audits: Record<string, ReturnType<typeof measurePageInk>> = {};
        const targets = request.auditPages!.includes("all")
          ? (docRef.current.pages ?? []).map((p) => p.id)
          : request.auditPages!;
        for (const query of targets) {
          if (cancelled) return;
          const found = findPage(docRef.current, query);
          if (!found) continue;
          if (getActivePage(docRef.current).id !== found.id) {
            switchPage(found.id);
            await waitForPaint();
          } else {
            await waitForPaint();
          }
          if (cancelled) return;
          const prepared = laidOutDocument(docRef.current, rawDoc);
          audits[found.id] = measurePageInk(prepared.document, rawDoc, fontsReady, request.auditTolerance);
        }
        if (cancelled) return;
        const current = docRef.current;
        const page = getActivePage(current);
        writeReportScript({
          ok: !raw.parseError,
          ...(raw.parseError ? { error: `the #design-doc block is not valid JSON — ${raw.parseError}` } : {}),
          version: current.version,
          page: { id: page.id, name: page.name },
          repairs: raw.repairs,
          audits
        });
      };
      void runBatchAudit();
      return () => {
        cancelled = true;
      };
    }

    const publish = async () => {
      const current = docRef.current;
      const raw = rawBlockRepairs();
      const rawDoc = rawBlockDocument();
      const prepared = laidOutDocument(current, rawDoc);
      const live = prepared.document;
      const page = getActivePage(live);
      const pageCanvas = page.canvas ?? live.canvas;
      const canvas = hasExplicitCanvasSize(pageCanvas)
        ? { width: pageCanvas.width, height: pageCanvas.height }
        : {};
      const pageBounds = resolvePageExportBounds(live, page);
      const scale = request.scale;
      const wholePage = screenshotPlan(pageBounds.width, pageBounds.height, scale);
      const report: Record<string, unknown> = {
        ok: true,
        version: live.version,
        page: { id: page.id, name: page.name },
        canvas,
        scale,
        window: wholePage.window,
        expected: wholePage.expected,
        ...(!request.elementId && (pageBounds.x !== 0 || pageBounds.y !== 0)
          ? { origin: `${pageBounds.x},${pageBounds.y}` }
          : {}),
        repairs: raw.repairs,
        validate: validateDocument(live),
        ...(prepared.findings.length > 0 ? { layout: prepared.findings } : {})
      };

      if (raw.parseError) {
        report.ok = false;
        report.error = `the #design-doc block is not valid JSON — ${raw.parseError}`;
        delete report.window;
        delete report.expected;
        delete report.origin;
      } else if (request.page && !findPage(current, request.page)) {
        report.ok = false;
        report.error = `no page matching "${request.page}" in this document`;
        delete report.window;
        delete report.expected;
        delete report.origin;
      }

      if (request.elementId) {
        const measured = measureElement(live, request.elementId);
        if (!measured) {
          report.ok = false;
          report.error = `no element with id "${request.elementId}" in this document`;
          delete report.window;
          delete report.expected;
        } else {
          const region = screenshotPlan(measured.width, measured.height, scale);
          report.element = measured;
          report.window = region.window;
          report.expected = region.expected;
          report.origin = `${measured.x},${measured.y}`;
          const scoped = scopeValidate(live, request.elementId, report.validate as CompileDiagnostic[]);
          if (scoped) {
            report.validate = scoped.inScope;
            report.validateElsewhere = scoped.elsewhere;
            report.scope = { elementId: scoped.elementId, elements: scoped.elements };
          }
        }
      }

      if (request.audit) {
        const fontsReady = await fontsSettled();
        report.audit = measurePageInk(live, rawDoc, fontsReady, request.auditTolerance);
      }

      writeReportScript(report);
    };

    publish();
    const timer = setTimeout(publish, 400);
    return () => clearTimeout(timer);
  }, [doc, request, switchPage]);

  return [request?.origin ?? null, host];
}
