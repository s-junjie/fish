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

const rect = (id, x, y) => ({
  id,
  type: "rect",
  name: id,
  x,
  y,
  width: 100,
  height: 60,
  fills: [{ type: "solid", color: "#3B82F6" }]
});

const docWith = (pages) => ({
  version: "0.1",
  canvas: { width: 1200, height: 800 },
  pages,
  activePageId: pages[0].id
});

const applyDoc = async (doc) => {
  await page.evaluate((d) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(d))), doc);
  await page.waitForTimeout(220);
};

const pageRows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-page-id]")].map((n) => ({
      id: n.getAttribute("data-page-id"),
      name: n.innerText.trim()
    }))
  );
const state = () =>
  page.evaluate(() => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const active = doc.pages.find((p) => p.id === doc.activePageId);
    return {
      activePageId: doc.activePageId,
      pageCount: doc.pages.length,
      activeChildren: (active?.children || []).map((c) => c.id),
      names: doc.pages.map((p) => p.name)
    };
  });
const menuItems = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-context-item]")].map(
      (n) => `${n.getAttribute("data-context-item")}${n.disabled ? ":off" : ""}`
    )
  );
const openPageMenu = async (pageId) => {
  await page.locator(`[data-page-id="${pageId}"]`).click({ button: "right" });
  await page.waitForTimeout(180);
};
const clickItem = async (id) => {
  await page.click(`[data-context-item="${id}"]`);
  await page.waitForTimeout(250);
};

const TWO_PAGES = docWith([
  { id: "p1", name: "Home", canvas: { width: 1200, height: 800 }, children: [rect("h1", 100, 100)] },
  { id: "p2", name: "About", canvas: { width: 1200, height: 800 }, children: [rect("a1", 200, 100)] }
]);

await applyDoc(TWO_PAGES);
check("the rail lists one row per page", (await pageRows()).map((r) => r.name), ["Home", "About"]);
check("the first page is the active one", (await state()).activePageId, "p1");

await page.click('[data-pages-section] button[title="Add page"]');
await page.waitForTimeout(250);
const added = await state();
check("the plus adds a page", added.pageCount, 3);
check("named after its position", added.names, ["Home", "About", "Page 3"]);
check("and switched to, so it can be drawn on", added.activePageId, (await pageRows())[2].id);
check("empty, because a new page starts blank", added.activeChildren, []);
check(
  "with its own row, marked as the current one",
  await page.locator(`[data-page-selected-bar="${added.activePageId}"]`).count(),
  1
);

await openPageMenu("p1");
check("a page menu offers duplicate and delete", (await menuItems()).filter((id) => id.includes("page")), [
  "rename-page",
  "duplicate-page",
  "delete-page"
]);
await clickItem("duplicate-page");
const duplicated = await state();
check("duplicate inserts one more page", duplicated.pageCount, 4);
check("right after the page it copies", duplicated.names, ["Home", "Home Copy", "About", "Page 3"]);
check("and makes the copy active", duplicated.names[1] === "Home Copy" && duplicated.activePageId === (await pageRows())[1].id, true);
const copyChildren = await page.evaluate(() => {
  const doc = window.__FISH_BRIDGE__.getDoc();
  const copy = doc.pages.find((p) => p.name === "Home Copy");
  const source = doc.pages.find((p) => p.name === "Home");
  return {
    copyType: copy.children[0]?.type,
    copyName: copy.children[0]?.name,
    sourceId: source.children[0]?.id,
    copyId: copy.children[0]?.id
  };
});
check("the copy carries the same layer", [copyChildren.copyType, copyChildren.copyName], ["rect", "h1"]);
check("under a new id, so the two pages never share a layer", copyChildren.copyId === copyChildren.sourceId, false);

const copyPageId = (await pageRows())[1].id;
await openPageMenu(copyPageId);
await clickItem("delete-page");
const afterDelete = await state();
check("delete removes the page", afterDelete.pageCount, 3);
check("and the copy is gone", afterDelete.names.includes("Home Copy"), false);
check("deleting the active page moves to the first one left", afterDelete.activePageId, "p1");
check("the pages band agrees", (await pageRows()).length, 3);

await applyDoc(
  docWith([{ id: "only", name: "Only", canvas: { width: 1200, height: 800 }, children: [rect("solo", 100, 100)] }])
);
await openPageMenu("only");
const onlyMenu = await menuItems();
check("the only page is offered a delete it cannot take", onlyMenu.includes("delete-page:off"), true);
check("with the reason on the row", await page.getAttribute('[data-context-item="delete-page"]', "title"), "Cannot delete the only page");
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
check("and the document keeps it", (await state()).pageCount, 1);

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
