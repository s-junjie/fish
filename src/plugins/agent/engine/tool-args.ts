import { toolError } from "./tool-error";

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function closestOption(input: string, options: readonly string[]): string | undefined {
  const needle = input.toLowerCase();
  let best: { option: string; score: number } | undefined;
  for (const option of options) {
    const o = option.toLowerCase();
    let score = editDistance(needle, o);
    if (needle.includes(o) || o.includes(needle)) score = Math.min(score, 2);
    if (!best || score < best.score) best = { option, score };
  }
  if (!best) return undefined;
  return best.score <= Math.max(2, Math.floor(needle.length / 3)) ? best.option : undefined;
}

export function guardKnownArgs(
  tool: string,
  args: Record<string, unknown>,
  allowed: readonly string[]
): { ok: true } | { ok: false; output: string } {
  const known = new Set(allowed);
  const unknown = Object.keys(args).filter((key) => !key.startsWith("_") && !known.has(key));
  if (unknown.length === 0) return { ok: true };
  const first = unknown[0];
  const suggestion = closestOption(first, allowed);
  const hint = suggestion
    ? `Unknown ${tool} option "${first}"${suggestion === "name" && /name/i.test(first) ? ` (substring; add nameExact: true for an exact layer name)` : ""} — did you mean "${suggestion}"? Valid options: ${allowed.join(", ")}`
    : `Unknown ${tool} option "${first}". Valid options: ${allowed.join(", ")}`;
  return { ok: false, output: toolError(`Unknown ${tool} option "${first}"`, hint) };
}
