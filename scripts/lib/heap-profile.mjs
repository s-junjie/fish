const MAX_PATH = 7;

function frameLabel(frame) {
  const fn = frame.functionName || "(anonymous)";
  const url = frame.url || "";
  const file = url ? url.replace(/^.*\//, "") : "native";
  const line = frame.lineNumber >= 0 ? `:${frame.lineNumber + 1}` : "";
  return `${fn} ${file}${line}`;
}

function walk(node, path, out) {
  const next = [...path, frameLabel(node.callFrame)];
  if (node.selfSize > 0) {
    out.push({ bytes: node.selfSize, path: next.slice(-MAX_PATH) });
  }
  for (const child of node.children || []) walk(child, next, out);
  return out;
}

export function topAllocations(profile, limit = 40) {
  const samples = walk(profile.head, [], []);
  const merged = new Map();
  for (const sample of samples) {
    const key = sample.path.join(" <- ");
    const prev = merged.get(key);
    if (prev) prev.bytes += sample.bytes;
    else merged.set(key, { bytes: sample.bytes, path: sample.path });
  }
  return [...merged.values()].sort((a, b) => b.bytes - a.bytes).slice(0, limit);
}

export function formatAllocations(rows, totalBytes) {
  const lines = [];
  for (const row of rows) {
    const mb = (row.bytes / 1048576).toFixed(2);
    const share = totalBytes > 0 ? ((row.bytes / totalBytes) * 100).toFixed(1) : "0.0";
    lines.push(`  ${mb.padStart(7)} MB ${share.padStart(5)}%  ${row.path[row.path.length - 1]}`);
    for (let i = row.path.length - 2; i >= 0; i -= 1) {
      lines.push(`                        ${"  ".repeat(row.path.length - 2 - i)}↳ ${row.path[i]}`);
    }
  }
  return lines.join("\n");
}
