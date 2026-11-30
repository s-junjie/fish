#!/usr/bin/env node
import fs from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/heap-reach.mjs <snap.heapsnapshot>");
  process.exit(2);
}

const snap = JSON.parse(fs.readFileSync(file, "utf8"));
const meta = snap.snapshot.meta;
const NF = meta.node_fields.length;
const EF = meta.edge_fields.length;
const at = (arr, name) => arr.indexOf(name);
const typeAt = at(meta.node_fields, "type");
const nameAt = at(meta.node_fields, "name");
const sizeAt = at(meta.node_fields, "self_size");
const edgeCountAt = at(meta.node_fields, "edge_count");
const nodeTypes = meta.node_types[typeAt];
const edgeTypeAt = at(meta.edge_fields, "type");
const edgeNameAt = at(meta.edge_fields, "name_or_index");
const edgeToAt = at(meta.edge_fields, "to_node");
const strings = snap.strings;
const nodes = snap.nodes;
const edges = snap.edges;
const nodeCount = nodes.length / NF;

const outStart = new Uint32Array(nodeCount + 1);
for (let i = 0; i < nodeCount; i += 1) {
  outStart[i + 1] = outStart[i] + nodes[i * NF + edgeCountAt];
}

function label(index) {
  const base = index * NF;
  const type = nodeTypes[nodes[base + typeAt]];
  let name = strings[nodes[base + nameAt]] ?? "";
  if (name.length > 48) name = `${name.slice(0, 48)}…`;
  return `${type}|${name}`;
}

function reachable(skipDevtools) {
  const seen = new Uint8Array(nodeCount);
  const parent = new Int32Array(nodeCount).fill(-1);
  const queue = new Uint32Array(nodeCount);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  seen[0] = 1;
  while (head < tail) {
    const node = queue[head++];
    const base = node * NF;
    if (skipDevtools && strings[nodes[base + nameAt]]?.includes("InjectedScript")) continue;
    for (let e = outStart[node]; e < outStart[node + 1]; e += 1) {
      if (meta.edge_types[edgeTypeAt][edges[e * EF + edgeTypeAt]] === "weak") continue;
      if (skipDevtools && strings[edges[e * EF + edgeNameAt]]?.includes("DevTools")) continue;
      const to = edges[e * EF + edgeToAt] / NF;
      if (seen[to]) continue;
      seen[to] = 1;
      parent[to] = node;
      queue[tail++] = to;
    }
  }
  return { seen, parent };
}

const props = ["props", "key", "ref"];
const hits = [];
for (let i = 0; i < nodeCount; i += 1) {
  let found = 0;
  for (let e = outStart[i]; e < outStart[i + 1]; e += 1) {
    if (meta.edge_types[edgeTypeAt][edges[e * EF + edgeTypeAt]] !== "property") continue;
    if (props.includes(strings[edges[e * EF + edgeNameAt]])) found += 1;
  }
  if (found === props.length) hits.push(i);
}

const withDevtools = reachable(false);
const withoutDevtools = reachable(true);

if (process.env.PATHS) {
  const wanted = Number(process.env.PATHS);
  const step = Math.max(1, Math.floor(hits.length / wanted));
  for (let pick = 0; pick < hits.length && pick / step < wanted; pick += step) {
    const chain = [];
    let node = hits[pick];
    let guard = 0;
    while (node > 0 && guard++ < 60) {
      chain.push(node);
      node = withoutDevtools.parent[node];
      if (node < 0) break;
    }
    chain.push(0);
    console.log(`\n● vnode ${hits[pick]} — ${chain.length} hops`);
    for (const index of chain.reverse()) console.log(`    ${label(index)}`);
  }
  process.exit(0);
}

let keptWith = 0;
let keptWithout = 0;
let bytesWith = 0;
let bytesWithout = 0;
for (const index of hits) {
  const size = nodes[index * NF + sizeAt];
  if (withDevtools.seen[index]) {
    keptWith += 1;
    bytesWith += size;
  }
  if (withoutDevtools.seen[index]) {
    keptWithout += 1;
    bytesWithout += size;
  }
}
const mb = (n) => (n / 1048576).toFixed(1);
console.log(`${hits.length} JSX elements in the snapshot`);
console.log(`  reachable with DevTools:    ${keptWith} (${mb(bytesWith)} MB)`);
console.log(`  reachable without DevTools: ${keptWithout} (${mb(bytesWithout)} MB)`);
