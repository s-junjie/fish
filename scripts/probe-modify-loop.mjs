
import * as esbuild from "esbuild";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { toCssStore, toDslStore } from "./lib/modify-loop-shim.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const corpusPath = path.join(root, "scripts/fixtures/modify-loop-corpus.json");


async function loadNormalizer() {
  const bundle = await esbuild.build({
    stdin: {
      contents: `export { normalizeDesignDocument } from "./src/core/dsl/normalize";`,
      resolveDir: root,
      sourcefile: "modify-loop-entry.ts",
      loader: "ts"
    },
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    write: false,
    logLevel: "warning"
  });
  const tmp = path.join(os.tmpdir(), `fish-modify-loop-${process.pid}.mjs`);
  fs.writeFileSync(tmp, bundle.outputFiles[0].text);
  try {
    const mod = await import(pathToFileURL(tmp).href);
    return mod.normalizeDesignDocument;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}


const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function replaceInChildren(node, id, replacement) {
  if (!Array.isArray(node.children)) return node;
  return {
    ...node,
    children: node.children.map((child) => (child.id === id ? replacement : replaceInChildren(child, id, replacement)))
  };
}

function replaceById(doc, id, replacement) {
  return { ...doc, pages: (doc.pages || []).map((page) => replaceInChildren({ ...page }, id, replacement)) };
}

function findById(doc, id) {
  const walk = (node) => {
    if (!node) return undefined;
    if (node.id === id) return node;
    for (const child of node.children || []) {
      const hit = walk(child);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const page of doc.pages || []) {
    const hit = walk(page);
    if (hit) return hit;
  }
  return undefined;
}

const readPath = (obj, dotted) =>
  dotted.split(".").reduce((acc, key) => (acc === undefined || acc === null ? undefined : acc[key]), obj);

const repairKey = (r) => `${r.kind}|${r.path}|${r.message}`;

function clearPatchHomes(el, homes) {
  for (const [key, value] of Object.entries(homes)) {
    if (key === "id" || key === "type" || key === "children") continue;
    if (isObject(value)) {
      if (isObject(el[key])) for (const inner of Object.keys(value)) delete el[key][inner];
    } else {
      delete el[key];
    }
  }
}


function claimRepairs(normalizer, doc, element, id, baseRepairs) {
  const { document, repairs } = normalizer(replaceById(doc, id, element));
  const baseSet = new Set(baseRepairs.map(repairKey));
  return {
    claims: repairs.filter((r) => r.severity !== "info" && !baseSet.has(repairKey(r))),
    element: findById(document, id)
  };
}


const STORES = {
  dsl: { label: "DSL", toStore: (el) => el, fromStore: (el) => el },
  css: { label: "CSS", toStore: (el) => toCssStore(el), fromStore: (el) => toDslStore(el) }
};

function runStore(normalizer, corpus, store) {
  const totals = { honoured: 0, wrongLevel: 0, unrecognized: 0, silent: 0, divergence: 0, rework: 0 };

  for (const round of corpus.rounds) {
    const base = structuredClone(corpus.base);
    const baseEl = findById(base, round.target);
    if (!baseEl) throw new Error(`corpus target "${round.target}" not in base`);

    const storeEl = store.toStore(baseEl);
    const dslBaseEl = store.fromStore(storeEl);
    const baseRepairs = normalizer(replaceById(base, round.target, dslBaseEl)).repairs;

    if (round.divergence) {
      totals.divergence += 1;
      continue;
    }

    clearPatchHomes(storeEl, toDslStore({ ...round.patch, type: storeEl.type }));
    const patched = { ...storeEl, ...round.patch };
    const dslPatched = store.fromStore(patched);
    const { claims, element: normalizedEl } = claimRepairs(normalizer, base, dslPatched, round.target, baseRepairs);

    for (const { path: dotted, equals } of round.intent || []) {
      if (readPath(normalizedEl, dotted) === equals) {
        totals.honoured += 1;
        continue;
      }
      totals.rework += 1;
      if (claims.length === 0) totals.silent += 1;
      else if (claims.some((r) => r.message.includes("did you mean"))) totals.wrongLevel += 1;
      else totals.unrecognized += 1;
    }
  }
  return totals;
}


async function main() {
  const raw = fs.readFileSync(corpusPath);
  const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 12);
  const corpus = JSON.parse(raw.toString("utf-8"));
  const normalizeDesignDocument = await loadNormalizer();

  const results = { dsl: runStore(normalizeDesignDocument, corpus, STORES.dsl), css: runStore(normalizeDesignDocument, corpus, STORES.css) };

  const rows = [
    ["store", "honoured", "wrongLevel", "unrecognized", "silent", "divergence", "rework"],
    ...["dsl", "css"].map((k) => [
      STORES[k].label,
      results[k].honoured,
      results[k].wrongLevel,
      results[k].unrecognized,
      results[k].silent,
      results[k].divergence,
      results[k].rework
    ])
  ];
  const width = rows[0].map((_, col) => Math.max(...rows.map((row) => String(row[col]).length)));
  const render = (row) => row.map((cell, col) => String(cell).padEnd(width[col])).join("  ");

  console.log(`\nmodify-loop corpus: ${corpus.rounds.length} rounds  (sha256:${hash})`);
  const sentences = String(corpus.note).split(". ").map((s) => s.trim()).filter(Boolean);
  console.log(`  ${sentences[0].replace(/\.$/, "")}.\n`);
  const synthetic = sentences.find((s) => /synthetic placeholder/i.test(s));
  if (synthetic) console.log(`  WARNING: ${synthetic.replace(/\.$/, "")}.\n`);
  for (const row of rows) console.log("  " + render(row));

  const delta = results.dsl.rework - results.css.rework;
  console.log(`\n  delta (DSL rework − CSS rework): ${delta}`);
  console.log(
    delta > 0
      ? `  verdict: a CSS-named store removes ${delta} rework(s) over absorbed input alone — the rename earns its keep on this corpus.`
      : `  verdict: a CSS-named store removes nothing absorbed input does not — the rename does not earn its keep on this corpus.`
  );
  console.log(`\n  Remember: the corpus is a fixed hash (sha256:${hash}); re-record it, do not edit it to move the number.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
