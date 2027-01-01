import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await page.waitForSelector('[data-contextual-toggle="true"]');
await page.evaluate(() => {
  const t = document.querySelector('[data-contextual-toggle="true"]');
  if (t.getAttribute("aria-pressed") !== "true") t.click();
});

const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const elOf = (id) =>
  page.evaluate((elId) => {
    const find = (nodes) => {
      for (const n of nodes || []) {
        if (n.id === elId) return n;
        const hit = find(n.children);
        if (hit) return hit;
      }
      return null;
    };
    const doc = window.__FISH_BRIDGE__.getDoc();
    const page = doc.pages.find((p) => p.id === doc.activePageId) ?? doc.pages[0];
    return find(page?.children);
  }, id);

const seedDoc = () =>
page.evaluate(() => {
  const b = window.__FISH_BRIDGE__;
  const base = b.getDoc();
  b.setElements(
    [
      {
        id: "STACK",
        type: "frame",
        name: "Stack",
        x: 240,
        y: 180,
        width: 320,
        height: 220,
        display: "flex",
        "flex-direction": "row",
        gap: 12,
        padding: 16,
        fills: [{ type: "solid", color: "#EEEEEE" }],
        children: [
          { id: "CHILD", type: "rect", name: "Child", x: 16, y: 16, width: 80, height: 80, fills: [{ type: "solid", color: "#444444" }] }
        ]
      },
      {
        id: "LABEL",
        type: "text",
        name: "Label",
        x: 240,
        y: 460,
        width: 140,
        height: 40,
        content: "Hello",
        fills: [{ type: "solid", color: "#222222" }]
      },
      {
        id: "PARENT",
        type: "frame",
        name: "Parent",
        x: 680,
        y: 180,
        width: 400,
        height: 300,
        display: "flex",
        "flex-direction": "column",
        gap: 16,
        padding: 20,
        fills: [{ type: "solid", color: "#F4F4F4" }],
        children: [
          { id: "TARGET", type: "rect", name: "Target", x: 20, y: 20, width: 120, height: 60, fills: [{ type: "solid", color: "#888888" }] }
        ]
      }
    ],
    { canvas: { ...base.canvas, width: 1200, height: 800 } }
  );
});
await seedDoc();
await settle();

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["STACK"]));
await settle();

check(
  "HUD exposes layout controls for a stack frame",
  (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-justify="true"]').count()) === 1 &&
    (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-spacing="padding"]').count()) === 1
);
check(
  "HUD exposes the size-mode trigger on W and H",
  (await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="width"]').count()) === 1 &&
    (await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="height"]').count()) === 1
);

await page.locator('[data-contextual-card="true"] [data-stack-layout-mode="grid"]').click();
await settle();
{
  const frame = await elOf("STACK");
  check("HUD switches frame layout to grid", frame?.display === "grid", `display=${frame?.display}`);
}

await page.locator('[data-contextual-card="true"] [data-stack-layout-mode="vertical"]').click();
await settle();
{
  const frame = await elOf("STACK");
  check("HUD switches frame layout to vertical stack", frame?.display === "flex" && frame?.["flex-direction"] === "column", `display=${frame?.display} dir=${frame?.["flex-direction"]}`);
}

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["TARGET"]));
await settle();
check(
  "HUD exposes child placement for a child of a stack",
  (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-align-self="true"]').count()) === 1
);

await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="width"]').click();
await settle();
await page.locator('[data-size-mode="fill"]').click();
await settle();
{
  const target = await elOf("TARGET");
  const disabled = await page.locator('[data-contextual-card="true"] [data-scrub-field="W"]').isDisabled();
  check("HUD sets width to Fill", target?.sizing?.width === "fill", `sizing.width=${target?.sizing?.width}`);
  check("Fill locks the numeric width field", disabled);
}

await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="width"]').click();
await settle();
await page.locator('[data-size-mode="fixed"]').click();
await settle();
{
  const target = await elOf("TARGET");
  check("HUD restores width to Fixed", target?.sizing?.width === "fixed", `sizing.width=${target?.sizing?.width}`);
}

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["STACK"]));
await settle();
await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="width"]').click();
await settle();
await page.locator('[data-size-mode="fit-content"]').click();
await settle();
{
  const frame = await elOf("STACK");
  check("HUD sets frame width to Fit Content", frame?.sizing?.width === "fit-content", `sizing.width=${frame?.sizing?.width}`);
}

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["LABEL"]));
await settle();
check(
  "text selection exposes W/H and size modes",
  (await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="width"]').count()) === 1 &&
    (await page.locator('[data-contextual-card="true"] [data-contextual-size-mode="height"]').count()) === 1 &&
    (await page.locator('[data-contextual-card="true"] [data-scrub-field="W"]').isVisible())
);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["STACK"]));
await settle();
const toggle = page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] button[aria-expanded]').first();
const beforeFold = await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"]').boundingBox();
await toggle.click();
await page.waitForTimeout(60);
const midFold = await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"]').boundingBox();
check(
  "collapsing the layout section animates its height",
  beforeFold && midFold && midFold.height < beforeFold.height && midFold.height > 0,
  `before=${Math.round(beforeFold?.height ?? 0)} mid=${Math.round(midFold?.height ?? 0)}`
);
await page.waitForTimeout(180);
check(
  "collapsed layout persists on the element",
  (await toggle.getAttribute("aria-expanded")) === "false" &&
    (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-justify="true"]').count()) === 0
);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["PARENT"]));
await settle();
check(
  "collapsed layout persists across selections",
  (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-justify="true"]').count()) === 0
);
await page.reload();
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await settle();
await page.evaluate(() => {
  const t = document.querySelector('[data-contextual-toggle="true"]');
  if (t && t.getAttribute("aria-pressed") !== "true") t.click();
});
await seedDoc();
await settle();
await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["STACK"]));
await settle();
check(
  "collapsed layout persists across reloads",
  (await page.locator('[data-contextual-card="true"] [data-contextual-layout="true"] [data-stack-justify="true"]').count()) === 0
);

await page.waitForTimeout(350);
const cardBox = await page.locator('[data-contextual-card="true"]').boundingBox();
check("HUD keeps its compact width", cardBox && Math.round(cardBox.width) === 232, JSON.stringify(cardBox?.width));
check(
  "HUD stays inside the viewport",
  cardBox && cardBox.x >= 0 && cardBox.y >= 0 && cardBox.x + cardBox.width <= 1500 && cardBox.y + cardBox.height <= 950,
  JSON.stringify(cardBox)
);

check("no page errors", errors.length === 0, errors.join(" | "));

await browser.close();

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "PASS " : "FAIL "} ${r.name}${r.detail ? ` (${r.detail})` : ""}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length > 0) process.exit(1);
