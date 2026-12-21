
export interface ReportRequest {
  page?: string;
  auditPages?: string[];
  elementId?: string;
  scale: number;
  origin?: { x: number; y: number };
  audit?: boolean;
  auditTolerance?: number;
}

const ORIGIN_RE = /^\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*$/;

export const AUDIT_TOLERANCE_BOUNDS = { min: 0.25, max: 16 } as const;

export function auditToleranceOf(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined || raw.trim() === "") return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(AUDIT_TOLERANCE_BOUNDS.max, Math.max(AUDIT_TOLERANCE_BOUNDS.min, n));
}

export function parseReportRequest(search: string): ReportRequest | null {
  const params = new URLSearchParams(search);
  if (params.get("report") !== "1" && !params.get("origin")) return null;
  const scale = Number(params.get("scale"));
  const request: ReportRequest = {
    scale: Number.isFinite(scale) && scale > 0 ? Math.min(scale, 8) : 1
  };
  const elementId = params.get("element");
  if (elementId) request.elementId = elementId;
  const page = params.get("page");
  if (page) request.page = page;
  const pages = params.get("pages");
  if (pages) {
    const list = pages.split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length > 0) request.auditPages = list;
  }
  if (params.get("audit") === "1") request.audit = true;
  const tolerance = auditToleranceOf(params.get("auditTolerance"));
  if (tolerance !== undefined) request.auditTolerance = tolerance;
  const origin = ORIGIN_RE.exec(params.get("origin") ?? "");
  if (origin) request.origin = { x: +origin[1], y: +origin[2] };
  return request;
}

export function screenshotPlan(
  width: number,
  height: number,
  scale: number
): { window: string; expected: string } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const s = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 8) : 1;
  return { window: `${w}x${h}`, expected: `${Math.round(w * s)}x${Math.round(h * s)}` };
}
