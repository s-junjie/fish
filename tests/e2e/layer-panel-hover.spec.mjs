import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";
import { openLeftPanel } from "./_support/open-left-panel.mjs";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) =>
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
const checkClose = (name, actual, expected, tol = 2) => {
  const ok = typeof actual === "number" && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
  results.push({ name, ok, actual, expected: `${expected} ±${tol}` });
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await openLeftPanel(page);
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

const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const applySetup = async (elements) => {
  await page.evaluate((els) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(els)), {
      canvas: { ...base.canvas, width: 4000, height: 3000 }
    });
  }, elements);
  await settle();
};

const hoverOverlayState = (id) =>
  page.evaluate((targetId) => {
    const groups = [...document.querySelectorAll("g[data-hover-layer]")];
    const group = targetId
      ? document.querySelector(`g[data-hover-layer="${CSS.escape(targetId)}"]`)
      : groups[0] ?? null;
    if (!group) return { count: groups.length, present: false };
    const shape = group.querySelector("rect, polygon, line");
    const art = targetId ? window.__FISH_BRIDGE__.getScreenBox(targetId) : null;
    return {
      count: groups.length,
      present: true,
      id: group.getAttribute("data-hover-layer"),
      isOverlay: group.getAttribute("data-overlay") === "true",
      stroke: shape?.getAttribute("stroke") ?? null,
      hoverRect: shape ? shape.getBoundingClientRect() : null,
      artRect: art
    };
  }, id);

await applySetup([
  { id: "r1", type: "rect", name: "Box One", x: 120, y: 140, width: 180, height: 110, fills: [{ type: "solid", color: "#3B82F6" }] },
  { id: "r2", type: "rect", name: "Box Two", x: 420, y: 200, width: 160, height: 90, fills: [{ type: "solid", color: "#10B981" }] },
  { id: "hidden_r", type: "rect", name: "Hidden Box", x: 120, y: 340, width: 140, height: 80, visible: false, fills: [{ type: "solid", color: "#F59E0B" }] },
  {
    id: "comp_1",
    type: "component",
    name: "Card Comp",
    x: 700,
    y: 120,
    width: 200,
    height: 120,
    fills: [{ type: "solid", color: "#E5E7EB" }],
    children: [
      { id: "comp_child", type: "rect", name: "Inner Dot", x: 24, y: 24, width: 40, height: 40, fills: [{ type: "solid", color: "#EF4444" }] }
    ]
  },
  { id: "inst_1", type: "instance", name: "Card Inst", componentId: "comp_1", x: 700, y: 300, width: 200, height: 120 }
]);
await page.keyboard.press("z");
await settle();

await page.hover('[data-layer-row="r1"]');
await settle();
const r1Hover = await hoverOverlayState("r1");
check("hovering a layer row paints its canvas hover overlay", r1Hover.present && r1Hover.isOverlay, true);
check("regular layer hover uses selection blue", r1Hover.stroke, "#1B72FF");
checkClose("hover rect aligns left with artwork", r1Hover.hoverRect?.left, r1Hover.artRect?.left);
checkClose("hover rect aligns top with artwork", r1Hover.hoverRect?.top, r1Hover.artRect?.top);
checkClose("hover rect matches artwork width", r1Hover.hoverRect?.width, r1Hover.artRect?.width);
checkClose("hover rect matches artwork height", r1Hover.hoverRect?.height, r1Hover.artRect?.height);

await page.hover('[data-layer-row="r2"]');
await settle();
const r2Hover = await hoverOverlayState("r2");
check("moving to another layer row moves the hover overlay", r2Hover.present && r2Hover.count === 1, true);
checkClose("moved hover rect matches Box Two left", r2Hover.hoverRect?.left, r2Hover.artRect?.left);

await page.hover('[data-layer-row="comp_1"]');
await settle();
const compHover = await hoverOverlayState("comp_1");
check("hovering a component layer uses component purple", compHover.stroke, "#B794FF");

// Expand the instance row in the layer tree and hover its derived child.
await page.click('[data-layer-row="inst_1"] button');
await settle();
const instChildRow = await page.evaluate(() => {
  const rows = [...document.querySelectorAll("[data-layer-row]")];
  const derived = rows.find((n) => (n.getAttribute("data-layer-row") || "").includes("comp_child"));
  return derived?.getAttribute("data-layer-row") ?? null;
});
check("expanding instance exposes derived child row", Boolean(instChildRow), true);
if (instChildRow) {
  await page.hover(`[data-layer-row=${JSON.stringify(instChildRow)}]`);
  await settle();
  const instChildHover = await hoverOverlayState(instChildRow);
  check("hovering derived instance child paints its canvas hover overlay", instChildHover.present, true);
  checkClose("derived child hover aligns with rendered artwork", instChildHover.hoverRect?.top, instChildHover.artRect?.top);
}

// Hidden layer should not paint a hover outline.
await page.hover('[data-layer-row="hidden_r"]');
await settle();
check("hovering a hidden layer paints no hover overlay", (await hoverOverlayState(null)).count, 0);

// Already-selected layer should not duplicate the selection chrome with a hover outline.
await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["r1"]));
await settle();
await page.hover('[data-layer-row="r1"]');
await settle();
check("hovering an already-selected layer paints no duplicate hover overlay", (await hoverOverlayState(null)).count, 0);

// Non-select tool (e.g. rect tool) should still show layer-panel hover on canvas.
await page.keyboard.press("KeyR");
await settle();
await page.hover('[data-layer-row="r2"]');
await settle();
check("hovering a layer row still highlights on canvas when another tool is active", (await hoverOverlayState("r2")).present, true);
await page.keyboard.press("KeyV");
await settle();

// Moving pointer out of the layer panel clears the hover overlay.
await page.mouse.move(900, 100);
await settle();
check("leaving the layer panel clears the hover overlay", (await hoverOverlayState(null)).count, 0);

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
