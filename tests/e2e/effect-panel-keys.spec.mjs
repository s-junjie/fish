import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

// The effect panel's dismissal contract matches the colour panel's:
//   1. Escape / Enter close the panel and keep the layer selected
//   2. Enter inside a field commits the value and keeps the panel open
//   3. a pan-mode press leaves the panel open
//   4. a nested colour panel closes first, then the effect panel
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

const EFFECT = {
  type: "drop-shadow",
  color: "#00000080",
  offset: { x: 0, y: 4 },
  blur: 8,
  enabled: true
};

const ELEMENTS = [
  {
    id: "p_card",
    type: "rect",
    name: "Shadow Rect",
    x: 200,
    y: 200,
    width: 240,
    height: 160,
    fills: [{ type: "solid", color: "#3B82F6" }],
    effects: [EFFECT]
  }
];

const results = [];
const check = (name, ok, detail = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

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
await page.evaluate((elements) => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements(JSON.parse(JSON.stringify(elements)), { canvas: { ...base.canvas, width: 2000, height: 1400 } });
}, ELEMENTS);
await page.waitForTimeout(700);

const panels = () => page.locator("[data-effect-panel]").count();
const colorPanels = () => page.locator("[data-color-panel]").count();
const selection = () => page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds().length);
const openPanel = async () => {
  const row = page.locator('[data-ui-panel="right"] [data-effect-row="0"]');
  if ((await row.count()) === 0) return false;
  await row.click();
  await page.waitForTimeout(250);
  return true;
};

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("p_card"));
await page.waitForTimeout(250);
check("the effect row is reachable", await openPanel());
check("the effect panel is open", (await panels()) === 1, `panels=${await panels()}`);

await page.keyboard.press("Enter");
await page.waitForTimeout(250);
check("Enter closes the panel", (await panels()) === 0, `panels=${await panels()}`);
check("and leaves the layer selected", (await selection()) === 1);

check("the panel reopens", await openPanel());
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
check("Escape closes the panel", (await panels()) === 0, `panels=${await panels()}`);
check("and leaves the layer selected", (await selection()) === 1);

check("the panel reopens for a field edit", await openPanel());
const blurField = page.locator('[data-effect-panel] [data-scrub-field="B"]');
check("the blur field is focusable", (await blurField.count()) === 1);
await blurField.click();
await blurField.fill("16");
await page.keyboard.press("Enter");
await page.waitForTimeout(250);
check("Enter in a field keeps the panel open", (await panels()) === 1, `panels=${await panels()}`);
const blurAfter = await page.evaluate(() => {
  const doc = window.__FISH_BRIDGE__.getDoc();
  const pageDoc = doc.pages.find((p) => p.id === doc.activePageId);
  return pageDoc.children.find((e) => e.id === "p_card").effects[0].blur;
});
check("and commits the typed value", Math.abs(blurAfter - 16) < 0.01, `blur=${blurAfter}`);

const canvasSpot = await page.evaluate(() => {
  const boxes = [...document.querySelectorAll('[data-ui-panel]')].map((n) => n.getBoundingClientRect());
  const left = Math.max(0, ...boxes.filter((b) => b.left < 100).map((b) => b.right));
  const right = Math.min(window.innerWidth, ...boxes.filter((b) => b.right > window.innerWidth - 100).map((b) => b.left));
  return { x: Math.round((left + right) / 2), y: Math.round(window.innerHeight * 0.72) };
});
await page.keyboard.down("Space");
await page.mouse.move(canvasSpot.x, canvasSpot.y);
await page.mouse.down();
await page.mouse.move(canvasSpot.x + 60, canvasSpot.y + 40, { steps: 6 });
await page.mouse.up();
await page.keyboard.up("Space");
await page.waitForTimeout(300);
check("a pan press leaves the panel open", (await panels()) === 1, `panels=${await panels()}`);
check("and leaves the layer selected", (await selection()) === 1);

await page.locator('[data-effect-panel] [data-paint-swatch="color-field"]').click();
await page.waitForTimeout(250);
check("a nested colour panel opens above it", (await colorPanels()) === 1 && (await panels()) === 1);
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
check("Escape closes only the colour panel first", (await colorPanels()) === 0 && (await panels()) === 1, `color=${await colorPanels()} effect=${await panels()}`);
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
check("the next Escape closes the effect panel", (await panels()) === 0 && (await colorPanels()) === 0);
check("selection survives both closes", (await selection()) === 1);
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
