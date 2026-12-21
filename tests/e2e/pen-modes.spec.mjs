import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

// Unified Figma-parity Vector Edit tools (Move / Pen / Bend / Paint Bucket).
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

const D = "M 0 0 L 120 0 L 120 90";

const ELEMENTS = [
  { id: "shape", type: "path", name: "Shape", x: 300, y: 300, width: 120, height: 90, d: D, strokes: [{ color: "#FFFFFF", width: 2 }] },
  { id: "far", type: "path", name: "Far", x: 800, y: 500, width: 120, height: 90, d: D, strokes: [{ color: "#FFFFFF", width: 2 }] }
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

const geomOf = (id) =>
  page.evaluate((i) => {
    const e = window.__FISH_BRIDGE__.getDoc().pages.find((p) => p.id === window.__FISH_BRIDGE__.getDoc().activePageId).children.find((c) => c.id === i);
    return e?.network ? JSON.stringify(e.network) : e?.d;
  }, id);
const boxOf = (sel) =>
  page.evaluate((s) => {
    const idMatch = /^\[data-element-id="([^"]+)"\]$/.exec(s);
    if (idMatch) {
      const b = window.__FISH_BRIDGE__.getScreenBox(idMatch[1]);
      if (!b) return null;
      return { cx: b.left + b.width / 2, cy: b.top + b.height / 2, x: b.left, y: b.top, w: b.width, h: b.height };
    }
    const n = document.querySelector(s);
    if (!n) return null;
    const b = n.getBoundingClientRect();
    return { cx: b.x + b.width / 2, cy: b.y + b.height / 2, x: b.x, y: b.y, w: b.width, h: b.height };
  }, sel);

const toolSelector = '[data-ui-panel="right"] button[title="Move (V)"], [data-ui-panel="right"] button[title="Pen (P)"], [data-ui-panel="right"] button[title="Bend (⌘)"], [data-ui-panel="right"] button[title="Paint Bucket (B)"]';
const toolButtons = () => page.evaluate((sel) => document.querySelectorAll(sel).length, toolSelector);
const activePanelTool = () =>
  page.evaluate((sel) => {
    const btns = [...document.querySelectorAll(sel)];
    const active = btns.find((b) => {
      const bg = getComputedStyle(b).backgroundColor;
      return bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
    });
    return active ? active.getAttribute("title") : "none";
  }, toolSelector);
const overlayTool = () =>
  page.evaluate(() => document.querySelector("[data-vector-tool]")?.getAttribute("data-vector-tool") ?? "none");

const clickTool = async (title) => {
  const box = await page.evaluate((t) => {
    const n = document.querySelector(`button[title="${t}"]`);
    if (!n) return null;
    const r = n.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, title);
  if (!box) return false;
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(200);
  return true;
};

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("shape"));
await page.waitForTimeout(300);
check("a selected-but-unedited path shows no vector tool buttons", (await toolButtons()) === 0, String(await toolButtons()));

await page.keyboard.press("Enter");
await page.waitForTimeout(350);
check("entering edit mode reveals the 4 vector tool buttons", (await toolButtons()) === 4, String(await toolButtons()));
check("edit mode starts in Move (V)", (await activePanelTool()) === "Move (V)", await activePanelTool());

check("clicking Pen (P) activates Pen", (await clickTool("Pen (P)")) && (await activePanelTool()) === "Pen (P)", await activePanelTool());
check("clicking Bend (⌘) activates Bend", (await clickTool("Bend (⌘)")) && (await activePanelTool()) === "Bend (⌘)", await activePanelTool());
check("clicking Paint Bucket (B) activates Paint Bucket", (await clickTool("Paint Bucket (B)")) && (await activePanelTool()) === "Paint Bucket (B)", await activePanelTool());
check("clicking Move (V) activates Move", (await clickTool("Move (V)")) && (await activePanelTool()) === "Move (V)", await activePanelTool());

await page.keyboard.press("p");
await page.waitForTimeout(200);
check("P inside edit mode switches to Pen", (await overlayTool()) === "pen", await overlayTool());

// Hover top segment (0,0 -> 120,0) at midpoint and click to split segment cleanly
const shapeBox = await boxOf('[data-element-id="shape"]');
const geomBeforeInsert = await geomOf("shape");
if (shapeBox) {
  await page.mouse.move(shapeBox.cx, shapeBox.y + 1);
  await page.waitForTimeout(200);
  await page.mouse.click(shapeBox.cx, shapeBox.y + 1);
  await page.waitForTimeout(300);
  const geomAfterInsert = await geomOf("shape");
  check("clicking a segment in Pen splits it with a new vertex", geomAfterInsert !== geomBeforeInsert, `${geomBeforeInsert}\n      ${geomAfterInsert}`);

  // Alt-click inserted vertex removes it
  const midAnchor = await boxOf('[data-path-edit] [data-anchor-index="3"]');
  check("inserted anchor appears in overlay", !!midAnchor);
  if (midAnchor) {
    await page.keyboard.down("Alt");
    await page.mouse.click(midAnchor.cx, midAnchor.cy);
    await page.keyboard.up("Alt");
    await page.waitForTimeout(300);
    check("Alt-click drops the anchor in Pen mode", (await boxOf('[data-path-edit] [data-anchor-index="3"]')) === null);
  }
} else {
  check("clicking a segment in Pen splits it with a new vertex", false, "shape not found");
}

await page.keyboard.press("b");
await page.waitForTimeout(200);
check("B switches to Paint Bucket inside edit mode", (await overlayTool()) === "bucket", await overlayTool());

await page.keyboard.press("v");
await page.waitForTimeout(200);
check("V switches back to Move inside edit mode", (await overlayTool()) === "move", await overlayTool());

await page.keyboard.press("Escape");
await page.waitForTimeout(250);
check("leaving edit mode hides the vector tool buttons", (await toolButtons()) === 0, String(await toolButtons()));
check("the unedited far path is untouched", (await geomOf("far")) === D, await geomOf("far"));
check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
