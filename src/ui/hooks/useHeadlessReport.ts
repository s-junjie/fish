
import { useRefEffect } from "./lifecycle";
import type { DesignDocument } from "../../core/dsl/types";
import { normalizeRuntimeDocument } from "../../core/dsl/normalize/runtime-document";
import { parseLenientJson } from "../../core/dsl/lenient-json";
import { findPage, getActivePage } from "../../core/dsl/document-ops";
import { parseReportRequest, screenshotPlan } from "../../core/export-request";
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

export function useHeadlessReport(
  doc: DesignDocument,
  docRef: Ref<DesignDocument>,
): [{ x: number; y: number } | null, (el: Element | null) => void] {
  const request = typeof window !== "undefined" ? parseReportRequest(window.location.search) : null;
  const host = useRefEffect<Element>(() => {
    if (!request) return;

    const publish = async () => {
      const current = docRef.current;
      const raw = rawBlockRepairs();
      const rawDoc = rawBlockDocument();
      const prepared = laidOutDocument(current, rawDoc);
      const live = prepared.document;
      const page = getActivePage(live);
      const canvas = {
        width: page.canvas?.width ?? live.canvas?.width ?? 0,
        height: page.canvas?.height ?? live.canvas?.height ?? 0
      };
      const scale = request.scale;
      const wholePage = screenshotPlan(canvas.width, canvas.height, scale);
      const report: Record<string, unknown> = {
        ok: true,
        version: live.version,
        page: { id: page.id, name: page.name },
        canvas,
        scale,
        window: wholePage.window,
        expected: wholePage.expected,
        repairs: raw.repairs,
        validate: validateDocument(live),
        ...(prepared.findings.length > 0 ? { layout: prepared.findings } : {})
      };

      if (raw.parseError) {
        report.ok = false;
        report.error = `the #design-doc block is not valid JSON — ${raw.parseError}`;
        delete report.window;
        delete report.expected;
      } else if (request.page && !findPage(current, request.page)) {
        report.ok = false;
        report.error = `no page matching "${request.page}" in this document`;
        delete report.window;
        delete report.expected;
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
        const collection = collectTextInk(live, rawDoc);
        const px = request.auditTolerance ?? DEFAULT_TOLERANCE.x;
        const tolerance = scaledTolerance(collection, { x: px, y: px });
        const findings = auditTextInk(collection.samples, tolerance);
        report.audit = {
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

      let el = document.getElementById(REPORT_ID) as HTMLScriptElement | null;
      if (!el) {
        el = document.createElement("script");
        el.id = REPORT_ID;
        el.type = "application/json";
        document.body.appendChild(el);
      }
      el.textContent = JSON.stringify(report).replace(/</g, "\\u003c");
    };

    publish();
    const timer = setTimeout(publish, 400);
    return () => clearTimeout(timer);
  }, [doc, request]);

  return [request?.origin ?? null, host];
}
