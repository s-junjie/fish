import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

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
await page.evaluate(() => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements(
    [
      {
        id: "m1",
        type: "rect",
        name: "Small",
        x: 40,
        y: 40,
        width: 120,
        height: 80,
        fills: [{ type: "solid", color: "#3E63DD" }]
      },
      {
        id: "m2",
        type: "rect",
        name: "Large",
        x: 260,
        y: 40,
        width: 260,
        height: 160,
        fills: [{ type: "solid", color: "#DD633E" }]
      }
    ],
    { canvas: { ...base.canvas, width: 1920, height: 1080 } }
  );
  bridge.selectElements(["m1", "m2"]);
});
await page.waitForTimeout(600);

const W = '[data-ui-panel="right"] [data-scrub-field="W"]';
const H = '[data-ui-panel="right"] [data-scrub-field="H"]';

const elements = () =>
  page.evaluate(() => Object.fromEntries(window.__FISH_BRIDGE__.getElements().map((e) => [e.id, e])));

const beforeW = await page.getAttribute(W, "placeholder");
const beforeH = await page.getAttribute(H, "placeholder");
const beforeWValue = await page.inputValue(W);
check("W says the widths differ", beforeW === "Mixed", `placeholder "${beforeW}"`);
check("H says the heights differ", beforeH === "Mixed", `placeholder "${beforeH}"`);
check("a mixed field starts empty", beforeWValue === "", `field reads "${beforeWValue}"`);

await page.fill(W, "150");
const typed = await page.inputValue(W);
check("a mixed field keeps what was typed", typed === "150", `field reads "${typed}"`);

await page.press(W, "Enter");
await page.waitForTimeout(400);

const after = await elements();
check("typing a width sets every selected layer to it", after.m1?.width === 150 && after.m2?.width === 150,
  `m1 ${after.m1?.width}, m2 ${after.m2?.width}`);
check("and leaves the other axis alone", after.m1?.height === 80 && after.m2?.height === 160,
  `m1 ${after.m1?.height}, m2 ${after.m2?.height}`);
const shownW = await page.inputValue(W);
check("the field now shows the shared width", shownW === "150", `field reads "${shownW}"`);
const stillH = await page.getAttribute(H, "placeholder");
check("the axis nobody typed into is still mixed", stillH === "Mixed", `placeholder "${stillH}"`);

console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
if (errors.length) console.log(`pageErrors:\n  ${errors.join("\n  ")}`);
await browser.close();
process.exit(results.every(Boolean) && errors.length === 0 ? 0 : 1);
