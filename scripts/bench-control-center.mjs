#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadPlaywright } from "./lib/playwright-loader.mjs";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const profileMode = args.includes("--profile");
const dprIdx = args.indexOf("--dpr");
const DPR = dprIdx >= 0 ? Number(args[dprIdx + 1]) || 2 : 2;
const docIdx = args.indexOf("--doc");
const DOC_HTML = path.resolve(
  process.cwd(),
  docIdx >= 0 ? args[docIdx + 1] : "/Users/junjie/Downloads/test.html"
);

function extractDocJson(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const m = html.match(/<script[^>]*id="design-doc"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`No <script id="design-doc"> found in ${htmlPath}`);
  return JSON.parse(m[1]);
}

function percentiles(arr) {
  if (!arr.length) return { n: 0, p50: 0, p95: 0, max: 0, avg: 0, fps: 0, dropped: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  const dropped = arr.filter((g) => g > 20).length;
  return { n: arr.length, p50: pick(0.5), p95: pick(0.95), max: s[s.length - 1], avg, fps: avg > 0 ? 1000 / avg : 0, dropped };
}

async function runBenchmark(htmlPath, docData) {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: DPR
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");

  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await page.goto(pathToFileURL(htmlPath).href);
  await page.waitForFunction(() => Boolean(window.__FISH_BRIDGE__ && window.__fish), null, { timeout: 60000 });

  await page.evaluate(async (d) => {
    window.__FISH_BRIDGE__.applyDoc(window.__fish.normalize(d).document);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 400))));
  }, docData);

  await page.evaluate(() => {
    for (const sel of ['[data-toggle-right-inspector="true"]', '[data-toggle-left-panel="true"]']) {
      const panel = sel.includes("right")
        ? document.querySelector('[data-ui-panel="right"]')
        : document.querySelector('[data-ui-panel="left"]');
      if (panel) document.querySelector(sel)?.click();
    }
  });
  await page.waitForTimeout(250);

  await page.evaluate(() => {
    window.__bench = { gaps: [], spikes: [], marks: [], last: 0, start: 0, on: false, longTasks: [] };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (window.__bench.on) {
          window.__bench.longTasks.push({ t: +(e.startTime - window.__bench.start).toFixed(0), dur: +e.duration.toFixed(1) });
        }
      }
    }).observe({ entryTypes: ["longtask"] });
    const tick = (t) => {
      if (window.__bench.on) {
        if (window.__bench.last) {
          const g = t - window.__bench.last;
          window.__bench.gaps.push(g);
          if (g > 30) window.__bench.spikes.push({ t: +(t - window.__bench.start).toFixed(0), gap: +g.toFixed(1) });
        }
        window.__bench.last = t;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  function summarizeProfile(profile, label, raw) {
    const nodes = profile.nodes || [];
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const parentOf = new Map();
    for (const n of nodes) {
      for (const cid of n.children || []) parentOf.set(cid, n.id);
    }
    const selfHits = new Map();
    const totalHits = new Map();
    const samples = profile.samples || [];
    const totalSamples = samples.length;
    const dtMs = (profile.endTime - profile.startTime) / 1000;
    const nameOf = (n) => {
      const cf = n.callFrame || {};
      return `${cf.functionName || "(anon)"} @ ${(cf.url || "").split("/").pop() || "inline"}:${(cf.lineNumber || 0) + 1}`;
    };
    for (const sid of samples) {
      const n = byId.get(sid);
      if (!n) continue;
      const sName = nameOf(n);
      selfHits.set(sName, (selfHits.get(sName) || 0) + 1);
      const seen = new Set();
      let cur = sid;
      while (cur !== undefined) {
        const cn = byId.get(cur);
        if (!cn) break;
        const cname = nameOf(cn);
        if (!seen.has(cname)) {
          seen.add(cname);
          totalHits.set(cname, (totalHits.get(cname) || 0) + 1);
        }
        cur = parentOf.get(cur);
      }
    }
    const topSelf = [...selfHits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topTotal = [...totalHits.entries()]
      .filter(([k]) => !k.startsWith("(root)") && !k.startsWith("(idle)") && !k.startsWith("(program)"))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);
    console.log(`\n[CPU Profile] ${label} (${dtMs.toFixed(0)}ms, ${totalSamples} samples):`);
    if (raw.marks.length) console.log("  Marks:", raw.marks.map((m) => `${m.name}@${m.t}ms`).join(", "));
    if (raw.spikes.length) console.log("  Spikes>30ms:", raw.spikes.map((s) => `${s.gap}ms@${s.t}ms`).join(", "));
    if (raw.longTasks.length) console.log("  LongTasks:", raw.longTasks.map((l) => `${l.dur}ms@${l.t}ms`).join(", "));
    console.log("  Top Self:");
    for (const [name, hits] of topSelf) {
      const pct = totalSamples ? ((hits / totalSamples) * 100).toFixed(1) : "0.0";
      const estMs = totalSamples ? ((hits / totalSamples) * dtMs).toFixed(0) : "0";
      console.log(`    ${pct.padStart(5)}% (~${estMs.padStart(4)}ms)  ${name}`);
    }
    console.log("  Top Inclusive:");
    for (const [name, hits] of topTotal) {
      const pct = totalSamples ? ((hits / totalSamples) * 100).toFixed(1) : "0.0";
      const estMs = totalSamples ? ((hits / totalSamples) * dtMs).toFixed(0) : "0";
      console.log(`    ${pct.padStart(5)}% (~${estMs.padStart(4)}ms)  ${name}`);
    }
  }

  async function mark(name) {
    if (!profileMode) return;
    await page.evaluate((n) => {
      if (window.__bench?.on) window.__bench.marks.push({ name: n, t: +(performance.now() - window.__bench.start).toFixed(0) });
    }, name);
  }

  async function measure(label, fn) {
    if (profileMode) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.start");
    }
    await page.evaluate(() => {
      window.__bench.gaps = [];
      window.__bench.spikes = [];
      window.__bench.marks = [];
      window.__bench.last = 0;
      window.__bench.start = performance.now();
      window.__bench.longTasks = [];
      window.__bench.on = true;
    });
    await fn();
    await mark("afterFn");
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const raw = await page.evaluate(() => {
      window.__bench.on = false;
      return {
        gaps: window.__bench.gaps.slice(),
        spikes: window.__bench.spikes.slice(),
        marks: window.__bench.marks.slice(),
        longTasks: window.__bench.longTasks.slice()
      };
    });
    if (profileMode) {
      const { profile } = await cdp.send("Profiler.stop");
      summarizeProfile(profile, label, raw);
    }
    const stats = percentiles(raw.gaps);
    const blockedMs = raw.longTasks.reduce((a, b) => a + b.dur, 0);
    return { label, ...stats, longTasks: raw.longTasks.length, blockedMs };
  }

  async function dragNode(nodeId, label) {
    const box = await page.evaluate((id) => window.__FISH_BRIDGE__.getScreenBox(id), nodeId);
    if (!box) return { label: `${label} (NOT FOUND)`, n: 0, p50: 0, p95: 0, max: 0, fps: 0, dropped: 0, longTasks: 0, blockedMs: 0 };

    const cx = Math.max(120, Math.min(1320, box.left + box.width * 0.5));
    const cy = Math.max(120, Math.min(780, box.top + box.height * 0.5));

    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 12, cy + 8);
    await page.waitForTimeout(32);
    await page.mouse.move(cx, cy);
    await page.waitForTimeout(60);
    await page.mouse.up();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    return measure(label, async () => {
      await page.mouse.move(cx, cy);
      await mark("down");
      await page.mouse.down();
      for (let i = 1; i <= 45; i++) {
        const ang = (i / 45) * Math.PI * 2;
        if (i === 1) await mark("move1");
        await page.mouse.move(cx + Math.cos(ang) * 140, cy + Math.sin(ang) * 90);
        await page.waitForTimeout(10);
      }
      await mark("up");
      await page.mouse.up();
    });
  }

  const results = [];
  results.push(
    await measure("1. Pan Examples Page", async () => {
      for (let i = 0; i < 45; i++) {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: 720,
          y: 450,
          deltaX: i < 22 ? 32 : -32,
          deltaY: i < 22 ? 16 : -16
        });
        await page.waitForTimeout(12);
      }
    })
  );
  results.push(await dragNode("component_fau2nd_mxzvwio8_fw4", "2. Drag Control Center iPad"));
  results.push(await dragNode("component_fau2nd_mxzvwio8_gd0", "3. Drag Control Center iPhone"));

  try { await cdp.send("HeapProfiler.collectGarbage"); } catch {}
  const metrics = await cdp.send("Performance.getMetrics");
  const heapUsed = metrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;

  await browser.close();
  return { htmlPath, results, heapMb: heapUsed / (1024 * 1024), pageErrors };
}

function printReport(run) {
  console.log(`\n=== ${path.basename(run.htmlPath)} (DPR=${DPR}, GC Heap=${run.heapMb.toFixed(1)} MB) ===`);
  console.log(
    "Scenario".padEnd(32) +
      "p50".padStart(8) +
      "p95".padStart(8) +
      "max".padStart(8) +
      "FPS".padStart(7) +
      "Drop>20ms".padStart(12) +
      "LongTask".padStart(14)
  );
  for (const r of run.results) {
    console.log(
      r.label.padEnd(32) +
        `${r.p50.toFixed(1)}ms`.padStart(8) +
        `${r.p95.toFixed(1)}ms`.padStart(8) +
        `${r.max.toFixed(1)}ms`.padStart(8) +
        `${r.fps.toFixed(0)}`.padStart(7) +
        `${r.dropped}/${r.n}`.padStart(12) +
        `${r.longTasks} (${r.blockedMs.toFixed(0)}ms)`.padStart(14)
    );
  }
  if (run.pageErrors.length) console.log(`Page errors (${run.pageErrors.length}):`, run.pageErrors.slice(0, 3));
}

function printDiff(base, next) {
  console.log(`\n=== A/B Delta: ${path.basename(base.htmlPath)} → ${path.basename(next.htmlPath)} ===`);
  for (let i = 0; i < base.results.length; i++) {
    const a = base.results[i];
    const b = next.results[i];
    const dp95 = a.p95 > 0 ? ((b.p95 - a.p95) / a.p95) * 100 : 0;
    const dfps = a.fps > 0 ? ((b.fps - a.fps) / a.fps) * 100 : 0;
    console.log(
      `${a.label.padEnd(32)} p95: ${a.p95.toFixed(1)} → ${b.p95.toFixed(1)}ms (${dp95 >= 0 ? "+" : ""}${dp95.toFixed(1)}%) | FPS: ${a.fps.toFixed(0)} → ${b.fps.toFixed(0)} (${dfps >= 0 ? "+" : ""}${dfps.toFixed(1)}%) | LT: ${a.blockedMs.toFixed(0)} → ${b.blockedMs.toFixed(0)}ms`
    );
  }
  console.log(`GC'd JS Heap: ${base.heapMb.toFixed(1)} MB → ${next.heapMb.toFixed(1)} MB`);
}

console.log(`Loading design-doc from: ${DOC_HTML}`);
const docData = extractDocJson(DOC_HTML);

const cmpIdx = args.indexOf("--compare");
if (cmpIdx >= 0) {
  const aPath = path.resolve(process.cwd(), args[cmpIdx + 1]);
  const bPath = path.resolve(process.cwd(), args[cmpIdx + 2] ?? "dist/index.html");
  const a = await runBenchmark(aPath, docData);
  const b = await runBenchmark(bPath, docData);
  printReport(a);
  printReport(b);
  printDiff(a, b);
  process.exit(0);
}

const targetArg = args.find((a, idx) => !a.startsWith("--") && (idx === 0 || (args[idx - 1] !== "--dpr" && args[idx - 1] !== "--doc"))) ?? "dist/index.html";
const run = await runBenchmark(path.resolve(process.cwd(), targetArg), docData);
printReport(run);
