import type { NormalizationRepair } from "./dsl/normalize/shared";

export interface CheckVerdict {
  ok: boolean;
  lossy: number;
  failReason: string;
}

export function checkVerdict(
  repairs: NormalizationRepair[],
  errors: number,
  warnings: number,
  strict: boolean
): CheckVerdict {
  const lossy = repairs.filter((r) => r.severity !== "info").length;
  const ok = errors === 0 && lossy === 0 && !(strict && warnings > 0);
  const failReason =
    errors > 0 ? "" : lossy > 0 ? " (repairs)" : strict && warnings > 0 ? " (--strict)" : "";
  return { ok, lossy, failReason };
}
