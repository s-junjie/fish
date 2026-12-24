import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";
import { openLeftPanel } from "./_support/open-left-panel.mjs";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) =>
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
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

const rect = (id, name, x, y) => ({
  id,
  type: "rect",
  name,
  x,
  y,
  width: 100,
  height: 60,
  fills: [{ type: "solid", color: "#3B82F6" }]
});

const DOC = [
  {
    id: "header",
    type: "frame",
    name: "Header",
    x: 0,
    y: 0,
    width: 400,
    height: 200,
    children: [
      {
        id: "nav",
        type: "frame",
        name: "Nav",
        x: 0,
        y: 0,
        width: 200,
        height: 60,
        children: [rect("primary_btn", "Primary Button", 0, 0), rect("nav_bg", "Nav Background", 0, 60)]
      },
      rect("divider", "Divider", 0, 120)
    ]
  },
  {
    id: "footer",
    type: "frame",
    name: "Footer",
    x: 0,
    y: 300,
    width: 400,
    height: 120,
    children: [rect("copyright", "Copyright", 0, 0)]
  }
];

const applySetup = async (elements) => {
  await page.evaluate((els) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(els)), { canvas: { ...base.canvas, width: 4000, height: 3000 } });
  }, elements);
  await page.waitForTimeout(250);
};

const rows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-layer-row]")].map((n) => n.getAttribute("data-layer-row")).sort()
  );
const barOpen = () => page.locator('[data-testid="layer-search-bar"]').count();

await applySetup(DOC);
const allRows = await rows();
check("the whole tree is listed before searching", allRows, ["copyright", "divider", "footer", "header", "nav", "nav_bg", "primary_btn"]);
check("no search bar until it is asked for", await barOpen(), 0);

await page.keyboard.press("Meta+f");
await page.waitForTimeout(250);
check("⌘F opens the search bar", await barOpen(), 1);
check(
  "and puts the caret in it",
  await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? null),
  "layer-search-input"
);

await page.fill('[data-testid="layer-search-input"]', "button");
await page.waitForTimeout(220);
check("typing keeps the matches and the ancestors that lead to them", await rows(), ["header", "nav", "primary_btn"]);

await page.fill('[data-testid="layer-search-input"]', "NAV");
await page.waitForTimeout(220);
check("a parent match keeps its own ancestors and its matching children", await rows(), ["header", "nav", "nav_bg"]);

await page.fill('[data-testid="layer-search-input"]', "nothing here");
await page.waitForTimeout(220);
check("a query nothing matches leaves an empty tree", await rows(), []);

await page.fill('[data-testid="layer-search-input"]', "");
await page.waitForTimeout(220);
check("clearing the query brings the tree back", await rows(), allRows);

await page.fill('[data-testid="layer-search-input"]', "footer");
await page.waitForTimeout(180);
await page.keyboard.press("Escape");
await page.waitForTimeout(220);
check("Escape closes the bar", await barOpen(), 0);
check("and drops the filter with it", await rows(), allRows);

await page.keyboard.press("Meta+f");
await page.waitForTimeout(250);
check(
  "reopening starts from an empty query rather than the last one",
  await page.inputValue('[data-testid="layer-search-input"]'),
  ""
);

await page.fill('[data-testid="layer-search-input"]', "copyright");
await page.waitForTimeout(200);
check("a leaf match still shows where it lives", await rows(), ["copyright", "footer"]);
await page.click('[data-testid="layer-search-close"]');
await page.waitForTimeout(220);
check("the close button shuts the bar too", await barOpen(), 0);
check("restoring every row", await rows(), allRows);

await page.keyboard.press("Meta+f");
await page.waitForTimeout(200);
await page.fill('[data-testid="layer-search-input"]', "primary");
await page.waitForTimeout(200);
await page.click('[data-layer-row="primary_btn"]');
await page.waitForTimeout(220);
check(
  "a row is still clickable while the tree is filtered",
  await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds()),
  ["primary_btn"]
);

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
