#!/usr/bin/env node

import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { decode as decodeB86 } from "./lib/b86.mjs";
import { decode as decodeB122 } from "./lib/b122.mjs";
import { inflateRaw } from "./lib/inflate-raw.js";
import { zstdDecompress } from "./lib/zstd-decompress.js";
import { scanElements, blockById } from "./lib/html-blocks.mjs";

const PAYLOAD_TYPES = new Set(["fish/zstd-b122", "fish/deflate-b86"]);
const LOADER_MARK = "__fishBooted";
const PKG_VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf-8")).version;

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
let shellPath = "dist/index.html";
let targetVersion = process.env.FISH_APP_VERSION || PKG_VERSION;
const targets = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--shell") {
    shellPath = args[++i];
  } else if (args[i] === "--version") {
    targetVersion = args[++i];
  } else if (args[i] !== "--dry-run") {
    targets.push(args[i]);
  }
}

if (targets.length === 0) {
  console.error("usage: node scripts/reshell.mjs <file.fish.html…> [--shell dist/index.html] [--dry-run]");
  process.exit(2);
}

function isLoader(el) {
  return (
    el.tag === "script" &&
    !el.attr("type") &&
    !el.id &&
    (el.text.includes(LOADER_MARK) ||
      [...PAYLOAD_TYPES].some((type) => el.text.includes(`script[type="${type}"]`)))
  );
}

function runtimeOf(html, source) {
  const elements = [...scanElements(html)];
  const payloads = elements
    .filter((el) => el.tag === "script" && PAYLOAD_TYPES.has(el.attr("type")))
    .map((el) => source.slice(el.start, el.end));
  const loader = elements.find(isLoader);
  if (payloads.length === 0 || !loader) return null;
  return { payloads, loader: source.slice(loader.start, loader.end), elements };
}

function verifyPayloads(payloads) {
  for (const tag of payloads) {
    const type = /\btype="([^"]+)"/.exec(tag)?.[1];
    const body = /^<script[^>]*>([\s\S]*?)<\/script>$/.exec(tag)?.[1] ?? "";
    const want = Number(/\bdata-chars="(\d+)"/.exec(tag)?.[1]);
    const raw = type === "fish/zstd-b122" ? zstdDecompress(decodeB122(body)) : inflateRaw(decodeB86(body));
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    if (text.length !== want) throw new Error(`payload does not decode to ${want} chars (got ${text.length})`);
  }
}

function reshell(file) {
  let original = readFileSync(file, "utf-8");
  const endTag = "</html>";
  const endIdx = original.indexOf(endTag);
  if (endIdx > 0 && endIdx + endTag.length < original.length) {
    original = original.slice(0, endIdx + endTag.length);
  }

  const doc = blockById(original, "design-doc");
  const assets = blockById(original, "fish-assets");
  if (!doc) return { file, ok: false, reason: "no #design-doc block — not a saved FISH file" };

  const shellSource = readFileSync(shellPath, "utf-8");
  const shell = runtimeOf(shellSource, shellSource);
  if (!shell) return { file, ok: false, reason: `${shellPath} carries no runtime payload` };

  const current = runtimeOf(original, original);
  if (!current) return { file, ok: false, reason: "the file carries no runtime payload to replace" };

  const stale = current.elements
    .filter((el) => (el.tag === "script" && PAYLOAD_TYPES.has(el.attr("type"))) || isLoader(el))
    .sort((a, b) => b.start - a.start);

  let next = original;
  for (const el of stale) next = next.slice(0, el.start) + next.slice(el.end);
  const bodyClose = next.indexOf("</body>");
  if (bodyClose < 0) return { file, ok: false, reason: "no </body>" };
  const injected = [...shell.payloads, shell.loader].join("\n  ");
  next = next.slice(0, bodyClose) + injected + "\n  " + next.slice(bodyClose);
  next = next.replace(
    /(<meta\s+name=["']fish:version["']\s+content=["'])[^"']*(['"][^>]*>)/i,
    `$1${targetVersion}$2`
  );

  for (const [id, before] of [["design-doc", doc], ["fish-assets", assets]]) {
    if (!before) continue;
    const after = blockById(next, id);
    if (!after || after.text !== before.text) {
      return { file, ok: false, reason: `the #${id} block changed` };
    }
  }
  for (const tag of ["script", "style"]) {
    const elements = [...scanElements(next)].filter((el) => el.tag === tag).length;
    const closes = (next.match(new RegExp(`</${tag}`, "gi")) ?? []).length;
    if (elements !== closes) return { file, ok: false, reason: `${elements} <${tag}> vs ${closes} closers` };
  }
  try {
    verifyPayloads([...shell.payloads]);
  } catch (e) {
    return { file, ok: false, reason: e instanceof Error ? e.message : String(e) };
  }

  const before = Buffer.byteLength(original);
  const after = Buffer.byteLength(next);
  if (!dryRun) {
    copyFileSync(file, `${file}.bak`);
    writeFileSync(file, next);
  }
  return { file, ok: true, replaced: stale.length, before, after };
}

let failed = 0;
for (const target of targets) {
  const report = reshell(resolve(target));
  if (!report.ok) {
    failed++;
    console.error(`${report.file}: ${report.reason}`);
    continue;
  }
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.log(
    `${report.file}\n  runtime blocks replaced ${report.replaced}\n  size ${kb(report.before)} → ${kb(report.after)}` +
      (dryRun ? "\n  (dry run — nothing written)" : `\n  original kept at ${report.file}.bak`)
  );
}
if (failed > 0) process.exit(1);
