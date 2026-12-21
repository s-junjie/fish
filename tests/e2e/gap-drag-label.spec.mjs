import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await page.waitForSelector('[data-toggle-right-inspector="true"]', { timeout: 5000 }).catch(() => {});
await page.evaluate(() => {
  const btn = document.querySelector('[data-toggle-right-inspector="true"]');
  const bar = btn?.closest('[data-ui-panel="top"]');
  if (btn && bar && getComputedStyle(bar).pointerEvents !== "none" && !document.querySelector('[data-ui-panel="right"]')) btn.click();
});
await page.waitForTimeout(80);
await page.evaluate(() => {
  const panel = document.querySelector('[data-ui-panel="right"]');
  if (panel?.getAttribute("data-panel-placement") === "floating") document.querySelector('[data-right-dock-toggle="true"]')?.click();
});
await page.waitForTimeout(60);
await page.evaluate(() => {
  const t = document.querySelector('[data-contextual-toggle="true"]');
  if (t && t.getAttribute("aria-pressed") === "true") t.click();
});
await page.waitForTimeout(60);

await page.evaluate(() => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  const rect = (id, x, color) => ({
    id,
    type: "rect",
    name: id,
    x,
    y: 420,
    width: 80,
    height: 80,
    fills: [{ type: "solid", color }]
  });
  bridge.setElements([rect("a", 600, "#111111"), rect("b", 704, "#222222"), rect("c", 808, "#333333")], {
    canvas: { ...base.canvas, width: 4000, height: 3000 }
  });
  bridge.selectElements(["a", "b", "c"]);
});
await page.waitForTimeout(100);

const view = await page.evaluate(() => {
  const svg = document.querySelector("svg.pointer-events-auto");
  const host = svg.parentElement.getBoundingClientRect();
  const stage = document.querySelector("[data-stage-transform]");
  const rawAttr = stage?.getAttribute("transform");
  const raw = rawAttr
    ? rawAttr
    : (() => {
        const t = stage?.ownerSVGElement ? getComputedStyle(stage.ownerSVGElement).transform : "";
        const m = /matrix\(([\d.eE+-]+), 0, 0, ([\d.eE+-]+), ([\d.eE+-]+), ([\d.eE+-]+)\)/.exec(t);
        return m ? `translate(${m[3]}, ${m[4]}) scale(${m[1]})` : "";
      })();
  const m = /translate\((-?[\d.]+), (-?[\d.]+)\) scale\(([\d.]+)\)/.exec(raw) || [];
  return {
    left: host.left,
    top: host.top,
    pan: { x: parseFloat(m[1] || "0"), y: parseFloat(m[2] || "0") },
    zoom: parseFloat(m[3] || "1")
  };
});
const screen = (wx, wy) => ({
  x: view.left + view.pan.x + wx * view.zoom,
  y: view.top + view.pan.y + wy * view.zoom
});

const inside = screen(680, 460);
await page.mouse.move(inside.x, inside.y);
await page.waitForTimeout(100);
const pills = await page.evaluate(() =>
  [...document.querySelectorAll("[data-smart-gap]")].map((n) => {
    const r = n.getBoundingClientRect();
    return { id: n.getAttribute("data-smart-gap"), x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })
);
check("multi-selection shows a gap pill per gutter", pills.length === 2, JSON.stringify(pills));
const pill = pills.find((p) => p.id === "gap_x_0");
check("the first gap pill is reachable", !!pill, JSON.stringify(pills));

await page.mouse.move(pill.x, pill.y);
await page.waitForTimeout(60);
await page.mouse.down();
await page.mouse.move(pill.x + 24 * view.zoom, pill.y, { steps: 6 });
await page.waitForTimeout(100);

const overlay = await page.evaluate(() => {
  const texts = [...document.querySelectorAll("text[data-spacing-label]")].map((n) => n.textContent);
  const values = [...document.querySelectorAll("rect[data-spacing-band]")].map((r) => r.getAttribute("data-spacing-label-value"));
  return { texts, values };
});
check(
  "gap drag on multiple objects labels itself Gap",
  overlay.texts.length === 2 && overlay.texts.every((text) => /^Gap \d+$/.test(text)),
  JSON.stringify(overlay)
);
check(
  "both gap bands show the live gap value",
  overlay.values.length === 2 && overlay.values[0] === overlay.values[1] && overlay.values[0] === String(24 + 24),
  JSON.stringify(overlay)
);

await page.mouse.up();
await page.waitForTimeout(100);
const gapAfter = await page.evaluate(() => {
  const els = window.__FISH_BRIDGE__.getElements().filter((e) => ["a", "b", "c"].includes(e.id)).sort((x, y) => x.x - y.x);
  return els[1].x - (els[0].x + els[0].width);
});
check("releasing the gap pill leaves the new gap", Math.abs(gapAfter - 48) <= 1, String(gapAfter));

const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed, ${failed.length} failed`);
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : ` — ${r.detail}`}`);
if (errors.length) console.log("page errors:", errors);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
