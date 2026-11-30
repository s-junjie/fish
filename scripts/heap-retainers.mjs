#!/usr/bin/env node
import fs from "node:fs";

const [file, target, hopsArg] = process.argv.slice(2);
if (!file || !target) {
  console.error("usage: node scripts/heap-retainers.mjs <snap.heapsnapshot> <type|name> [hops]");
  process.exit(2);
}
const hops = Number(hopsArg ?? 4);

const snap = JSON.parse(fs.readFileSync(file, "utf8"));
const meta = snap.snapshot.meta;
const NF = meta.node_fields.length;
const EF = meta.edge_fields.length;
const indexOf = (arr, name) => arr.indexOf(name);
const typeAt = indexOf(meta.node_fields, "type");
const nameAt = indexOf(meta.node_fields, "name");
const sizeAt = indexOf(meta.node_fields, "self_size");
const edgeCountAt = indexOf(meta.node_fields, "edge_count");
const detAt = indexOf(meta.node_fields, "detachedness");
const typeNames = meta.node_types[typeAt];
const edgeTypeAt = indexOf(meta.edge_fields, "type");
const edgeNameAt = indexOf(meta.edge_fields, "name_or_index");
const edgeToAt = indexOf(meta.edge_fields, "to_node");
const edgeTypeNames = meta.edge_types[edgeTypeAt];
const strings = snap.strings;
const nodes = snap.nodes;
const edges = snap.edges;
const nodeCount = nodes.length / NF;
const edgeCount = edges.length / EF;

const outStart = new Uint32Array(nodeCount + 1);
for (let i = 0; i < nodeCount; i += 1) {
  outStart[i + 1] = outStart[i] + nodes[i * NF + edgeCountAt];
}
const inCount = new Uint32Array(nodeCount + 1);
const targetOfEdge = new Uint32Array(edgeCount);
let strongEdges = 0;
for (let i = 0; i < nodeCount; i += 1) {
  for (let e = outStart[i]; e < outStart[i + 1]; e += 1) {
    const to = edges[e * EF + edgeToAt] / NF;
    targetOfEdge[e] = to;
    if (edgeTypeNames[edges[e * EF + edgeTypeAt]] === "weak") continue;
    inCount[to + 1] += 1;
    strongEdges += 1;
  }
}
for (let i = 0; i < nodeCount; i += 1) inCount[i + 1] += inCount[i];
const inStart = Uint32Array.from(inCount);
const inFrom = new Uint32Array(strongEdges);
const inEdge = new Uint32Array(strongEdges);
const cursor = Uint32Array.from(inStart);
for (let i = 0; i < nodeCount; i += 1) {
  for (let e = outStart[i]; e < outStart[i + 1]; e += 1) {
    if (edgeTypeNames[edges[e * EF + edgeTypeAt]] === "weak") continue;
    const to = targetOfEdge[e];
    const slot = cursor[to];
    inFrom[slot] = i;
    inEdge[slot] = e;
    cursor[to] = slot + 1;
  }
}

const NOISE = (index) => {
  const base = index * NF;
  const type = typeNames[nodes[base + typeAt]];
  if (type === "string") return true;
  if (type === "code") return true;
  const name = strings[nodes[base + nameAt]] ?? "";
  return type === "native" && name.startsWith("system /");
};

function label(index) {
  const base = index * NF;
  const type = typeNames[nodes[base + typeAt]];
  let name = strings[nodes[base + nameAt]] ?? "";
  if (name.length > 56) name = `${name.slice(0, 56)}…`;
  const det = detAt >= 0 && nodes[base + detAt] > 0 ? " [detached]" : "";
  const size = nodes[base + sizeAt];
  return `${type}|${name}${det} ${(size / 1024).toFixed(1)}KB`;
}

function edgeLabel(e) {
  const type = edgeTypeNames[edges[e * EF + edgeTypeAt]];
  const raw = edges[e * EF + edgeNameAt];
  const name = type === "element" || type === "hidden" ? `[${raw}]` : strings[raw] ?? String(raw);
  return `${type}:${name}`;
}

const wanted = target.toLowerCase();
const props = (process.env.MATCH_PROPS ?? "").split(",").filter(Boolean);
const hits = [];
for (let i = 0; i < nodeCount; i += 1) {
  if (props.length > 0) {
    let found = 0;
    for (let e = outStart[i]; e < outStart[i + 1]; e += 1) {
      const type = edgeTypeNames[edges[e * EF + edgeTypeAt]];
      if (type !== "property") continue;
      if (props.includes(strings[edges[e * EF + edgeNameAt]])) found += 1;
    }
    if (found === props.length) hits.push(i);
    continue;
  }
  if (label(i).toLowerCase().includes(wanted)) hits.push(i);
}
if (hits.length === 0) {
  console.error(`no node matches "${target}"`);
  process.exit(1);
}

const chainArg = process.env.CHAIN_EDGE;
if (chainArg === "@root") {
  const start = hits[0];
  const downstream = new Map();
  const queue = [start];
  const seen = new Set([start]);
  let head = 0;
  let hitRoot = false;
  while (head < queue.length && !hitRoot) {
    const node = queue[head++];
    for (let slot = inStart[node]; slot < inStart[node + 1]; slot += 1) {
      const from = inFrom[slot];
      if (seen.has(from)) continue;
      const tag = label(from);
      if (tag.includes("(Weak roots)") || tag.includes("C++ Persistent roots")) continue;
      if (process.env.SKIP && tag.includes(process.env.SKIP)) continue;
      if (process.env.SKIP_EDGE && edgeLabel(inEdge[slot]).includes(process.env.SKIP_EDGE)) continue;
      seen.add(from);
      downstream.set(from, { node, edge: inEdge[slot] });
      if (from === 0) {
        hitRoot = true;
        break;
      }
      queue.push(from);
    }
    if (seen.size > 900000) break;
  }
  if (!hitRoot) {
    console.log(`no root within budget (${seen.size} nodes visited)`);
    process.exit(0);
  }
  const path = [];
  let cursor = 0;
  while (cursor !== start) {
    const step = downstream.get(cursor);
    if (!step) break;
    path.push(`   → ${edgeLabel(step.edge)}  ${label(step.node)}`);
    cursor = step.node;
  }
  console.log(`path to root (${path.length} hops):`);
  console.log(label(start));
  console.log(path.join("\n"));
  process.exit(0);
}
if (chainArg) {
  const allow = new Set(chainArg.split(","));
  let node = hits[0];
  console.log(`chain from ${label(node)}:`);
  for (let step = 0; step < 200; step += 1) {
    let next = -1;
    let via = "";
    for (let slot = inStart[node]; slot < inStart[node + 1]; slot += 1) {
      const name = edgeLabel(inEdge[slot]).split(":")[1];
      if (!allow.has(name)) continue;
      next = inFrom[slot];
      via = name;
      break;
    }
    if (next < 0) break;
    console.log(`   ← ${via}  ${label(next)}`);
    node = next;
  }
  console.log(`\nstop at ${label(node)}; all retainers:`);
  for (let slot = inStart[node]; slot < inStart[node + 1]; slot += 1) {
    console.log(`   ← ${edgeLabel(inEdge[slot])}  ${label(inFrom[slot])}`);
  }
  process.exit(0);
}
if (process.env.DUMP_PROPS) {
  const count = Number(process.env.DUMP_PROPS);
  for (const start of hits.slice(0, count)) {
    console.log(`● ${label(start)}`);
    const names = [];
    for (let e = outStart[start]; e < outStart[start + 1]; e += 1) {
      const type = edgeTypeNames[edges[e * EF + edgeTypeAt]];
      names.push(`${type}:${edgeLabel(e).split(":").slice(1).join(":")}`);
    }
    console.log(`   ${names.join(" ")}`);
  }
  process.exit(0);
}

if (process.env.FOLLOW) {
  const steps = process.env.FOLLOW.split(",");
  for (const start of hits.slice(0, Number(process.env.ALL_HITS ?? 1))) {
    let node = start;
    console.log(`● ${label(node)}`);
    for (const step of steps) {
      let next = -1;
      for (let e = outStart[node]; e < outStart[node + 1]; e += 1) {
        const type = edgeTypeNames[edges[e * EF + edgeTypeAt]];
        if (type !== "property") continue;
        if (strings[edges[e * EF + edgeNameAt]] !== step) continue;
        next = edges[e * EF + edgeToAt] / NF;
        break;
      }
      if (next < 0) {
        console.log(`   → ${step}: (absent)`);
        break;
      }
      node = next;
      const base = node * NF;
      console.log(
        `   → ${step}: ${label(node)} edges ${nodes[base + edgeCountAt]}`
      );
    }
  }
  process.exit(0);
}

const isArrayLike = (tag) => tag.startsWith("array|") || tag.startsWith("object|Array");

const allHits = Number(process.env.ALL_HITS ?? 2);
if (process.env.TOP_HOLDERS) {
  const tally = new Map();
  for (const start of hits) {
    for (let slot = inStart[start]; slot < inStart[start + 1]; slot += 1) {
      let from = inFrom[slot];
      let tag = label(from);
      for (let hop = 0; hop < 4 && isArrayLike(tag); hop += 1) {
        let next = -1;
        for (let s2 = inStart[from]; s2 < inStart[from + 1]; s2 += 1) {
          if (isArrayLike(label(inFrom[s2]))) continue;
          next = inFrom[s2];
          break;
        }
        if (next < 0) break;
        from = next;
        tag = label(from);
      }
      const row = tally.get(from);
      tally.set(from, { tag, count: (row?.count ?? 0) + 1 });
    }
  }
  const rows = [...tally].sort((a, b) => b[1].count - a[1].count).slice(0, Number(process.env.TOP_HOLDERS));
  console.log(`${hits.length} nodes matched; top holders:\n`);
  for (const [, row] of rows) console.log(`  ${String(row.count).padStart(6)}  ${row.tag}`);
  process.exit(0);
}
if (process.env.AGG) {
  const tally = new Map();
  for (const start of hits) {
    for (let slot = inStart[start]; slot < inStart[start + 1]; slot += 1) {
      let from = inFrom[slot];
      let via = edgeLabel(inEdge[slot]);
      let tag = label(from);
      for (let hop = 0; hop < 3 && tag.startsWith("array|"); hop += 1) {
        let next = -1;
        let name = "";
        for (let s2 = inStart[from]; s2 < inStart[from + 1]; s2 += 1) {
          if (label(inFrom[s2]).startsWith("array|")) continue;
          next = inFrom[s2];
          name = edgeLabel(inEdge[s2]);
          break;
        }
        if (next < 0) break;
        from = next;
        via = name;
        tag = label(from);
      }
      const key = process.env.AGG_EDGE ? `${via} → ${tag}` : tag;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
  }
  const rows = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log(`${hits.length} nodes matched; retainer tally:\n`);
  for (const [tag, count] of rows) console.log(`  ${String(count).padStart(6)}  ${tag}`);
  process.exit(0);
}

console.log(`${hits.length} nodes match; walking up to ${hops} hops from ${Math.min(hits.length, allHits)}\n`);

for (const start of hits.slice(0, allHits)) {
  console.log(`● ${label(start)}`);
  let frontier = [start];
  const seen = new Set(frontier);
  let shown = 0;
  for (let hop = 0; hop < hops && frontier.length; hop += 1) {
    const next = [];
    for (const node of frontier) {
      for (let slot = inStart[node]; slot < inStart[node + 1]; slot += 1) {
        const from = inFrom[slot];
        if (seen.has(from)) continue;
        seen.add(from);
        if (NOISE(from)) {
          next.push(from);
          continue;
        }
        next.push(from);
        if (shown < 40) {
          console.log(`   ${"  ".repeat(hop)}← ${edgeLabel(inEdge[slot])} ${label(from)}`);
          shown += 1;
        }
      }
    }
    frontier = next;
  }
  console.log("");
}
