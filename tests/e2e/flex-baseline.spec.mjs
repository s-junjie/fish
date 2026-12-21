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

const ALIGN = '[data-ui-panel="right"] [data-stack-align]';
const OPTION = (v) => `[data-align-option="${v}"]`;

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

const seed = (direction) =>
  page.evaluate((dir) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(
      [
        {
          id: "row",
          type: "frame",
          name: "Row",
          x: 60,
          y: 60,
          width: 400,
          height: 200,
          display: "flex",
          "flex-direction": dir,
          gap: 8,
          "align-items": "start",
          fills: [{ type: "solid", color: "#ffffff" }],
          children: [
            {
              id: "small",
              type: "text",
              name: "Small",
              x: 0,
              y: 0,
              width: 10,
              height: 10,
              content: "Hg",
              style: { fontFamily: "Inter", fontSize: 12, color: "#111111" },
              sizing: { width: "fit-content", height: "fit-content" }
            },
            {
              id: "big",
              type: "text",
              name: "Big",
              x: 0,
              y: 0,
              width: 10,
              height: 10,
              content: "Hg",
              style: { fontFamily: "Inter", fontSize: 32, color: "#111111" },
              sizing: { width: "fit-content", height: "fit-content" }
            }
          ]
        }
      ],
      { canvas: { ...base.canvas, width: 1600, height: 900 } }
    );
    bridge.selectElement("row");
  }, direction);

const row = () =>
  page.evaluate(() => {
    const f = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "row");
    const kids = Object.fromEntries((f.children || []).map((c) => [c.id, { y: c.y, h: c.height, x: c.x }]));
    return { align: f["align-items"], kids, width: f.width, height: f.height };
  });

await seed("row");
await page.waitForTimeout(500);

const before = await row();
check("a start row lines the tops up", Math.abs(before.kids.small.y - before.kids.big.y) < 0.5,
  `small ${before.kids.small.y}, big ${before.kids.big.y}`);

await page.click(ALIGN);
await page.waitForTimeout(200);
const offered = await page.locator(OPTION("baseline")).count();
check("the align menu offers Baseline", offered === 1, `found ${offered}`);

await page.click(OPTION("baseline"));
await page.waitForTimeout(500);

const after = await row();
check("choosing it stores the value", after.align === "baseline", `align-items "${after.align}"`);
check("the smaller text drops to share the baseline", after.kids.small.y > after.kids.big.y + 2,
  `small ${after.kids.small.y}, big ${after.kids.big.y}`);
check("neither text is stretched to the row height", after.kids.small.h < 40 && after.kids.big.h < 80,
  `small ${after.kids.small.h}, big ${after.kids.big.h}`);

await seed("column");
await page.waitForTimeout(500);
await page.click(ALIGN);
await page.waitForTimeout(200);
const columnOffered = await page.locator(OPTION("baseline")).count();
check("a column does not offer a value it cannot honour", columnOffered === 0, `found ${columnOffered}`);

console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
if (errors.length) console.log(`pageErrors:\n  ${errors.join("\n  ")}`);
await browser.close();
process.exit(results.every(Boolean) && errors.length === 0 ? 0 : 1);
