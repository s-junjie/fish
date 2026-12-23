import type { CompileDiagnostic } from "./compile";
import type { DesignDocument } from "./dsl/types";
import type { NormalizationRepair, NormalizeResult } from "./dsl/normalize/shared";
import { validateDocument } from "./validate";
import { geometryReport, type GeometryFinding } from "./geometry-report";
import { layoutDefects } from "./layout-debug";
import { getActivePage } from "./dsl/document-ops";
import { textMeasurementMode } from "./geometry/text-measure";
import { checkVerdict } from "./check-verdict";
import { assetDiagnostics } from "./asset-diagnostics";
import { fontDiagnostics } from "./font-diagnostics";
import { adjustDiagnostics } from "./adjust-diagnostics";
import type { LayoutFinding } from "./layout-report";
import type { InkFinding } from "./audit/text-ink";
import { reuseSuggestions } from "./component-suggestions";

export type CheckLevel = "error" | "warning" | "info";
export type CheckSource = "normalize" | "validate" | "layout" | "geometry" | "assets" | "fonts" | "adjust" | "ink" | "structure";

export interface CheckFinding {
  source: CheckSource;
  level: CheckLevel;
  message: string;
  elementId?: string;
  code?: string;
  path?: string;
  hint?: string;
  estimated?: boolean;
}

export interface CheckInkReport {
  measured: boolean;
  fontsReady: boolean;
  zoom: number;
  checked: number;
  skipped: Array<{ elementId: string; reason: string }>;
  findings: InkFinding[];
}

export interface CheckReport {
  ok: boolean;
  counts: Record<CheckLevel, number>;
  repairs: NormalizationRepair[];
  lossyRepairs: number;
  findings: CheckFinding[];
  failReason: string;
  geometry?: GeometryFinding[];
  ink?: CheckInkReport;
}

export interface RunCheckOptions {
  candidate?: boolean;
  strict?: boolean;
  geometry?: boolean;
  assets?: boolean;
  strictAssets?: boolean;
  fonts?: boolean;
  resolveLocalFont?: (src: string) => boolean;
  adjust?: boolean;
  skipVisualPages?: ReadonlySet<string>;
  layoutFindings?: LayoutFinding[];
}

export interface RunCheckResult {
  document: DesignDocument;
  repairs: NormalizationRepair[];
  diagnostics: CompileDiagnostic[];
  geometry: GeometryFinding[];
  layoutDefects: CheckFinding[];
  assetFindings: CompileDiagnostic[];
  fontFindings: CompileDiagnostic[];
  adjustFindings: CompileDiagnostic[];
  report: CheckReport;
}

export type DocumentNormalizer = (input: unknown) => NormalizeResult;

const repairFinding = (repair: NormalizationRepair): CheckFinding => ({
  source: "normalize",
  level: repair.severity === "info" ? "info" : "warning",
  message: repair.message,
  path: repair.path,
  code: repair.kind
});

const diagnosticFinding = (source: CheckSource) => (diagnostic: CompileDiagnostic): CheckFinding => ({
  source,
  level: diagnostic.level,
  message: diagnostic.message,
  ...(diagnostic.elementId ? { elementId: diagnostic.elementId } : {}),
  ...(diagnostic.hint ? { hint: diagnostic.hint } : {}),
  ...(diagnostic.code ? { code: diagnostic.code } : {})
});

const geometryFinding = (finding: GeometryFinding): CheckFinding => ({
  source: "geometry",
  level: finding.level,
  message: finding.message,
  ...(finding.elementId ? { elementId: finding.elementId } : {}),
  ...(finding.hint ? { hint: finding.hint } : {}),
  ...(finding.estimated ? { estimated: true } : {}),
  code: finding.kind
});

const layoutOverflowFinding = (entry: {
  id: string;
  name: string;
  delta: number;
  height: number;
}): CheckFinding => ({
  source: "geometry",
  level: "warning",
  message: `Auto-layout "${entry.name || entry.id}" content is ${entry.delta}px taller than its ${entry.height}px box`,
  elementId: entry.id,
  code: "layout-overflow"
});

export function findingSignature(elementId: string | undefined, message: string): string {
  return `${elementId ?? ""}::${message}`;
}

export function measureGeometryChecks(document: DesignDocument): {
  geometry: GeometryFinding[];
  overflows: CheckFinding[];
} {
  const estimated = textMeasurementMode() === "estimate";
  return {
    geometry: geometryReport(document),
    overflows: layoutDefects(document, { pageId: getActivePage(document).id }).map((entry) => ({
      ...layoutOverflowFinding(entry),
      ...(estimated ? { estimated: true } : {})
    }))
  };
}

export function buildCheckReport(
  findings: CheckFinding[],
  repairs: NormalizationRepair[],
  strict: boolean,
  extra: { geometry?: GeometryFinding[]; ink?: CheckInkReport } = {}
): CheckReport {
  const seen = new Set<string>();
  const unique = findings.filter((finding) => {
    const sig = findingSignature(finding.elementId, finding.message);
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
  const counts: Record<CheckLevel, number> = { error: 0, warning: 0, info: 0 };
  for (const finding of unique) counts[finding.level]++;

  const { ok, lossy, failReason } = checkVerdict(repairs, counts.error, counts.warning, strict);

  return {
    ok,
    counts,
    repairs,
    lossyRepairs: lossy,
    findings: unique,
    failReason,
    ...(extra.geometry ? { geometry: extra.geometry } : {}),
    ...(extra.ink ? { ink: extra.ink } : {})
  };
}

export function withFindings(
  report: CheckReport,
  extra: CheckFinding[],
  strict: boolean,
  extraFields: { ink?: CheckInkReport } = {}
): CheckReport {
  const ink = extraFields.ink ?? report.ink;
  return buildCheckReport([...report.findings, ...extra], report.repairs, strict, {
    ...(report.geometry ? { geometry: report.geometry } : {}),
    ...(ink ? { ink } : {})
  });
}

export function filterFindingsAgainstBaseline(
  baselineReport: CheckReport,
  currentReport: CheckReport,
  opts: {
    touchedIds?: ReadonlySet<string>;
    levels?: ReadonlySet<CheckLevel>;
    strict?: boolean;
  } = {}
): CheckReport {
  const filterLevels = opts.levels ?? new Set<CheckLevel>(["error"]);
  const baselineSigs = new Set(
    baselineReport.findings
      .filter((f) => filterLevels.has(f.level))
      .map((f) => findingSignature(f.elementId, f.message))
  );
  const filtered = currentReport.findings.filter((f) => {
    if (!filterLevels.has(f.level)) return true;
    if (opts.touchedIds && f.elementId && opts.touchedIds.has(f.elementId)) return true;
    return !baselineSigs.has(findingSignature(f.elementId, f.message));
  });
  return buildCheckReport(filtered, currentReport.repairs, opts.strict ?? false, {
    ...(currentReport.geometry ? { geometry: currentReport.geometry } : {}),
    ...(currentReport.ink ? { ink: currentReport.ink } : {})
  });
}

export function runCheckWith(
  input: unknown,
  options: RunCheckOptions = {},
  normalizer?: DocumentNormalizer
): RunCheckResult {
  const { document, repairs } =
    options.candidate && normalizer
      ? normalizer(input)
      : { document: input as DesignDocument, repairs: [] as NormalizationRepair[] };

  const diagnostics = validateDocument(
    document,
    options.skipVisualPages && options.skipVisualPages.size > 0
      ? { skipVisualPages: options.skipVisualPages }
      : undefined
  );
  const geom = options.geometry === false ? { geometry: [], overflows: [] } : measureGeometryChecks(document);
  const measured: GeometryFinding[] = geom.geometry;
  const overflows: CheckFinding[] = geom.overflows;
  const assetFindings: CompileDiagnostic[] =
    options.assets === false ? [] : assetDiagnostics(document, Boolean(options.strictAssets));
  const fontFindings: CompileDiagnostic[] =
    options.fonts === false ? [] : fontDiagnostics(document, Boolean(options.strictAssets), options.resolveLocalFont);
  const adjustFindings: CompileDiagnostic[] = options.adjust === false ? [] : adjustDiagnostics(document);
  const layoutFindings: CheckFinding[] = (options.layoutFindings ?? []).map(diagnosticFinding("layout"));
  const structureFindings: CheckFinding[] = reuseSuggestions(document).map((suggestion) => ({
    source: "structure",
    level: "info",
    elementId: suggestion.elementId,
    message: suggestion.message,
    code: suggestion.code
  }));

  const findings: CheckFinding[] = [
    ...repairs.map(repairFinding),
    ...diagnostics.map(diagnosticFinding("validate")),
    ...layoutFindings,
    ...measured.map(geometryFinding),
    ...overflows,
    ...assetFindings.map(diagnosticFinding("assets")),
    ...fontFindings.map(diagnosticFinding("fonts")),
    ...adjustFindings.map(diagnosticFinding("adjust")),
    ...structureFindings
  ];

  return {
    document,
    repairs,
    diagnostics,
    geometry: measured,
    layoutDefects: overflows,
    assetFindings,
    fontFindings,
    adjustFindings,
    report: buildCheckReport(findings, repairs, options.strict ?? false, {
      ...(options.geometry === false ? {} : { geometry: measured })
    })
  };
}
