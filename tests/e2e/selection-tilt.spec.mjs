import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

// A tilt is a projection, so the selected outline cannot be the flat rectangle
// `worldMatrixOf` describes. Chrome draws the projected quad from the same
// homography the export bakes with, and drops the transform handles whose drag
// math still reads the flat box.
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok: !!ok });
};

const BASE = {
  id: "card", type: "rect", name: "Card",
  x: 120, y: 100, width: 260, height: 160,
  fills: [{ type: "solid", color: "#E8A33D" }]
};
const OTHER = { ...BASE, id: "other", x: 420, y: 100, width: 120, height: 90 };

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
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

async function load(children, selected = ["card"]) {
  await page.evaluate(async ({ children, selected }) => {
    const bridge = window.__FISH_BRIDGE__;
    bridge.applyDoc(window.__fish.normalize({
      version: "0.1",
      canvas: { width: 600, height: 400 },
      pages: [{ id: "p1", name: "Page 1", children }]
    }).document);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 110))));
    bridge.selectElements(selected);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 110))));
  }, { children, selected });
}

const measure = () => page.evaluate(() => {
  const poly = document.querySelector('[data-selection-tilt="true"]');
  const rect = [...document.querySelectorAll('rect[fill="none"]')].find(
    (r) => r.getAttribute("width") === "260" && r.getAttribute("height") === "160"
  );
  const canvas = document.querySelector('[data-canvas-stage="true"]');
  const paintedBox = (() => {
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const dpr = canvas.width / Math.max(1, canvas.clientWidth);
    const cr = canvas.getBoundingClientRect();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let y = 0; y < canvas.height; y += 2) {
      for (let x = 0; x < canvas.width; x += 2) {
        const o = (y * canvas.width + x) * 4;
        if (img[o] > 180 && img[o + 1] > 110 && img[o + 1] < 200 && img[o + 2] < 110) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (!Number.isFinite(minX)) return null;
    return {
      x: +(cr.left + minX / dpr).toFixed(2),
      y: +(cr.top + minY / dpr).toFixed(2),
      w: +((maxX - minX) / dpr).toFixed(2),
      h: +((maxY - minY) / dpr).toFixed(2)
    };
  })();
  const a = poly ? (() => {
    const q = poly.getBoundingClientRect();
    return { x: +q.x.toFixed(2), y: +q.y.toFixed(2), w: +q.width.toFixed(2), h: +q.height.toFixed(2) };
  })() : null;
  const delta = a && paintedBox ? {
    dx: +(a.x - paintedBox.x).toFixed(2), dy: +(a.y - paintedBox.y).toFixed(2),
    dw: +(a.w - paintedBox.w).toFixed(2), dh: +(a.h - paintedBox.h).toFixed(2)
  } : null;
  return {
    hasPoly: !!poly,
    hasRect: !!rect,
    points: poly ? poly.getAttribute("points") : null,
    resize: document.querySelectorAll('[data-resize-handle]').length,
    rotate: document.querySelectorAll('[data-rotate-handle]').length,
    radius: document.querySelectorAll('[data-radius-handle]').length,
    multiPolys: document.querySelectorAll('g[stroke-dasharray] polygon').length,
    multiRects: document.querySelectorAll('g[stroke-dasharray] rect').length,
    delta
  };
});

const aligned = (m) => m.delta && Object.values(m.delta).every((v) => Math.abs(v) < 4);

await load([BASE]);
const flat = await measure();
check("a flat layer keeps its rectangular outline", flat.hasRect && !flat.hasPoly);
check("a flat layer keeps resize and rotate handles", flat.resize > 0 && flat.rotate > 0);

await load([{ ...BASE, rotateX: 30 }]);
const tilted = await measure();
check("a tilted layer draws a projected quad", tilted.hasPoly && !tilted.hasRect);
check("the quad sits on the painted artwork", aligned(tilted), JSON.stringify(tilted.delta));
check("the quad is not a rectangle", (() => {
  const p = tilted.points.split(" ").map((s) => s.split(",").map(Number));
  return Math.abs(p[0][0] - p[3][0]) > 1 || Math.abs(p[0][1] - p[1][1]) > 1;
})(), tilted.points);
check("tilt hides resize, rotate and radius handles", tilted.resize === 0 && tilted.rotate === 0 && tilted.radius === 0);

// A 2D rotation on the same layer is lesson 11's case: Chromium moves the
// projection's vanishing point, so the exact quad and the pixels no longer
// coincide. It must still beat the flat rectangle it replaced.
await load([{ ...BASE, rotation: 30, rotateX: 30 }]);
const composed = await measure();
check("a rotated tilted layer still draws a quad", composed.hasPoly);
const comparison = await page.evaluate(() => {
  const poly = document.querySelector('[data-selection-tilt="true"]');
  const canvas = document.querySelector('[data-canvas-stage="true"]');
  const ctx = canvas.getContext("2d");
  const dpr = canvas.width / Math.max(1, canvas.clientWidth);
  const cr = canvas.getBoundingClientRect();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let y = 0; y < canvas.height; y += 2) {
    for (let x = 0; x < canvas.width; x += 2) {
      const o = (y * canvas.width + x) * 4;
      if (img[o] > 180 && img[o + 1] > 110 && img[o + 1] < 200 && img[o + 2] < 110) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  const p = [cr.left + minX / dpr, cr.top + minY / dpr, (maxX - minX) / dpr, (maxY - minY) / dpr];
  const probe = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  for (const [k, v] of Object.entries({ x: "120", y: "100", width: "260", height: "160", fill: "none" })) {
    probe.setAttribute(k, v);
  }
  poly.parentElement.appendChild(probe);
  const b = (n) => { const q = n.getBoundingClientRect(); return [q.x, q.y, q.width, q.height]; };
  const f = b(probe), q = b(poly);
  probe.remove();
  const err = (a) => +a.reduce((s, v, i) => s + Math.abs(v - p[i]), 0).toFixed(2);
  return { flat: err(f), quad: err(q) };
});
check("under a 2D rotation the quad beats the flat box", comparison.quad < comparison.flat,
  `flat ${comparison.flat}px vs quad ${comparison.quad}px`);

await load([{ ...BASE, rotateX: 30 }]);
await page.keyboard.press("Equal");
await page.waitForTimeout(260);
const zoomed = await measure();
check("the quad stays aligned at another zoom", zoomed.hasPoly && aligned(zoomed), JSON.stringify(zoomed.delta));
await page.keyboard.press("Minus");
await page.waitForTimeout(260);

await load([{ ...BASE, rotateX: 30 }, OTHER], ["card", "other"]);
const multi = await measure();
check("a multi-selection outlines the tilted layer as a quad", multi.multiPolys === 1);
check("the flat sibling keeps a rectangle outline", multi.multiRects === 1);

await load([{ ...BASE, rotateX: 89, perspective: 50 }]);
const degenerate = await measure();
check("a projection behind the viewer falls back to the rectangle", degenerate.hasRect && !degenerate.hasPoly);

await load([BASE]);
const restored = await measure();
check("removing tilt restores the rectangle and its handles", restored.hasRect && restored.resize > 0 && restored.rotate > 0);

// Clicking a visible tilted layer behind another tilted layer's flat foreignObject box must not be swallowed.
await load([
  { ...BASE, id: "back", x: 100, y: 100, width: 260, height: 160, rotateY: 55, perspective: 400 },
  { ...BASE, id: "front", x: 170, y: 100, width: 260, height: 160, rotateY: 55, perspective: 400 }
], []);
const overlapPts = await page.evaluate(() => {
  const back = window.__FISH_BRIDGE__.getScreenBox("back");
  const front = window.__FISH_BRIDGE__.getScreenBox("front");
  return {
    x: back.left + Math.min(20, (front.left - back.left) * 0.5),
    y: (back.top + back.bottom) / 2
  };
});
await page.mouse.move(overlapPts.x, overlapPts.y);
await page.waitForTimeout(40);
const backHoverTilt = await page.evaluate(() => !!document.querySelector('[data-hover-tilt="true"]'));
await page.mouse.click(overlapPts.x, overlapPts.y);
await page.waitForTimeout(40);
const backClick = await page.evaluate(() => ({
  topId: window.__FISH_BRIDGE__.getSelectedIds()[0] ?? null,
  selected: !!document.querySelector('[data-selection-tilt="true"]')
}));
check("hovering a tilted layer behind another's foreignObject shows a tilted hover quad", backHoverTilt);
check("clicking a tilted layer behind another's foreignObject selects it", backClick.topId === "back" && backClick.selected, JSON.stringify(backClick));

check("no page errors", errors.length === 0, errors[0] ?? "");

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exit(1);
