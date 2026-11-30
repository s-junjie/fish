#!/usr/bin/env node
import fs from "node:fs";

const [before, after, limitArg] = process.argv.slice(2);
if (!before || !after) {
  console.error("usage: node scripts/heap-diff.mjs <a.heapsnapshot> <b.heapsnapshot> [limit]");
  process.exit(2);
}
const limit = Number(limitArg ?? 30);

const STRING_TYPES = new Set([
  "string",
  "concatenated string",
  "sliced string",
  "cons string"
]);

function bucket(bytes) {
  const mb = bytes / 1048576;
  if (mb >= 8) return ">=8MB";
  if (mb >= 1) return "1-8MB";
  if (mb >= 0.1) return "100KB-1MB";
  if (mb >= 0.01) return "10-100KB";
  return "<10KB";
}

function aggregate(file) {
  const snap = JSON.parse(fs.readFileSync(file, "utf8"));
  const meta = snap.snapshot.meta;
  const NF = meta.node_fields.length;
  const typeAt = meta.node_fields.indexOf("type");
  const nameAt = meta.node_fields.indexOf("name");
  const sizeAt = meta.node_fields.indexOf("self_size");
  const detAt = meta.node_fields.indexOf("detachedness");
  const typeNames = meta.node_types[typeAt];
  const strings = snap.strings;
  const nodes = snap.nodes;
  const out = new Map();
  for (let i = 0; i < nodes.length; i += NF) {
    const type = typeNames[nodes[i + typeAt]];
    const bytes = nodes[i + sizeAt];
    let name;
    if (STRING_TYPES.has(type)) {
      name = `len ${bucket(bytes)}`;
    } else {
      name = strings[nodes[i + nameAt]] ?? "";
      if (name.length > 72) name = `${name.slice(0, 72)}…`;
      if (detAt >= 0 && nodes[i + detAt] > 0) name += " [detached]";
    }
    const key = `${type}|${name}`;
    const prev = out.get(key);
    if (prev) {
      prev.count += 1;
      prev.bytes += bytes;
    } else {
      out.set(key, { count: 1, bytes });
    }
  }
  return out;
}

const a = aggregate(before);
const b = aggregate(after);
const rows = [];
for (const [key, next] of b) {
  const prev = a.get(key) ?? { count: 0, bytes: 0 };
  const delta = next.bytes - prev.bytes;
  if (delta === 0 && next.count === prev.count) continue;
  rows.push({ key, delta, from: prev, to: next });
}
rows.sort((x, y) => y.delta - x.delta);

const totalA = [...a.values()].reduce((s, r) => s + r.bytes, 0);
const totalB = [...b.values()].reduce((s, r) => s + r.bytes, 0);
console.log(`self size ${(totalA / 1048576).toFixed(1)} → ${(totalB / 1048576).toFixed(1)} MB`);
console.log(`delta ${((totalB - totalA) / 1048576).toFixed(1)} MB\n`);
console.log("growth MB   count          type | name");
for (const row of rows.slice(0, limit)) {
  const mb = (row.delta / 1048576).toFixed(2).padStart(9);
  const counts = `${row.from.count}→${row.to.count}`.padStart(14);
  console.log(`${mb}  ${counts}  ${row.key}`);
}
const shrink = rows.filter((r) => r.delta < 0).slice(-6).reverse();
if (shrink.length) {
  console.log("\nlargest drops:");
  for (const row of shrink) {
    console.log(`${(row.delta / 1048576).toFixed(2).padStart(9)}  ${`${row.from.count}→${row.to.count}`.padStart(14)}  ${row.key}`);
  }
}
