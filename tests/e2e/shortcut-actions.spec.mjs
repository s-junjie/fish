import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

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

const rect = (id, x, y, w, h, extra = {}) => ({
  id,
  type: "rect",
  name: id,
  x,
  y,
  width: w,
  height: h,
  fills: [{ type: "solid", color: "#3B82F6" }],
  ...extra
});

const applySetup = async (elements) => {
  await page.evaluate((els) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(els)), { canvas: { ...base.canvas, width: 4000, height: 3000 } });
  }, elements);
  await page.waitForTimeout(180);
};

const roots = () => page.evaluate(() => window.__FISH_BRIDGE__.getElements());
const findIn = (id) =>
  page.evaluate((elId) => {
    const find = (list) => {
      for (const el of list) {
        if (el.id === elId) return el;
        const hit = find(el.children || []);
        if (hit) return hit;
      }
      return null;
    };
    return find(window.__FISH_BRIDGE__.getElements());
  }, id);

const selected = () => page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds());
const select = async (ids) => {
  await page.evaluate((list) => {
    if (list.length === 1) window.__FISH_BRIDGE__.selectElement(list[0]);
    else window.__FISH_BRIDGE__.selectElements(list);
  }, ids);
  await page.waitForTimeout(150);
};
const press = async (key, wait = 220) => {
  await page.keyboard.press(key);
  await page.waitForTimeout(wait);
};
const clearSelection = async () => {
  await press("Escape");
  await press("Escape");
};

const boxOf = (selector) =>
  page.evaluate((s) => {
    const n = document.querySelector(s);
    if (!n) return null;
    const b = n.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }, selector);

const pointAt = async (wx, wy) => {
  const box = await page.evaluate(() => {
    const b = window.__FISH_BRIDGE__.getScreenBox("a");
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  });
  const scale = box.w / 100;
  return { x: box.x + (wx - 100) * scale, y: box.y + (wy - 100) * scale };
};

const dragWorld = async (from, to) => {
  const a = await pointAt(from[0], from[1]);
  const b = await pointAt(to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(260);
};

const TWO_RECTS = [rect("a", 100, 100, 100, 80), rect("b", 300, 100, 100, 80)];

await applySetup(TWO_RECTS);
await clearSelection();
await select(["a", "b"]);
await press("Meta+g");
const grouped = await roots();
check("⌘G leaves one root where two layers were", grouped.length, 1);
check("that root is a frame", grouped[0]?.type, "frame");
check("named the way a group is named", grouped[0]?.name, "Frame");
check("holding exactly the layers that were selected", (grouped[0]?.children || []).map((c) => c.id), ["a", "b"]);
check("sized to the selection's box", [grouped[0]?.x, grouped[0]?.y, grouped[0]?.width, grouped[0]?.height], [100, 100, 300, 80]);
check("and selected, so the next key acts on the group", await selected(), [grouped[0]?.id]);

await press("Meta+Shift+g");
const ungrouped = await roots();
check("⇧⌘G puts the layers back on the page", ungrouped.map((e) => e.id), ["a", "b"]);
check("and selects what it released", (await selected()).sort(), ["a", "b"]);

await applySetup(TWO_RECTS);
await clearSelection();
await select(["a", "b"]);
await press("Meta+Alt+g");
const asFrame = await roots();
check("⌥⌘G also wraps once", asFrame.length, 1);
check("but as a frame, so it clips", asFrame[0]?.overflow, "hidden");
check("and paints a surface", asFrame[0]?.fills?.[0]?.color, "#FFFFFF");

await applySetup([
  rect("a", 100, 100, 100, 80),
  {
    id: "comp1",
    type: "component",
    name: "Chip",
    x: 700,
    y: 100,
    width: 160,
    height: 80,
    fills: [{ type: "solid", color: "#111827" }],
    children: [rect("comp1_label", 16, 16, 100, 40)]
  },
  { id: "inst1", type: "instance", name: "Chip", componentId: "comp1", x: 100, y: 400, width: 160, height: 80 }
]);
await clearSelection();
await select(["inst1"]);
await press("Meta+Alt+b");
const detached = await findIn("inst1");
check("⌥⌘B turns the instance into a frame", detached?.type, "frame");
check("keeping its id, so anything pointing at it still does", detached?.id, "inst1");
check("with real children rather than projections", (detached?.children || []).map((c) => c.__instanceId ?? null), [null]);
check("the master is left where it was", Boolean(await findIn("comp1")), true);

await applySetup(TWO_RECTS);
await clearSelection();
await select(["a"]);
await press("5");
check("a digit sets the selection's opacity", (await findIn("a"))?.opacity, 0.5);
await press("0");
check("and 0 means opaque, not invisible", (await findIn("a"))?.opacity, 1);

await applySetup(TWO_RECTS);
await clearSelection();
await press("Meta+a");
check("the canvas is ready for a tool", (await selected()).length, 2);
await press("Escape");
await press("r");
await dragWorld([600, 400], [700, 460]);
const drawnRect = (await roots()).find((e) => e.id !== "a" && e.id !== "b");
check("R draws a rectangle", drawnRect?.type, "rect");
check("at the size the drag covered", [Math.round(drawnRect?.width ?? 0), Math.round(drawnRect?.height ?? 0)], [100, 60]);

await press("o");
await dragWorld([600, 700], [700, 760]);
const drawnEllipse = (await roots()).find((e) => e.id !== "a" && e.id !== "b" && e.id !== drawnRect?.id);
check("O draws an ellipse", drawnEllipse?.type, "ellipse");

await press("h");
check("H arms the hand", await page.getAttribute("[data-nav-icon]", "data-nav-icon"), "hand");
await press("v");
check("V comes back to the arrow", await page.getAttribute("[data-nav-icon]", "data-nav-icon"), "select");

await applySetup(TWO_RECTS);
await clearSelection();
await select(["a", "b"]);
await press("s");
const afterS = (await roots()).map((e) => e.id);
check("S does not touch the document", afterS, ["a", "b"]);
const frameSlotActive = await page.evaluate(() => {
  const slot = document.querySelector('[data-tool="frame"]');
  return slot ? slot.className.includes("bg-brand") : false;
});
check("because S is the section tool", frameSlotActive, true);

await applySetup(TWO_RECTS);
await clearSelection();
await select(["a"]);
await press("F2");
check("F2 opens the layer's name field", await page.locator('[data-layer-rename="a"]').count(), 1);
await page.fill('[data-layer-rename="a"]', "Hero Card");
await press("Enter");
check("and commits the new name", (await findIn("a"))?.name, "Hero Card");

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
