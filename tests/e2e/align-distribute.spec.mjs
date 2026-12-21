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
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

await page.evaluate(() => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  const rect = (id, x, y) => ({
    id,
    type: "rect",
    name: id,
    x,
    y,
    width: 80,
    height: 80,
    fills: [{ type: "solid", color: "#445566" }]
  });
  bridge.setElements(
    [
      rect("h1", 400, 400),
      rect("h2", 500, 400),
      rect("h3", 720, 400),
      rect("v1", 1200, 300),
      rect("v2", 1200, 400),
      rect("v3", 1200, 620),
      rect("t1", 400, 800),
      rect("t2", 500, 800),
      rect("t3", 720, 800),
      rect("e1", 400, 1050),
      rect("e2", 500, 1050),
      rect("e3", 600, 1050)
    ],
    { canvas: { ...base.canvas, width: 4000, height: 3000 } }
  );
});
await settle();

const select = async (ids) => {
  await page.evaluate((list) => window.__FISH_BRIDGE__.selectElements(list), ids);
  await settle();
};
const undo = async () => {
  await page.evaluate(() => window.__FISH_BRIDGE__.undo());
  await settle();
};
const positions = (ids) =>
  page.evaluate((list) => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const pageEls = (doc.pages.find((p) => p.id === doc.activePageId) || doc).children;
    return list.map((id) => {
      const el = pageEls.find((item) => item.id === id);
      return { x: el.x, y: el.y };
    });
  }, ids);
const gaps = async (ids, axis) => {
  const items = await positions(ids);
  const along = (p) => p[axis];
  return items.slice(1).map((p, i) => along(p) - along(items[i]) - 80);
};
const openMenu = async () => {
  await page.click('[data-align-more="true"]');
  await settle();
};
const menu = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-align-command]")].map((n) => ({
      id: n.dataset.alignCommand,
      label: n.textContent,
      disabled: n.disabled
    }))
  );

await select(["h1", "h2", "h3"]);
const rowButtons = await page.evaluate(
  () => document.querySelectorAll('[data-align-row="true"] button').length
);
check("the six align cells are untouched", rowButtons === 6, `${rowButtons}`);
check("a separate more trigger sits beside them", (await page.locator('[data-align-more="true"]').count()) === 1);

await openMenu();
const items = await menu();
check(
  "the menu offers the three Figma spacing commands",
  items.map((item) => item.id).join(",") ===
    "tidyUp,distributeVerticalSpacing,distributeHorizontalSpacing",
  JSON.stringify(items.map((item) => item.id))
);
check(
  "each row shows its shortcut hint",
  items.every((item, i) => item.label.includes(["⌃⌥T", "⌃⌥V", "⌃⌥H"][i])),
  JSON.stringify(items.map((item) => item.label))
);
check("all three are live for a three-layer selection", items.every((item) => !item.disabled));

await page.click('[data-align-command="distributeHorizontalSpacing"]');
await settle();
check("the menu closes after a command", (await page.locator("[data-align-command]").count()) === 0);
check("horizontal distribute evens the x gaps", JSON.stringify(await gaps(["h1", "h2", "h3"], "x")) === "[80,80]", JSON.stringify(await positions(["h1", "h2", "h3"])));
await undo();
check("one undo restores the x gaps", JSON.stringify(await gaps(["h1", "h2", "h3"], "x")) === "[20,140]");

await select(["v1", "v2", "v3"]);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+Alt+v");
await settle();
check("Ctrl+Alt+V distributes vertical spacing", JSON.stringify(await gaps(["v1", "v2", "v3"], "y")) === "[80,80]", JSON.stringify(await positions(["v1", "v2", "v3"])));
await undo();

await select(["t1", "t2", "t3"]);
await openMenu();
check("tidy up is offered on a ragged row", !(await menu())[0].disabled);
await page.click('[data-align-command="tidyUp"]');
await settle();
check("tidy up evens the row in one step", JSON.stringify(await gaps(["t1", "t2", "t3"], "x")) === "[80,80]");
await undo();
check("one undo restores the ragged row", JSON.stringify(await gaps(["t1", "t2", "t3"], "x")) === "[20,140]");

await select(["e1", "e2", "e3"]);
await openMenu();
check("tidy up stands down on an already even row", (await menu())[0].disabled);
await page.keyboard.press("Escape");
await settle();

await select(["h1", "h2"]);
await openMenu();
const two = await menu();
check("distribute needs three layers", two[1].disabled && two[2].disabled, JSON.stringify(two));

await select(["h1", "h2", "h3"]);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+Alt+h");
await settle();
check("Ctrl+Alt+H distributes horizontal spacing", JSON.stringify(await gaps(["h1", "h2", "h3"], "x")) === "[80,80]");
await undo();

await select(["t1", "t2", "t3"]);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press("Control+Alt+t");
await settle();
check("Ctrl+Alt+T tidies the selection", JSON.stringify(await gaps(["t1", "t2", "t3"], "x")) === "[80,80]");

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${r.detail ?? ""}`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
