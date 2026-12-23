import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const pageErrors = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok });
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("pageerror", (e) => pageErrors.push(String(e)));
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

const PATH_ID = "tp_path";
const TEXT_ID = "tp_text";

await page.evaluate(([pathId, textId]) => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements([
      {
        id: pathId,
        type: "path",
        name: "Arc",
        x: 120,
        y: 200,
        width: 400,
        height: 220,
        d: "M 20 200 C 120 20, 300 20, 400 200",
        strokes: [{ color: "#888888", width: 2 }]
      },
      {
        id: textId,
        type: "text",
        name: "Text on Arc",
        x: -8000,
        y: -8000,
        width: 10,
        height: 10,
        content: "Text on Path",
        fills: [{ type: "solid", color: "#FFFFFF" }],
        style: { fontSize: 24, fontFamily: "Inter, sans-serif", fontWeight: 400, color: "#FFFFFF" },
        onPath: { pathId, startOffset: 0 }
      }
    ], { canvas: { ...base.canvas, width: 1920, height: 1080 } });
}, [PATH_ID, TEXT_ID]);

const readText = () =>
  page.evaluate((textId) => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    const el = doc.pages.find((p) => p.id === doc.activePageId).children.find((e) => e.id === textId);
    return JSON.parse(JSON.stringify(el));
  }, TEXT_ID);

const screenBoxOf = (id) =>
  page.evaluate((elId) => window.__FISH_BRIDGE__.getScreenBox(elId), id);

// --- 1. bbox write-back ----------------------------------------------------
const converged = await page.waitForFunction((textId) => {
  const doc = window.__FISH_BRIDGE__.getDoc();
  const el = doc.pages.find((p) => p.id === doc.activePageId).children.find((e) => e.id === textId);
  return !!el && el.x > -8000 && el.y > -8000 && el.width > 40 && el.height > 15;
}, TEXT_ID, { timeout: 5000 }).then(() => true).catch(() => false);
const stored = await readText();
check("bbox write-back converges to painted glyph box", converged, JSON.stringify({ x: stored.x, y: stored.y, w: stored.width, h: stored.height }));
check("write-back replaced the stale seed box", stored.x > -8000, JSON.stringify({ x: stored.x, y: stored.y, w: stored.width, h: stored.height }));

// --- 2. selection box hugs the glyph box -----------------------------------
await page.evaluate((textId) => window.__FISH_BRIDGE__.selectElement(textId), TEXT_ID);
await page.waitForTimeout(150);
const selVsGlyph = await page.evaluate((textId) => {
  const b = window.__FISH_BRIDGE__.getScreenBox(textId);
  if (!b) return null;
  const rects = [...document.querySelectorAll("rect")].filter(
    (r) => r.getAttribute("stroke") === "#1B72FF" && r.getAttribute("fill") === "none" && !r.closest("[data-element-id]")
  );
  const sel = rects.map((r) => r.getBoundingClientRect()).find(
    (r) => Math.abs(r.width - b.width) < Math.max(50, b.width) && Math.abs(r.x - b.left) < 50 && Math.abs(r.y - b.top) < 50
  );
  if (!sel) return null;
  return { dx: Math.abs(sel.x - b.left), dy: Math.abs(sel.y - b.top), dw: Math.abs(sel.width - b.width), dh: Math.abs(sel.height - b.height) };
}, TEXT_ID);
check("selection overlay rect hugs glyph box", selVsGlyph && selVsGlyph.dx < 4 && selVsGlyph.dy < 4 && selVsGlyph.dh < 8, JSON.stringify(selVsGlyph));

// --- 3. start-offset handle ------------------------------------------------
await page.waitForSelector('[data-offset-handle="true"]');
const handlePos = await page.evaluate((textId) => {
  const h = document.querySelector('[data-offset-handle="true"] rect');
  const hb = h?.getBoundingClientRect();
  const b = window.__FISH_BRIDGE__.getScreenBox(textId);
  if (!hb || !b) return null;
  const cx = hb.x + hb.width / 2;
  const cy = hb.y + hb.height / 2;
  return {
    dx: cx - b.left,
    inY: cy >= b.top - 30 && cy <= b.bottom + 30,
    inX: cx >= b.left - 30 && cx <= b.right + 30
  };
}, TEXT_ID);
check(
  "start handle sits at the glyph run start",
  handlePos && handlePos.inX && handlePos.inY,
  JSON.stringify(handlePos)
);

const before = (await readText()).onPath.startOffset;
const hb = await page.locator('[data-offset-handle="true"] rect').boundingBox();
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
await page.mouse.down();
for (let i = 1; i <= 12; i++) {
  await page.mouse.move(hb.x + hb.width / 2 + i * 18, hb.y + hb.height / 2 + i * 6, { steps: 2 });
}
await page.mouse.up();
const afterHandleDrag = (await readText()).onPath.startOffset;
check("handle drag changes startOffset", afterHandleDrag !== before, `${before} -> ${afterHandleDrag}`);

// --- 4. editing -------------------------------------------------------------
await page.evaluate((textId) => window.__FISH_BRIDGE__.selectElement(textId), TEXT_ID);
await page.waitForTimeout(150);
const tb = await screenBoxOf(TEXT_ID);
await page.mouse.dblclick(tb.left + tb.width / 2, tb.top + tb.height / 2);
const editorOpen = await page.waitForFunction(() => {
  const ta = document.querySelector('textarea[data-inline-text-editor="true"], foreignObject textarea');
  return !!ta && document.activeElement === ta;
}, undefined, { timeout: 3000 }).then(() => true).catch(() => false);
check("double-click opens on-path text editor", editorOpen);

await page.keyboard.press("ControlOrMeta+a");
await page.keyboard.type("Curved!");
const liveContent = (await readText()).content;
check("typing updates the document live", liveContent === "Curved!", liveContent);

await page.keyboard.press("Enter");
const committed = await page.waitForFunction((textId) => {
  const doc = window.__FISH_BRIDGE__.getDoc();
  const el = doc.pages.find((p) => p.id === doc.activePageId).children.find((e) => e.id === textId);
  const editor = document.querySelector('textarea[data-inline-text-editor="true"], foreignObject textarea');
  return el.content === "Curved!" && !editor;
}, TEXT_ID, { timeout: 3000 }).then(() => true).catch(() => false);
check("Enter commits and closes the editor", committed);

// --- 5. dragging the text body slides it along the path ---------------------
await page.evaluate((textId) => {
  const bridge = window.__FISH_BRIDGE__;
  const doc = bridge.getDoc();
  const pageEls = doc.pages.find((p) => p.id === doc.activePageId).children;
  const next = pageEls.map((e) =>
    e.id === textId ? { ...e, onPath: { ...e.onPath, startOffset: 40 } } : e
  );
  bridge.setElements(next);
}, TEXT_ID);
await page.waitForTimeout(250);
const slideBefore = (await readText()).onPath.startOffset;
const gb = await screenBoxOf(TEXT_ID);
await page.mouse.move(gb.left + gb.width / 2, gb.top + gb.height / 2);
await page.mouse.down();
for (let i = 1; i <= 10; i++) {
  await page.mouse.move(gb.left + gb.width / 2 + i * 20, gb.top + gb.height / 2, { steps: 2 });
}
await page.mouse.up();
await page.waitForTimeout(120);
const slideAfter = (await readText()).onPath.startOffset;
check("dragging the text body slides it along the path", slideAfter !== slideBefore, `${slideBefore} -> ${slideAfter}`);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 && pageErrors.length === 0 ? 0 : 1);
