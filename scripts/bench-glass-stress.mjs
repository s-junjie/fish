#!/usr/bin/env node
/**
 * Liquid Glass + Backdrop Blur stress test & A/B benchmark.
 *
 * Usage:
 *   node scripts/bench-glass-stress.mjs [dist/index.html]
 *   node scripts/bench-glass-stress.mjs --compare dist/old.html dist/index.html
 *   node scripts/bench-glass-stress.mjs --emit scratch/glass-stress.fish.html [dist/index.html]
 *   node scripts/bench-glass-stress.mjs --headed [dist/index.html]
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadPlaywright } from "./lib/playwright-loader.mjs";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const dprIdx = args.indexOf("--dpr");
const DPR = dprIdx >= 0 ? Number(args[dprIdx + 1]) || 2 : 2;

function buildStarPath(cx, cy, outerR, innerR, points = 6) {
  const cmds = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / points - Math.PI / 2;
    const x = +(cx + Math.cos(a) * r).toFixed(2);
    const y = +(cy + Math.sin(a) * r).toFixed(2);
    cmds.push(`${i === 0 ? "M" : "L"}${x},${y}`);
  }
  return cmds.join(" ") + " Z";
}

function buildStressDocument() {
  const W = 2400;
  const H = 1500;
  const children = [];

  // Rich high-contrast backdrop so refraction, dispersion, frost, and backdrop-blur are obvious
  children.push({
    id: "bg_base",
    type: "rect",
    name: "Backdrop Base",
    x: 0,
    y: 0,
    width: W,
    height: H,
    fills: [
      {
        type: "linear-gradient",
        angle: 135,
        stops: [
          { offset: 0, color: "#0B1220" },
          { offset: 0.45, color: "#132A4A" },
          { offset: 1, color: "#1F1135" }
        ]
      }
    ]
  });

  // High-frequency colorful stripes & orbs behind the glass grid
  const palette = ["#38BDF8", "#F472B6", "#34D399", "#FBBF24", "#A78BFA", "#FB7185"];
  for (let i = 0; i < 36; i++) {
    children.push({
      id: `bg_stripe_${i}`,
      type: "rect",
      name: `Stripe ${i}`,
      x: 40 + i * 66,
      y: 0,
      width: 14,
      height: H,
      fills: [{ type: "solid", color: palette[i % palette.length], opacity: 0.28 }]
    });
  }
  for (let i = 0; i < 14; i++) {
    const r = 110 + (i % 4) * 55;
    children.push({
      id: `bg_orb_${i}`,
      type: "ellipse",
      name: `Orb ${i}`,
      x: 80 + ((i * 317) % (W - 260)),
      y: 70 + ((i * 223) % (H - 260)),
      width: r * 2,
      height: r * 2,
      fills: [
        {
          type: "radial-gradient",
          stops: [
            { offset: 0, color: palette[i % palette.length] },
            { offset: 1, color: "#0B122000" }
          ]
        }
      ]
    });
  }
  for (let row = 0; row < 6; row++) {
    children.push({
      id: `bg_text_${row}`,
      type: "text",
      name: `Backdrop Typography ${row}`,
      x: 80,
      y: 90 + row * 240,
      width: W - 160,
      height: 110,
      content: `LIQUID GLASS STRESS · REFRACTION · DISPERSION · BACKDROP BLUR · ROW 0${row + 1}`,
      style: {
        fontFamily: "Inter, -apple-system, sans-serif",
        fontSize: 54,
        fontWeight: 800,
        color: "rgba(255,255,255,0.42)",
        letterSpacing: 3
      }
    });
  }

  // 18 Backdrop-Blur cards (3 rows × 6 cols) with varied blur radii (8..48px)
  for (let i = 0; i < 18; i++) {
    const col = i % 6;
    const row = Math.floor(i / 6);
    const blur = 8 + (i % 5) * 10;
    children.push({
      id: `bgblur_${i}`,
      type: "rect",
      name: `BG Blur ${blur}px #${i + 1}`,
      x: 70 + col * 380,
      y: 65 + row * 470,
      width: 320,
      height: 170,
      borderRadius: 24,
      fills: [{ type: "solid", color: "rgba(255,255,255,0.10)" }],
      strokes: [{ color: "rgba(255,255,255,0.22)", width: 1, align: "inside" }],
      effects: [{ type: "backdrop-blur", blur, enabled: true }]
    });
  }

  // 18 Liquid Glass rounded-rect / squircle / ellipse panels
  for (let i = 0; i < 18; i++) {
    const col = i % 6;
    const row = Math.floor(i / 6);
    const isEllipse = i % 5 === 4;
    const frost = [0, 6, 16, 32, 48][i % 5];
    const depth = 12 + (i % 4) * 12;
    const dispersion = (i % 3) * 40;
    children.push({
      id: `glass_${i}`,
      type: isEllipse ? "ellipse" : "rect",
      name: `Glass ${isEllipse ? "Oval" : "Card"} F${frost} D${depth} #${i + 1}`,
      x: 90 + col * 380,
      y: 260 + row * 470,
      width: 320,
      height: 195,
      ...(isEllipse ? {} : { borderRadius: 32, cornerSmoothing: i % 2 === 0 ? 0.6 : 0 }),
      fills: [{ type: "solid", color: "rgba(255,255,255,0.08)" }],
      strokes: [{ color: "rgba(255,255,255,0.24)", width: 1, align: "inside" }],
      effects: [
        {
          type: "liquid-glass",
          refraction: 80,
          depth,
          dispersion,
          frost,
          splay: 25 + (i % 4) * 20,
          lightAngle: -45 + i * 18,
          lightIntensity: 90,
          enabled: true
        }
      ]
    });
  }

  // 4 custom vector Path Liquid Glass shapes (stars / badges) to stress Path SDF texture
  for (let i = 0; i < 4; i++) {
    const size = 210;
    children.push({
      id: `glass_path_${i}`,
      type: "path",
      name: `Glass Star Path #${i + 1}`,
      x: 240 + i * 540,
      y: 120 + (i % 2) * 520,
      width: size,
      height: size,
      d: buildStarPath(size / 2, size / 2, size * 0.48, size * 0.24, 5 + (i % 3)),
      fills: [{ type: "solid", color: "rgba(255,255,255,0.10)" }],
      effects: [
        {
          type: "liquid-glass",
          refraction: 85,
          depth: 18,
          dispersion: 60,
          frost: i % 2 === 0 ? 8 : 24,
          splay: 30,
          lightAngle: -45,
          lightIntensity: 95,
          enabled: true
        }
      ]
    });
  }

  // 2 Hero large high-frost Liquid Glass panels (drag & scrub targets)
  children.push({
    id: "hero_glass_large",
    type: "rect",
    name: "Hero Large Glass (560x360, Frost 36)",
    x: 860,
    y: 540,
    width: 560,
    height: 360,
    borderRadius: 44,
    cornerSmoothing: 0.6,
    fills: [{ type: "solid", color: "rgba(255,255,255,0.10)" }],
    strokes: [{ color: "rgba(255,255,255,0.32)", width: 1.5, align: "inside" }],
    effects: [
      {
        type: "liquid-glass",
        refraction: 88,
        depth: 28,
        dispersion: 65,
        frost: 36,
        splay: 40,
        lightAngle: -45,
        lightIntensity: 95,
        enabled: true
      }
    ]
  });

  children.push({
    id: "hero_bgblur_large",
    type: "rect",
    name: "Hero Large BG Blur (520x300, Blur 40)",
    x: 1520,
    y: 570,
    width: 520,
    height: 300,
    borderRadius: 36,
    fills: [{ type: "solid", color: "rgba(255,255,255,0.12)" }],
    strokes: [{ color: "rgba(255,255,255,0.28)", width: 1, align: "inside" }],
    effects: [{ type: "backdrop-blur", blur: 40, enabled: true }]
  });

  return {
    pages: [
      {
        id: "p_stress",
        name: "Glass & Blur Stress",
        canvas: { width: W, height: H, background: { type: "solid", color: "#080D18" } },
        children
      }
    ],
    activePageId: "p_stress"
  };
}

function emitFishHtml(outPath, shellPath) {
  const shell = fs.readFileSync(shellPath, "utf8");
  const docJson = JSON.stringify(buildStressDocument());
  const replaced = shell.replace(
    /(<script[^>]*id="design-doc"[^>]*>)([\s\S]*?)(<\/script>)/,
    `$1${docJson}$3`
  );
  if (replaced === shell) {
    console.error(`Failed to locate <script id="design-doc"> in ${shellPath}`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, replaced, "utf8");
  console.log(`Emitted standalone stress file: ${outPath} (${(replaced.length / 1024).toFixed(1)} KB)`);
  console.log("  Contents: 23 Liquid Glass nodes (18 rect/oval + 4 custom Path + 1 large hero) + 19 Backdrop-Blur nodes");
}

function percentiles(arr) {
  if (!arr.length) return { n: 0, p50: 0, p95: 0, max: 0, avg: 0, fps: 0, dropped: 0, dropPct: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  const sum = arr.reduce((a, b) => a + b, 0);
  const avg = sum / arr.length;
  const dropped = arr.filter((g) => g > 20).length; // > 20ms (~<50fps frame drop)
  return {
    n: arr.length,
    p50: pick(0.5),
    p95: pick(0.95),
    max: s[s.length - 1],
    avg,
    fps: avg > 0 ? 1000 / avg : 0,
    dropped,
    dropPct: (dropped / arr.length) * 100
  };
}

async function runBenchmark(htmlPath) {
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
  await page.waitForFunction(() => Boolean(window.__FISH_BRIDGE__ && window.__fish), null, { timeout: 30000 });

  const stressDoc = buildStressDocument();
  await page.evaluate(async (d) => {
    window.__FISH_BRIDGE__.applyDoc(window.__fish.normalize(d).document);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))));
  }, stressDoc);

  // Close panels for maximum visible glass area
  await page.evaluate(() => {
    for (const sel of ['[data-toggle-right-inspector="true"]', '[data-toggle-left-panel="true"]']) {
      const panel = sel.includes("right")
        ? document.querySelector('[data-ui-panel="right"]')
        : document.querySelector('[data-ui-panel="left"]');
      if (panel) document.querySelector(sel)?.click();
    }
  });
  await page.waitForTimeout(200);

  await page.evaluate(() => {
    window.__bench = { gaps: [], last: 0, on: false, longTasks: [] };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (window.__bench.on) window.__bench.longTasks.push(e.duration);
      }
    }).observe({ entryTypes: ["longtask"] });
    const tick = (t) => {
      if (window.__bench.on) {
        if (window.__bench.last) window.__bench.gaps.push(t - window.__bench.last);
        window.__bench.last = t;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  async function measure(label, fn) {
    await page.evaluate(() => {
      window.__bench.gaps = [];
      window.__bench.last = 0;
      window.__bench.longTasks = [];
      window.__bench.on = true;
    });
    const t0 = performance.now();
    await fn();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const wall = performance.now() - t0;
    const raw = await page.evaluate(() => {
      window.__bench.on = false;
      return {
        gaps: window.__bench.gaps.slice(),
        longTasks: window.__bench.longTasks.slice()
      };
    });
    const stats = percentiles(raw.gaps);
    const blockedMs = raw.longTasks.reduce((a, b) => a + b, 0);
    return { label, wall, ...stats, longTasks: raw.longTasks.length, blockedMs };
  }

  const results = [];

  // 1. Pan 60 wheel steps across all 42 glass/blur nodes
  results.push(
    await measure("1. Pan (42 glass+blur)", async () => {
      for (let i = 0; i < 60; i++) {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: 720,
          y: 450,
          deltaX: i < 30 ? 28 : -28,
          deltaY: i < 30 ? 18 : -18
        });
        await page.waitForTimeout(12);
      }
    })
  );

  // 2. Zoom 40 steps (in & out)
  results.push(
    await measure("2. Zoom (in & out 40x)", async () => {
      for (let i = 0; i < 40; i++) {
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: 720,
          y: 450,
          deltaX: 0,
          deltaY: i < 20 ? -36 : 36,
          modifiers: 2
        });
        await page.waitForTimeout(14);
      }
    })
  );

  // 3. Drag large high-frost hero glass card
  results.push(
    await measure("3. Drag Hero Glass (Frost 36)", async () => {
      const box = await page.evaluate(() => window.__FISH_BRIDGE__.getScreenBox("hero_glass_large"));
      if (!box) return;
      const cx = box.left + box.width * 0.5;
      const cy = box.top + box.height * 0.5;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 40; i++) {
        const ang = (i / 40) * Math.PI * 2;
        await page.mouse.move(cx + Math.cos(ang) * 140, cy + Math.sin(ang) * 90);
        await page.waitForTimeout(10);
      }
      await page.mouse.up();
    })
  );

  // 4. Drag custom Path (star) glass shape
  results.push(
    await measure("4. Drag Path Star Glass", async () => {
      const box = await page.evaluate(() => window.__FISH_BRIDGE__.getScreenBox("glass_path_1"));
      if (!box) return;
      const cx = box.left + box.width * 0.5;
      const cy = box.top + box.height * 0.5;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      for (let i = 1; i <= 40; i++) {
        await page.mouse.move(cx + (i < 20 ? i * 8 : (40 - i) * 8), cy + Math.sin(i * 0.3) * 40);
        await page.waitForTimeout(10);
      }
      await page.mouse.up();
    })
  );

  // 5. Scrub optics parameters (lightAngle + splay + depth) across all glass panels
  results.push(
    await measure("5. Scrub Glass Optics (30x)", async () => {
      for (let step = 0; step < 30; step++) {
        await page.evaluate((s) => {
          const doc = window.__FISH_BRIDGE__.getDoc();
          const els = window.__FISH_BRIDGE__.getElements().map((el) => {
            if (!el.effects?.some((ef) => ef.type === "liquid-glass")) return el;
            return {
              ...el,
              effects: el.effects.map((ef) =>
                ef.type === "liquid-glass"
                  ? {
                      ...ef,
                      lightAngle: -180 + ((s * 12) % 360),
                      splay: 10 + ((s * 3) % 85),
                      depth: 10 + (s % 25)
                    }
                  : ef
              )
            };
          });
          window.__FISH_BRIDGE__.setElements(els);
        }, step);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
      }
    })
  );

  const metrics = await cdp.send("Performance.getMetrics");
  const heapUsed = metrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;

  await browser.close();
  return { htmlPath, results, heapMb: heapUsed / (1024 * 1024), pageErrors };
}

function printReport(run) {
  console.log(`\n=== ${path.basename(run.htmlPath)} (DPR=${DPR}, JSHeap=${run.heapMb.toFixed(1)} MB) ===`);
  console.log(
    "Scenario".padEnd(32) +
      "p50".padStart(8) +
      "p95".padStart(8) +
      "max".padStart(8) +
      "FPS".padStart(7) +
      "Drop>20ms".padStart(12) +
      "LongTask".padStart(10)
  );
  for (const r of run.results) {
    console.log(
      r.label.padEnd(32) +
        `${r.p50.toFixed(1)}ms`.padStart(8) +
        `${r.p95.toFixed(1)}ms`.padStart(8) +
        `${r.max.toFixed(1)}ms`.padStart(8) +
        `${r.fps.toFixed(0)}`.padStart(7) +
        `${r.dropped}/${r.n}`.padStart(12) +
        `${r.longTasks} (${r.blockedMs.toFixed(0)}ms)`.padStart(10)
    );
  }
  if (run.pageErrors.length) {
    console.log(`Page errors (${run.pageErrors.length}):`, run.pageErrors.slice(0, 3));
  }
}

function printDiff(base, next) {
  console.log(`\n=== A/B Delta: ${path.basename(base.htmlPath)} → ${path.basename(next.htmlPath)} ===`);
  for (let i = 0; i < base.results.length; i++) {
    const a = base.results[i];
    const b = next.results[i];
    const dp95 = a.p95 > 0 ? ((b.p95 - a.p95) / a.p95) * 100 : 0;
    const dfps = a.fps > 0 ? ((b.fps - a.fps) / a.fps) * 100 : 0;
    console.log(
      `${a.label.padEnd(32)} p95: ${a.p95.toFixed(1)} → ${b.p95.toFixed(1)}ms (${dp95 >= 0 ? "+" : ""}${dp95.toFixed(1)}%) | FPS: ${a.fps.toFixed(0)} → ${b.fps.toFixed(0)} (${dfps >= 0 ? "+" : ""}${dfps.toFixed(1)}%)`
    );
  }
  console.log(`JS Heap: ${base.heapMb.toFixed(1)} MB → ${next.heapMb.toFixed(1)} MB`);
}

const emitIdx = args.indexOf("--emit");
if (emitIdx >= 0) {
  const outPath = path.resolve(process.cwd(), args[emitIdx + 1] ?? "scratch/glass-stress.fish.html");
  const shellPath = path.resolve(process.cwd(), args[emitIdx + 2] ?? "dist/index.html");
  emitFishHtml(outPath, shellPath);
  process.exit(0);
}

const cmpIdx = args.indexOf("--compare");
if (cmpIdx >= 0) {
  const aPath = path.resolve(process.cwd(), args[cmpIdx + 1]);
  const bPath = path.resolve(process.cwd(), args[cmpIdx + 2] ?? "dist/index.html");
  const a = await runBenchmark(aPath);
  const b = await runBenchmark(bPath);
  printReport(a);
  printReport(b);
  printDiff(a, b);
  process.exit(0);
}

const targetArg = args.find((a, idx) => !a.startsWith("--") && (idx === 0 || args[idx - 1] !== "--dpr")) ?? "dist/index.html";
const run = await runBenchmark(path.resolve(process.cwd(), targetArg));
printReport(run);
