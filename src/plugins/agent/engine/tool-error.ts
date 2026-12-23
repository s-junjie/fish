export function toolError(error: string, hint: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ ok: false, error, hint, ...extra });
}
