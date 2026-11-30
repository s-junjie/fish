import type { CompileDiagnostic } from "./compile";
import type { DesignDocument } from "./dsl/types";
import type { NormalizationRepair, NormalizeResult } from "./dsl/normalize/shared";
import { validateDocument } from "./validate";
import { geometryReport, type GeometryFinding } from "./geometry-report";
import { layoutDefects } from "./layout-debug";
import { checkVerdict } from "./check-verdict";
import type { InkFinding } from "./audit/text-ink";

export type CheckLevel = "error" | "warning" | "info";
export type CheckSource = "normalize" | "validate" | "geometry" | "ink";

export interface CheckFinding {
  source: CheckSource;
  level: CheckLevel;
  message: string;
  elementId?: string;
  code?: string;
  path?: string;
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
}

export interface RunCheckResult {
  document: DesignDocument;
  repairs: NormalizationRepair[];
  diagnostics: CompileDiagnostic[];
  geometry: GeometryFinding[];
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

const diagnosticFinding = (diagnostic: CompileDiagnostic): CheckFinding => ({
  source: "validate",
  level: diagnostic.level,
  message: diagnostic.message,
  ...(diagnostic.elementId ? { elementId: diagnostic.elementId } : {})
});

const geometryFinding = (finding: GeometryFinding): CheckFinding => ({
  source: "geometry",
  level: finding.level,
  message: finding.message,
  ...(finding.elementId ? { elementId: finding.elementId } : {}),
  code: finding.kind
});

const layoutFinding = (entry: {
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

export function buildCheckReport(
  findings: CheckFinding[],
  repairs: NormalizationRepair[],
  strict: boolean,
  extra: { geometry?: GeometryFinding[]; ink?: CheckInkReport } = {}
): CheckReport {
  const counts: Record<CheckLevel, number> = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.level]++;

  const { ok, lossy, failReason } = checkVerdict(repairs, counts.error, counts.warning, strict);

  return {
    ok,
    counts,
    repairs,
    lossyRepairs: lossy,
    findings,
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

export function runCheckWith(
  input: unknown,
  options: RunCheckOptions = {},
  normalizer?: DocumentNormalizer
): RunCheckResult {
  const { document, repairs } =
    options.candidate && normalizer
      ? normalizer(input)
      : { document: input as DesignDocument, repairs: [] as NormalizationRepair[] };

  const diagnostics = validateDocument(document);
  const measured: GeometryFinding[] =
    options.geometry === false
      ? []
      : geometryReport(document);

  const findings: CheckFinding[] = [
    ...repairs.map(repairFinding),
    ...diagnostics.map(diagnosticFinding),
    ...measured.map(geometryFinding),
    ...(options.geometry === false ? [] : layoutDefects(document).map(layoutFinding))
  ];

  return {
    document,
    repairs,
    diagnostics,
    geometry: measured,
    report: buildCheckReport(findings, repairs, options.strict ?? false, {
      ...(options.geometry === false ? {} : { geometry: measured })
    })
  };
}
