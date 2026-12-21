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

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      canvas: { width: 1200, height: 800 },
      children: [
        {
          id: "card",
          type: "frame",
          name: "Card",
          x: 240,
          y: 160,
          width: 400,
          height: 300,
          fills: [{ type: "solid", color: "#F8FAFC" }],
          children: [
            {
              id: "inner",
              type: "rect",
              name: "Inner",
              x: 20,
              y: 20,
              width: 120,
              height: 80,
              fills: [{ type: "solid", color: "#1B72FF" }]
            }
          ]
        }
      ]
    }
  ],
  activePageId: "p1"
};

await page.evaluate((doc) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(doc))), DOC);
await page.waitForTimeout(300);

const element = (id) =>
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
const select = async (id) => {
  await page.evaluate((elId) => window.__FISH_BRIDGE__.selectElement(elId), id);
  await page.waitForTimeout(250);
};
const guideBands = () => page.locator('[data-layout-guides="true"] rect').count();

await select("card");
check("a frame offers the layout guide section", await page.locator("[data-layout-guide-add]").count(), 1);
check("with no guides on a clean frame", await element("card").then((el) => el.layoutGuides ?? []), []);

await page.click("[data-layout-guide-add]");
await page.waitForTimeout(350);
const firstGuide = (await element("card")).layoutGuides ?? [];
check("adding a guide writes one onto the frame", firstGuide.length, 1);
check("as a five-column stretch", [firstGuide[0]?.kind, firstGuide[0]?.count, firstGuide[0]?.align], [
  "columns",
  5,
  "stretch"
]);
check("and the canvas paints its bands", (await guideBands()) > 0, true);
check("the inspector lists it", await page.locator('[data-layout-guide-row="columns"]').count(), 1);

await page.click('[data-layout-guide-summary="columns"]');
await page.waitForTimeout(250);
check("the row opens its popover", await page.locator('[data-layout-guide-popover="columns"]').count(), 1);
const fiveBands = await guideBands();
await page.fill('[data-layout-guide-popover="columns"] input[name="Count"]', "3");
await page.keyboard.press("Enter");
await page.waitForTimeout(350);
check("editing the count writes it back", (await element("card")).layoutGuides[0].count, 3);
check("and the canvas repaints fewer bands", (await guideBands()) < fiveBands, true);

await page.selectOption("[data-layout-guide-kind]", "grid");
await page.waitForTimeout(350);
check("switching the kind keeps one guide", (await element("card")).layoutGuides.length, 1);
check("now a grid at the default cell size", [(await element("card")).layoutGuides[0].kind, (await element("card")).layoutGuides[0].size], [
  "grid",
  8
]);
check("the row follows the new kind", await page.locator('[data-layout-guide-row="grid"]').count(), 1);

await page.click('[data-layout-guide-summary="grid"]');
await page.waitForTimeout(250);
check("closing the popover leaves the row in place", await page.locator('[data-layout-guide-popover="columns"]').count(), 0);

await page.click('[data-layout-guide-eye="grid"]');
await page.waitForTimeout(300);
check("the eye hides the guide without deleting it", (await element("card")).layoutGuides[0].visible, false);
check("and the canvas stops painting it", await guideBands(), 0);

await page.click('[data-layout-guide-eye="grid"]');
await page.waitForTimeout(300);
check("pressing it again brings the bands back", (await guideBands()) > 0, true);

await page.click('[data-layout-guide-remove="grid"]');
await page.waitForTimeout(300);
check("removing the row clears the frame", await element("card").then((el) => el.layoutGuides ?? []), []);
check("and takes the overlay with it", await guideBands(), 0);

await select("inner");
check("a child of a frame offers the constraints widget", await page.locator('[data-constraints-widget="true"]').count(), 1);
check("starting pinned left and top", await element("inner").then((el) => el.constraints ?? null), null);

await page.click('[data-constraints-widget="true"] button[title^="Right ("]');
await page.waitForTimeout(300);
check("pressing the right pin pins it right", (await element("inner")).constraints.horizontal, "right");

await page.click('[data-constraints-widget="true"] button[title^="Bottom ("]');
await page.waitForTimeout(300);
check("and the bottom pin pins it to the bottom", (await element("inner")).constraints.vertical, "bottom");

await page.click('[data-constraints-widget="true"] button[title^="Left ("]');
await page.waitForTimeout(300);
check("switching back to the left pin replaces the right one", (await element("inner")).constraints.horizontal, "left");

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
