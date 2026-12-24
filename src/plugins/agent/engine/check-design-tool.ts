import type { CheckReport } from "../../../core/check-report-core";
import type { DesignDocument } from "../../../core/dsl/types";
import { flattenElements, normalizeRuntimeDocument, runCheckWith, withActivePage } from "../../_host";
import { rememberedToolPageId } from "./page-memory";
import { resolvePageScope } from "./page-scope";
import { summarizeCheckReport, summarizeNewCheckReport } from "./sandbox-commit";
import { toolError } from "./tool-error";
import type { ToolExecContext } from "./tools";
import { waitForDomRender } from "./wait-dom-render";

function filterReportToPageIds(report: CheckReport, pageIds: ReadonlySet<string>): CheckReport {
  const findings = report.findings.filter((f) => Boolean(f.elementId && pageIds.has(f.elementId)));
  const counts = { ...report.counts };
  counts.error = findings.filter((f) => f.level === "error").length;
  counts.warning = findings.filter((f) => f.level === "warning").length;
  counts.info = findings.filter((f) => f.level === "info").length;
  return { ...report, ok: counts.error === 0, counts, findings };
}

export async function runCheckDesignTool(
  args: Record<string, unknown>,
  exec: ToolExecContext,
  doc: DesignDocument,
  pageParam: string | undefined
): Promise<{ ok: boolean; output: string }> {
  const pageScope = resolvePageScope(doc, pageParam ?? rememberedToolPageId(exec.host, doc));
  if (!pageScope.ok) return { ok: false, output: toolError(pageScope.error, pageScope.hint, { pages: pageScope.pages }) };
  const targetPage = pageScope.page;
  const isActivePage = targetPage.id === doc.activePageId;
  let report: CheckReport;
  let inkSkipped: string | undefined;
  if (isActivePage) {
    if (!exec.host.checkLive) {
      return { ok: false, output: toolError("checkLive is unavailable in this host", "Skip check_design and finish with the available tools.") };
    }
    await waitForDomRender();
    report = await exec.host.checkLive({
      strict: Boolean(args.strict),
      geometry: args.geometry !== false,
      ink: args.ink !== false,
      ...(args.strictAssets ? { strictAssets: true } : {})
    });
  } else {
    const scoped = withActivePage(doc, targetPage.id);
    report = runCheckWith(
      scoped,
      {
        strict: Boolean(args.strict),
        geometry: args.geometry !== false,
        ...(args.strictAssets ? { strictAssets: true } : {})
      },
      normalizeRuntimeDocument
    ).report;
    inkSkipped = "inactive-page";
  }
  const pageIds = new Set(flattenElements(targetPage.children ?? []).map((el) => el.id));
  let scopedReport = pageParam || !isActivePage ? filterReportToPageIds(report, pageIds) : report;
  if (inkSkipped && args.ink !== false) {
    const pageLabel = targetPage.name ?? targetPage.id;
    scopedReport = {
      ...scopedReport,
      findings: [
        ...scopedReport.findings,
        {
          source: "ink",
          level: "info",
          code: "ink-skipped-inactive-page",
          message: `Text ink was not checked: page "${pageLabel}" is not the active page, and ink is measured only on the active page. Ask the user to open "${pageLabel}" in the editor before re-running check_design for ink checks, or pass ink: false to silence this notice.`
        }
      ],
      counts: { ...scopedReport.counts, info: (scopedReport.counts.info ?? 0) + 1 }
    };
  }
  const excludeCodes = Array.isArray(args.excludeCodes)
    ? new Set(args.excludeCodes.filter((c): c is string => typeof c === "string" && c.trim().length > 0).map((c) => c.trim()))
    : null;
  if (excludeCodes && excludeCodes.size > 0) {
    const filtered = scopedReport.findings.filter((f) => !f.code || !excludeCodes.has(f.code));
    const counts = {
      error: filtered.filter((f) => f.level === "error").length,
      warning: filtered.filter((f) => f.level === "warning").length,
      info: filtered.filter((f) => f.level === "info").length
    };
    scopedReport = { ...scopedReport, ok: counts.error === 0, counts, findings: filtered };
  }
  const extra = inkSkipped ? { inkSkipped } : {};
  if (args.scope === "all") {
    return { ok: scopedReport.ok, output: JSON.stringify({ ...summarizeCheckReport(scopedReport), ...extra }) };
  }
  const explicitTargets = Array.isArray(args.targetIds)
    ? new Set(args.targetIds.filter((id): id is string => typeof id === "string" && id.length > 0))
    : null;
  const activeScope =
    explicitTargets && explicitTargets.size > 0
      ? explicitTargets
      : exec.getTouchedIds && exec.getTouchedIds().size > 0
        ? exec.getTouchedIds()
        : exec.selectedIds.size > 0
          ? exec.selectedIds
          : null;
  if (activeScope) {
    const scoped = summarizeNewCheckReport(exec.beforeDoc ?? doc, scopedReport, activeScope, doc);
    return { ok: scoped.ok, output: JSON.stringify({ ...scoped, ...extra }) };
  }
  return { ok: scopedReport.ok, output: JSON.stringify({ ...summarizeCheckReport(scopedReport), ...extra }) };
}
