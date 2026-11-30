
function perfActive(): boolean {
  return typeof window !== "undefined" && Boolean((window as any).__FISH_PERF__);
}

export function measureSpan<T>(name: string, body: () => T): T {
  if (!perfActive()) return body();
  const start = performance.now();
  try {
    return body();
  } finally {
    performance.measure(name, { start, end: performance.now() });
  }
}

export function perfTotals(): Record<string, { count: number; totalMs: number; maxMs: number }> {
  const out: Record<string, { count: number; totalMs: number; maxMs: number }> = {};
  for (const entry of performance.getEntriesByType("measure")) {
    const row = (out[entry.name] ??= { count: 0, totalMs: 0, maxMs: 0 });
    row.count += 1;
    row.totalMs += entry.duration;
    if (entry.duration > row.maxMs) row.maxMs = entry.duration;
  }
  return out;
}

export function perfClear(): void {
  performance.clearMeasures();
}
