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
const DOC_PATH = path.resolve(
  process.cwd(),
  docIdx >= 0 ? args[docIdx + 1] : "scratch/atelier---architecture-index.fish.json"
);

function loadDocJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  if (filePath.endsWith(".json")) return JSON.parse(raw);
  const m = raw.match(/<script[^>]*id="design-doc"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error(`No <script id="design-doc"> found in ${filePath}`);
  return JSON.parse(m[1]);
}

function px(v) {
  return Number.parseFloat(String(v ?? 0)) || 0;
}

function screenPointForElement(docData, frameId, elId, vw, vh) {
  const page = docData.pages?.[0];
  const frame = (page?.children || []).find((n) => n.id === frameId);
  if (!frame) throw new Error(`Frame not found: ${frameId}`);
  const bw = px(frame.width);
  const bh = px(frame.height);
  const zoom = Math.min(1, vw / bw, vh / bh);
  const frameLeft = (vw - bw * zoom) / 2;
  const frameTop = bh * zoom > vh ? 0 : (vh - bh * zoom) / 2;
  let found = null;
  function walk(nodes, ox, oy) {
    for (const n of nodes || []) {
      const rx = ox + px(n.x);
      const ry = oy + px(n.y);
      if (n.id === elId) {
        found = { x: rx + px(n.width) * 0.5, y: ry + px(n.height) * 0.5 };
        return;
      }
      walk(n.children, rx, ry);
      if (found) return;
    }
  }
  walk(frame.children, 0, 0);
  if (!found) throw new Error(`Element not found: ${elId} in ${frameId}`);
  return { x: frameLeft + found.x * zoom, y: frameTop + found.y * zoom };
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
  const viewport = { width: 1440, height: 900 };
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({ viewport, deviceScaleFactor: DPR });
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

  await page.click('[data-present-button="true"]');
  await page.waitForSelector('[data-present-overlay="true"]', { timeout: 10000 });
  await page.waitForTimeout(450);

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

  async function measureTransition(label, frameId, elId, waitMs) {
    const pt = screenPointForElement(docData, frameId, elId, viewport.width, viewport.height);
    const beforeCounter = await page.textContent('[data-present-counter="true"]').catch(() => "");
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
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(waitMs);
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
    const afterCounter = await page.textContent('[data-present-counter="true"]').catch(() => "");
    const moved = beforeCounter !== afterCounter;
    const stats = percentiles(raw.gaps);
    const blockedMs = raw.longTasks.reduce((a, b) => a + b.dur, 0);
    return { label: moved ? label : `${label} (NO NAV)`, ...stats, longTasks: raw.longTasks.length, blockedMs };
  }

  const results = [];
  results.push(await measureTransition("1. Push 360ms (a_cta → Home)", "phone_a", "a_cta", 520));
  results.push(await measureTransition("2. Slide 340ms (menu → Menu)", "phone_b", "b_menu_i", 500));
  results.push(await measureTransition("3. Push 220ms (row → Home)", "phone_m", "m_row_home", 400));
  results.push(await measureTransition("4. Dissolve 380ms (card → Det)", "phone_b", "b_card", 540));
  results.push(await measureTransition("5. Back Reverse (back → Home)", "phone_c", "c_back", 540));

  try { await cdp.send("HeapProfiler.collectGarbage"); } catch {}
  const metrics = await cdp.send("Performance.getMetrics");
  const heapUsed = metrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;

  await browser.close();
  return { htmlPath, results, heapMb: heapUsed / (1024 * 1024), pageErrors };
}

function printReport(run) {
  console.log(`\n=== ${path.basename(run.htmlPath)} (DPR=${DPR}, GC Heap=${run.heapMb.toFixed(1)} MB) ===`);
  console.log(
    "Scenario".padEnd(34) +
      "p50".padStart(8) +
      "p95".padStart(8) +
      "max".padStart(8) +
      "FPS".padStart(7) +
      "Drop>20ms".padStart(12) +
      "LongTask".padStart(14)
  );
  for (const r of run.results) {
    console.log(
      r.label.padEnd(34) +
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
      `${a.label.padEnd(34)} p95: ${a.p95.toFixed(1)} → ${b.p95.toFixed(1)}ms (${dp95 >= 0 ? "+" : ""}${dp95.toFixed(1)}%) | FPS: ${a.fps.toFixed(0)} → ${b.fps.toFixed(0)} (${dfps >= 0 ? "+" : ""}${dfps.toFixed(1)}%) | LT: ${a.blockedMs.toFixed(0)} → ${b.blockedMs.toFixed(0)}ms`
    );
  }
  console.log(`GC'd JS Heap: ${base.heapMb.toFixed(1)} MB → ${next.heapMb.toFixed(1)} MB`);
}

console.log(`Loading design-doc from: ${DOC_PATH}`);
const docData = loadDocJson(DOC_PATH);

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
