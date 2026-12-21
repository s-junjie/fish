import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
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

const rect = (id, x) => ({
  id,
  type: "rect",
  name: id,
  x,
  y: 100,
  width: 100,
  height: 50,
  fills: [{ type: "solid", color: "#3B82F6" }]
});

const LOOSE = [rect("a", 100), rect("b", 220), rect("c", 340)];

const applySetup = async (elements) => {
  await page.evaluate((els) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(els)), { canvas: { ...base.canvas, width: 4000, height: 3000 } });
  }, elements);
  await page.waitForTimeout(220);
};

const roots = () => page.evaluate(() => window.__FISH_BRIDGE__.getElements());
const selected = () => page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds());
const menuItems = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-context-item]")].map(
      (n) => `${n.getAttribute("data-context-item")}${n.disabled ? ":off" : ""}`
    )
  );
const selectAll = async (ids) => {
  await page.evaluate((list) => window.__FISH_BRIDGE__.selectElements(list), ids);
  await page.waitForTimeout(180);
};
const openMenu = async () => {
  await page.mouse.click(1180, 760, { button: "right" });
  await page.waitForTimeout(220);
};
const clickItem = async (id) => {
  await page.click(`[data-context-item="${id}"]`);
  await page.waitForTimeout(320);
};
const closeMenu = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
};

await applySetup(LOOSE);
await selectAll(["a", "b"]);
await openMenu();
check("a multi-selection offers both wrap modes", (await menuItems()).filter((id) => id.startsWith("wrap")), [
  "wrapFlex",
  "wrapGrid"
]);
await closeMenu();

await selectAll(["a"]);
await openMenu();
check("a single layer is not offered a wrap", (await menuItems()).some((id) => id.startsWith("wrap")), false);
await closeMenu();

await selectAll(["a", "b"]);
await openMenu();
await clickItem("wrapFlex");
const stacked = await roots();
check("wrapping leaves the container plus the layer that was not selected", stacked.length, 2);
check("in the slot the first wrapped layer had", [stacked[0]?.name, stacked[1]?.id], ["Stack", "c"]);
check("it is a frame named for what it is", [stacked[0]?.type, stacked[0]?.name], ["frame", "Stack"]);
check("with a column layout", [stacked[0]?.display, stacked[0]?.["flex-direction"]], ["flex", "column"]);
check("a gap read from the spacing the layers already had", stacked[0]?.gap, 20);
check("padding around them", stacked[0]?.padding, 24);
check("sized by its content", [stacked[0]?.sizing?.width, stacked[0]?.sizing?.height], ["fit-content", "fit-content"]);
check("and no paint of its own", stacked[0]?.fills ?? [], []);
check("the two layers are inside, in reading order", (stacked[0]?.children || []).map((c) => c.id), ["a", "b"]);
check("rebased into the container", (stacked[0]?.children || []).map((c) => c.x), [24, 24]);
check("and it is what stays selected", await selected(), [stacked[0]?.id]);

await page.keyboard.press("Meta+z");
await page.waitForTimeout(350);
const undone = await roots();
check("one undo puts the loose layers back", undone.map((e) => e.id), ["a", "b", "c"]);

await applySetup(LOOSE);
await selectAll(["a", "b", "c"]);
await openMenu();
await clickItem("wrapGrid");
const gridded = await roots();
check("wrapping three layers in a grid makes one container", gridded.length, 1);
check("named as a grid", gridded[0]?.name, "Grid");
check("two columns", [gridded[0]?.display, gridded[0]?.["grid-template-columns"]], ["grid", 2]);
check("ordered by reading order", (gridded[0]?.children || []).map((c) => c.id), ["a", "b", "c"]);
check(
  "laid out two per row",
  (gridded[0]?.children || []).map((c) => [c.x, c.y]),
  [
    [24, 24],
    [140, 24],
    [24, 90]
  ]
);

await applySetup([
  ...LOOSE,
  { id: "box", type: "frame", name: "Box", x: 600, y: 300, width: 300, height: 200, children: [rect("inner_a", 620), rect("inner_b", 740)] }
]);
await selectAll(["box", "inner_a"]);
await openMenu();
check(
  "a parent and its child are one layer on the outside, so wrapping is offered but off",
  (await menuItems()).filter((id) => id.startsWith("wrap")),
  ["wrapFlex:off", "wrapGrid:off"]
);
await closeMenu();
const nested = await roots();
check("and the document is left alone", nested.map((e) => e.id), ["a", "b", "c", "box"]);
check(
  "with the frame keeping both of its children",
  (nested.find((e) => e.id === "box")?.children || []).map((c) => c.id),
  ["inner_a", "inner_b"]
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
