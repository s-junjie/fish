#!/usr/bin/env node
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { formatAllocations, topAllocations } from "./lib/heap-profile.mjs";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const rounds = Number(opt("--rounds", 10));
const editsPerRound = Number(opt("--edits", 5));
const label = String(opt("--label", "run"));

if (!file || !fs.existsSync(file)) {
  console.error("usage: node scripts/stress-reload.mjs <file.fish.html> [--rounds 10] [--edits 5] [--label name]");
  process.exit(2);
}

const html = fs.readFileSync(file, "utf-8");
const open = /<script\s+id=["']design-doc["'][^>]*>/i.exec(html);
if (!open) {
  console.error(`${file} carries no #design-doc block`);
  process.exit(2);
}
const bodyStart = open.index + open[0].length;
const bodyEnd = html.indexOf("</script>", bodyStart);
const headPart = Buffer.from(html.slice(0, bodyStart), "utf-8");
const bodyText = html.slice(bodyStart, bodyEnd);
const tailPart = Buffer.from(html.slice(bodyEnd), "utf-8");
const fullPart = Buffer.concat([headPart, Buffer.from(bodyText, "utf-8"), tailPart]);

const revisions = new Map();
function docBodyFor(rev) {
  if (!revisions.has(rev)) {
    let n = 0;
    const named = bodyText.replace(/("name":\s*)"([^"]*)"/, (m, key, value) =>
      `${key}${JSON.stringify(`${value} ·AI${rev}`)}`
    );
    revisions.set(
      rev,
      named.replace(/"text":\s*"([^"\\]{0,60})"/g, (m, t) => {
        n += 1;
        return n <= 100 ? `"text":${JSON.stringify(`${t} ·AI${rev}`)}` : m;
      })
    );
  }
  return revisions.get(rev);
}

const server = http.createServer({ maxHeaderSize: 1024 * 1024 }, (req, res) => {
  const url = new URL(req.url, "http://placeholder");
  if (process.env.FISH_STRESS_HTTP) console.log("  http", url.pathname + url.search);
  if (url.pathname === "/") {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-embedder-policy": "require-corp"
    });
    res.end(fullPart);
  } else if (url.pathname === "/head") {
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(headPart);
  } else if (url.pathname === "/tail") {
    res.writeHead(200, { "content-type": "application/octet-stream" });
    res.end(tailPart);
  } else if (url.pathname === "/docbody") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end(docBodyFor(Number(url.searchParams.get("rev") ?? 0)));
  } else {
    res.writeHead(404);
    res.end();
  }
});
server.on("clientError", (err, socket) => {
  console.error("  clientError:", err.message);
  socket.destroy();
});

function treeRssMB(profileDir) {
  let ps = "";
  try {
    ps = execFileSync("ps", ["-axo", "pid,rss,command"], {
      encoding: "utf-8",
      maxBuffer: 64 * 1024 * 1024
    });
  } catch {
    return null;
  }
  let kb = 0;
  for (const line of ps.split("\n")) {
    if (!line.includes(profileDir)) continue;
    const rss = Number(line.trim().split(/\s+/)[1]);
    if (Number.isFinite(rss)) kb += rss;
  }
  return kb / 1024;
}

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-stress-"));
  const fileName = path.basename(file);

  const browser = await chromium.launchPersistentContext(profileDir, {
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: ["--enable-precise-memory-info", "--no-proxy-server"]
  });
  const page = browser.pages()[0] ?? (await browser.newPage());
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log("    pageerror:", e.message, "\n", (e.stack ?? "").split("\n").slice(0, 3).join("\n"));
  });
  if (process.env.FISH_HIST_LOG) {
    page.on("console", (msg) => {
      const text = msg.text();
      console.log(`    [page] ${text}`);
    });
  }

  await page.addInitScript((name) => {
    const live = new Map();
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (obj) => {
      const uri = create(obj);
      live.set(uri, obj && obj.size ? obj.size : 0);
      return uri;
    };
    URL.revokeObjectURL = (uri) => {
      live.delete(uri);
      return revoke(uri);
    };
    window.__blobStats = () => {
      let bytes = 0;
      for (const size of live.values()) bytes += size;
      return { count: live.size, bytes };
    };
    window.__writes = 0;
    window.__writesTotal = 0;
    window.__docRefs = [];
    window.__disk = { name, mtime: Date.now(), file: null };
    window.showOpenFilePicker = async () => {
      const disk = window.__disk;
      return [
        {
          name: disk.name,
          queryPermission: async () => "granted",
          requestPermission: async () => "granted",
          getFile: async () =>
            new File([disk.file], disk.name, { type: "text/html", lastModified: disk.mtime }),
          createWritable: async () => {
            let chunk = null;
            return {
              write: async (c) => {
                chunk = c;
              },
              truncate: async () => undefined,
              close: async () => {
                const blob = chunk instanceof Blob ? chunk : new Blob([String(chunk)]);
                window.__disk.file = blob;
                window.__disk.mtime = Math.max(Date.now(), window.__disk.mtime + 1);
                window.__writes += 1;
                window.__writesTotal += 1;
                window.__writtenBytes = blob.size;
                chunk = null;
              },
              abort: async () => undefined
            };
          }
        }
      ];
    };
  }, fileName);

  await page.goto(origin + "/", { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => Boolean(window.__FISH_BRIDGE__), null, { timeout: 120000 });

  await page.evaluate(async () => {
    const grab = async (url) => (await fetch(url)).blob();
    const [head, tail, body] = await Promise.all([
      grab("/head"),
      grab("/tail"),
      grab("/docbody?rev=0")
    ]);
    window.__parts = { head, tail, name: window.__disk.name };
    window.__disk.file = new File([head, body, tail], window.__disk.name, {
      type: "text/html",
      lastModified: window.__disk.mtime
    });
    window.__mutateDisk = async (rev) => {
      const next = await grab("/docbody?rev=" + rev);
      const parts = window.__parts;
      window.__disk.file = new File([parts.head, next, parts.tail], parts.name, {
        type: "text/html",
        lastModified: Math.max(Date.now(), window.__disk.mtime + 1000)
      });
      window.__disk.mtime = window.__disk.file.lastModified;
    };
    window.__docStats = () => {
      const doc = window.__FISH_BRIDGE__.getDoc();
      let assets = 0;
      for (const asset of doc.assets ?? []) assets += asset.uri ? asset.uri.length : 0;
      let sources = 0;
      const list = Object.values(doc.htmlSources ?? {});
      for (const source of list) sources += source && source.text ? source.text.length : 0;
      return {
        assetsMB: assets / 1048576,
        sourcesMB: sources / 1048576,
        sourceCount: list.length,
        iframes: document.querySelectorAll("iframe").length,
        foreign: document.querySelectorAll("foreignObject").length,
        images: document.querySelectorAll("image").length,
        svgs: document.querySelectorAll("svg").length
      };
    };
    window.__identity = () => {
      const doc = window.__FISH_BRIDGE__.getDoc();
      const sources = Object.values(doc.htmlSources ?? {});
      const assets = doc.assets ?? [];
      const prevSources = window.__prevSources;
      const prevAssets = window.__prevAssets;
      const count = (next, prev) => {
        if (!prev) return "init";
        let same = 0;
        for (let i = 0; i < next.length; i += 1) if (next[i] === prev[i]) same += 1;
        return `${same}/${next.length}`;
      };
      const result = { sources: count(sources, prevSources), assets: count(assets, prevAssets) };
      window.__prevSources = sources;
      window.__prevAssets = assets;
      return result;
    };
    window.__hasMarker = (token) => {
      const doc = window.__FISH_BRIDGE__.getDoc();
      if (typeof doc.name === "string" && doc.name.includes(token)) return true;
      const seen = new Set();
      const stack = [window.__FISH_BRIDGE__.getDoc()];
      let budget = 400000;
      while (stack.length && budget-- > 0) {
        const node = stack.pop();
        if (!node || typeof node !== "object" || seen.has(node)) continue;
        seen.add(node);
        if (typeof node.text === "string" && node.text.includes(token)) return true;
        for (const key of Object.keys(node)) {
          const child = node[key];
          if (child && typeof child === "object") stack.push(child);
        }
      }
      return false;
    };
  });

  const cdp = await browser.newCDPSession(page);
  await cdp.send("Performance.enable");
  const metric = (metrics, name) => metrics.metrics.find((m) => m.name === name)?.value ?? 0;

  async function sample(collectGarbage) {
    if (collectGarbage) await cdp.send("HeapProfiler.collectGarbage");
    const metrics = await cdp.send("Performance.getMetrics");
    const blob = await page.evaluate(() => window.__blobStats());
    const realmMB = await page.evaluate(async () => {
      try {
        const result = await performance.measureUserAgentSpecificMemory();
        return result.bytes / 1048576;
      } catch {
        return null;
      }
    });
    return {
      heapMB: metric(metrics, "JSHeapUsedSize") / 1048576,
      heapTotalMB: metric(metrics, "JSHeapTotalSize") / 1048576,
      realmMB,
      nodes: metric(metrics, "Nodes"),
      listeners: metric(metrics, "JSEventListeners"),
      blobCount: blob.count,
      blobMB: blob.bytes / 1048576,
      rssMB: treeRssMB(profileDir)
    };
  }

  const rows = [];
  const mb = (value) => (value == null ? "n/a" : value.toFixed(0));
  const allocMode = args.includes("--alloc");
  const snapMode = args.includes("--snapshot");
  if (allocMode) {
    await cdp.send("HeapProfiler.enable");
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.startSampling", { samplingInterval: 16384 });
  }

  async function takeSnapshot(target) {
    await cdp.send("HeapProfiler.enable");
    const stream = fs.createWriteStream(target);
    const onChunk = (e) => stream.write(e.chunk);
    cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
    try {
      await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    } finally {
      cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
      await new Promise((resolve) => stream.end(resolve));
    }
    console.log(`  snapshot ${target} (${(fs.statSync(target).size / 1048576).toFixed(0)} MB)`);
  }
  const version = await page.evaluate(
    () => document.querySelector('meta[name="fish:version"]')?.getAttribute("content") ?? "?"
  );
  console.log(`${label}: ${fileName} (${(fullPart.length / 1048576).toFixed(1)} MB, app ${version})`);

  const started = Date.now();
  await page.locator("[data-autosave-status]").click();
  await page.locator("[data-autosave-popover] button", { hasText: "Grant Access" }).click();
  await page.waitForFunction(() => window.__writesTotal > 0, null, { timeout: 180000 });
  const adoptMS = Date.now() - started;
  const base = await sample(true);
  console.log(
    `  adopt: ${adoptMS} ms, wrote ${(await page.evaluate(() => window.__writtenBytes)) / 1048576} MB, ` +
      `heap ${base.heapMB.toFixed(0)} MB rss ${mb(base.rssMB)} MB`
  );
  const snapPrefix = path.join("scratch", `heap-${label}`);
  if (snapMode) await takeSnapshot(`${snapPrefix}-a.heapsnapshot`);
  if (process.env.PARSE_PROBE) {
    const probe = await page.evaluate(async () => {
      const text = await (await fetch("/docbody?rev=0")).text();
      const base = performance.memory.usedJSHeapSize;
      const keep = [];
      const rows = [];
      for (let i = 1; i <= 3; i += 1) {
        keep.push(JSON.parse(text));
        await new Promise((resolve) => setTimeout(resolve, 150));
        rows.push(+((performance.memory.usedJSHeapSize - base) / 1048576).toFixed(1));
      }
      return { docMB: +(text.length / 1048576).toFixed(2), rows };
    });
    console.log(`  parse probe: doc ${probe.docMB} MB → ${probe.rows.join(" / ")} MB kept`);
  }

  const selfDrive = args.includes("--self");
  for (let round = 1; round <= rounds; round += 1) {
    const t0 = Date.now();
    if (selfDrive) {
      await page.evaluate(async (rev) => {
        const wait = async (test, ms = 90000) => {
          const start = performance.now();
          while (performance.now() - start < ms) {
            const hit = test();
            if (hit) return hit;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          throw new Error("self round " + rev + " timed out");
        };
        const before = window.__FISH_BRIDGE__.getDoc();
        if (before) Object.defineProperty(before, "__probe", { value: "probe-" + rev, configurable: true });
        window.__docRefs.push(new WeakRef(before));
        await window.__mutateDisk(rev);
        window.dispatchEvent(new Event("focus"));
        const button = await wait(() =>
          document.querySelector("[data-file-updated] button, [data-file-conflict] button")
        );
        button.click();
        await wait(() => window.__hasMarker("·AI" + rev));
        await new Promise((resolve) => setTimeout(resolve, 1200));
      }, round);
    } else {
      await page.evaluate(async (rev) => {
        const before = window.__FISH_BRIDGE__.getDoc();
        if (before) Object.defineProperty(before, "__probe", { value: "probe-" + rev, configurable: true });
        window.__docRefs.push(new WeakRef(before));
        await window.__mutateDisk(rev);
        window.dispatchEvent(new Event("focus"));
      }, round);
      await page.waitForSelector("[data-file-updated], [data-file-conflict]", { timeout: 60000 });
      const button = page.locator("[data-file-updated] button, [data-file-conflict] button").first();
      await button.click();
      await page.waitForFunction((rev) => window.__hasMarker("·AI" + rev), round, {
        timeout: 90000,
        polling: 500
      });
    }
    const loadMS = Date.now() - t0;
    const afterLoad = await sample(false);
    const marked = await page.evaluate((rev) => window.__hasMarker("·AI" + rev), round);
    if (process.env.FISH_STRESS_DEBUG) {
      const diskHas = await page.evaluate(
        async (rev) => (await window.__disk.file.text()).includes("·AI" + rev),
        round
      );
      console.log(`  debug r${round}: disk has marker ${diskHas}, doc has marker ${marked}`);
    }

    const writesBefore = await page.evaluate(() => window.__writesTotal);
    const t1 = Date.now();
    const trace = Boolean(process.env.FISH_STRESS_TRACE);
    if (trace) console.log(`    after load: ${(await sample(true)).heapMB.toFixed(0)} MB`);
    for (let i = 0; i < editsPerRound; i += 1) {
      await page.evaluate((index) => {
        window.__FISH_BRIDGE__.insertElement({
          id: `stress_${Date.now()}_${index}`,
          type: "rect",
          x: 40 + index * 28,
          y: 40,
          width: 24,
          height: 24,
          fills: [{ type: "solid", color: "#E5484D" }]
        });
      }, i);
      if (trace) console.log(`    edit ${i + 1}: ${(await sample(true)).heapMB.toFixed(0)} MB`);
      await page.waitForTimeout(250);
    }
    const editMS = Date.now() - t1;
    const waitWrite = page.waitForFunction((n) => window.__writesTotal > n, writesBefore, {
      timeout: editsPerRound > 0 ? 180000 : 8000,
      polling: 250
    });
    if (editsPerRound > 0) await waitWrite;
    else await waitWrite.catch(() => undefined);
    const writeMS = Date.now() - t1;
    await page.waitForTimeout(1500);
    if (trace) console.log(`    after write: ${(await sample(true)).heapMB.toFixed(0)} MB`);
    const settled = await sample(true);
    const docAlive = await page.evaluate(() => {
      const refs = window.__docRefs ?? [];
      return `${refs.filter((r) => r.deref() !== undefined).length}/${refs.length}`;
    });

    const fileAssets = await page.evaluate(async () => {
      const text = await window.__disk.file.text();
      return (text.match(/"data:image/g) ?? []).length;
    });
    const docStats = await page.evaluate(() => window.__docStats());
    const identity = await page.evaluate(() => window.__identity());
    const row = { round, loadMS, editMS, writeMS, marked, docStats, afterLoad, settled };
    rows.push(row);
    console.log(
      `  r${String(round).padStart(2, "0")} load ${loadMS} ms${marked ? "" : " (no marker)"} ` +
        `heap ${afterLoad.heapMB.toFixed(0)}→${settled.heapMB.toFixed(0)} MB ` +
        `doc ${docStats.assetsMB.toFixed(0)}+${docStats.sourcesMB.toFixed(0)} MB ` +
        `src ${identity.sources} assets ${identity.assets} ` +
        `iframe ${docStats.iframes} fo ${docStats.foreign} img ${docStats.images} ` +
        `realm ${mb(settled.realmMB)} MB rss ${mb(settled.rssMB)} MB nodes ${settled.nodes} ` +
        `blobs ${settled.blobCount}/${settled.blobMB.toFixed(0)} MB ` +
        `olddoc ${docAlive} ` +
        `fileAssets ${fileAssets} ` +
        `write ${writeMS} ms / ${(await page.evaluate(() => window.__writtenBytes)) / 1048576} MB`
    );
  }

  await page.waitForTimeout(20000);
  const drained = await sample(true);
  console.log(`  after 20 s idle: heap ${drained.heapMB.toFixed(0)} MB rss ${mb(drained.rssMB)} MB`);
  if (snapMode) await takeSnapshot(`${snapPrefix}-b.heapsnapshot`);

  if (allocMode) {
    const { profile } = await cdp.send("HeapProfiler.stopSampling");
    const rowsAlloc = topAllocations(profile, 30);
    const total = rowsAlloc.reduce((sum, r) => sum + r.bytes, 0);
    console.log(`\n  allocations still live after ${rounds} rounds (${(total / 1048576).toFixed(0)} MB sampled):`);
    console.log(formatAllocations(rowsAlloc, total));
  }

  const last = rows[rows.length - 1];
  const csv = [
    "round,load_ms,edit_ms,write_ms,marker,peak_heap_mb,heap_mb,heap_total_mb,realm_mb,rss_mb,nodes,listeners,blob_count,blob_mb",
    ...rows.map((r) =>
      [
        r.round,
        r.loadMS,
        r.editMS,
        r.writeMS,
        r.marked ? 1 : 0,
        r.afterLoad.heapMB.toFixed(1),
        r.settled.heapMB.toFixed(1),
        r.settled.heapTotalMB.toFixed(1),
        r.settled.realmMB == null ? "" : r.settled.realmMB.toFixed(1),
        r.settled.rssMB == null ? "" : r.settled.rssMB.toFixed(1),
        r.settled.nodes,
        r.settled.listeners,
        r.settled.blobCount,
        r.settled.blobMB.toFixed(1)
      ].join(",")
    )
  ].join("\n");
  const out = path.join("scratch", `stress-${label}.csv`);
  fs.writeFileSync(out, csv + "\n");
  console.log(
    `\n${label}: heap ${base.heapMB.toFixed(0)} → ${last.settled.heapMB.toFixed(0)} MB, ` +
      `realm ${mb(base.realmMB)} → ${mb(last.settled.realmMB)} MB, ` +
      `rss ${mb(base.rssMB)} → ${mb(last.settled.rssMB)} MB over ${rounds} rounds — ${out}`
  );
  if (errors.length) console.log(`page errors: ${errors.slice(0, 5).join(" | ")}`);

  await browser.close();
  fs.rmSync(profileDir, { recursive: true, force: true });
  server.close();
}

main().catch(async (err) => {
  console.error(err);
  server.close();
  process.exit(1);
});
