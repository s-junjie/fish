import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok: !!ok });
}

const DOC = {
  version: "0.1",
  canvas: { width: 900, height: 600 },
  pages: [
    {
      id: "p1",
      name: "Page 1",
      children: [
        {
          id: "r_hug",
          type: "text",
          name: "Right Hug",
          x: 340,
          y: 120,
          width: 80,
          height: 36,
          sizing: { width: "fit-content", height: "fit-content" },
          content: "Hello",
          style: { fontFamily: "Inter, sans-serif", fontSize: 24, color: "#111111", align: "right" }
        },
        {
          id: "r_fixed",
          type: "text",
          name: "Right Fixed",
          x: 300,
          y: 260,
          width: 140,
          height: 36,
          sizing: { width: "fixed", height: "fit-content" },
          content: "Fixed",
          style: { fontFamily: "Inter, sans-serif", fontSize: 24, color: "#111111", align: "right" }
        }
      ]
    }
  ],
  activePageId: "p1"
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__ && !!window.__fish);
await page.waitForSelector('[data-toggle-right-inspector="true"]', { timeout: 5000 }).catch(() => {});
await page.evaluate(() => {
  const btn = document.querySelector('[data-toggle-right-inspector="true"]');
  const bar = btn?.closest('[data-ui-panel="top"]');
  if (btn && bar && getComputedStyle(bar).pointerEvents !== "none" && !document.querySelector('[data-ui-panel="right"]')) btn.click();
});
await page.waitForTimeout(120);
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
await page.evaluate((doc) => {
  const base = window.__FISH_BRIDGE__.getDoc();
  window.__FISH_BRIDGE__.applyDoc(
    window.__fish.normalize({ ...base, canvas: doc.canvas, pages: doc.pages, activePageId: "p1" }).document
  );
}, DOC);
await page.waitForTimeout(350);

const readModel = (id) =>
  page.evaluate((id) => {
    const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
    return el ? { x: el.x, y: el.y, width: el.width, height: el.height, content: el.content } : null;
  }, id);

const readDom = (id) =>
  page.evaluate((id) => {
    const g =
      document.querySelector(`[data-inline-text-edit="true"][data-element-id="${id}"]`) ??
      document.querySelector(`[data-element-id="${id}"]`);
    const fo = g?.querySelector("foreignObject");
    const ce = fo?.querySelector("[contenteditable]");
    const selRect = document.querySelector('[data-selection-overlay="true"] rect');
    const bridgeBox = window.__FISH_BRIDGE__.getScreenBox(id);
    const foBox = fo
      ? fo.getBoundingClientRect()
      : bridgeBox
        ? { left: bridgeBox.left, right: bridgeBox.right, top: bridgeBox.top, bottom: bridgeBox.bottom }
        : null;
    const ceBox = ce ? ce.getBoundingClientRect() : null;
    const selBox = selRect ? selRect.getBoundingClientRect() : null;
    let inkRight = null;
    if (ce && ce.firstChild) {
      const r = document.createRange();
      r.selectNodeContents(ce);
      inkRight = r.getBoundingClientRect().right;
    }
    return {
      foLeft: foBox?.left ?? null,
      foRight: foBox?.right ?? null,
      foTop: foBox?.top ?? null,
      foBottom: foBox?.bottom ?? null,
      ceLeft: ceBox?.left ?? null,
      ceRight: ceBox?.right ?? null,
      selLeft: selBox?.left ?? null,
      selRight: selBox?.right ?? null,
      editing: ce?.getAttribute("contenteditable") === "true",
      inkRight
    };
  }, id);

const near = (a, b, tol = 1.0) => a !== null && b !== null && Math.abs(a - b) <= tol;

// 1. Right-aligned hug-width text
const initial = await readModel("r_hug");
const initialRight = initial.x + initial.width;
const initialDom = await readDom("r_hug");

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("r_hug"));
await page.waitForTimeout(150);
await page.mouse.dblclick(
  (initialDom.foLeft + initialDom.foRight) / 2,
  (initialDom.foTop + initialDom.foBottom) / 2
);
await page.waitForTimeout(200);
check("hug right-align: double-click opens inline editor", (await readDom("r_hug")).editing);

// Move caret to end and type longer text
await page.keyboard.press("End");
await page.keyboard.type(" World!");
await page.waitForTimeout(150);

const grown = await readModel("r_hug");
const grownDom = await readDom("r_hug");
check(
  "hug right-align: width grows and left shifts left",
  grown.width > initial.width && grown.x < initial.x,
  `x ${initial.x}->${grown.x}, w ${initial.width}->${grown.width}`
);
check(
  "hug right-align: model right edge stays constant while growing",
  near(grown.x + grown.width, initialRight, 0.05),
  `${grown.x + grown.width} vs ${initialRight}`
);
check(
  "hug right-align: selection box and DOM right edge stay constant while growing",
  near(grownDom.foRight, initialDom.foRight) && near(grownDom.selRight, initialDom.foRight),
  `foRight ${grownDom.foRight}, selRight ${grownDom.selRight} vs ${initialDom.foRight}`
);

// Delete characters back and verify right edge stays constant while left shifts right
for (let i = 0; i < 9; i++) {
  await page.keyboard.press("Backspace");
}
await page.waitForTimeout(150);
const shrunk = await readModel("r_hug");
const shrunkDom = await readDom("r_hug");
check(
  "hug right-align: width shrinks and left shifts right",
  shrunk.width < initial.width && shrunk.x > initial.x,
  `x ${initial.x}->${shrunk.x}, w ${initial.width}->${shrunk.width}`
);
check(
  "hug right-align: model and DOM right edge stay constant while shrinking",
  near(shrunk.x + shrunk.width, initialRight, 0.05) && near(shrunkDom.foRight, initialDom.foRight),
  `model ${shrunk.x + shrunk.width} vs ${initialRight}, dom ${shrunkDom.foRight} vs ${initialDom.foRight}`
);

// IME composition: preedit text wider than current box must expand leftward, not past right boundary
const cdp = await page.context().newCDPSession(page);
await cdp.send("Input.imeSetComposition", { text: "nihaoshijiezhongwen", selectionStart: 19, selectionEnd: 19 });
await page.waitForTimeout(150);
const composingDom = await readDom("r_hug");
check(
  "hug right-align: IME composition extends left while keeping right edge pinned",
  composingDom.ceLeft < shrunkDom.ceLeft && near(composingDom.ceRight, initialDom.foRight, 1.5),
  `ceLeft ${shrunkDom.ceLeft}->${composingDom.ceLeft}, ceRight ${composingDom.ceRight} vs ${initialDom.foRight}`
);
await cdp.send("Input.insertText", { text: "你好世界" });
await page.waitForTimeout(150);
const imeCommitted = await readModel("r_hug");
check(
  "hug right-align: IME commit keeps right edge pinned",
  near(imeCommitted.x + imeCommitted.width, initialRight, 0.05),
  `${imeCommitted.x + imeCommitted.width} vs ${initialRight}`
);

// Clear all text, then retype
await page.keyboard.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
await page.keyboard.press("Backspace");
await page.waitForTimeout(150);
const cleared = await readModel("r_hug");
const clearedDom = await readDom("r_hug");
check(
  "hug right-align: clearing all text pins x at right edge",
  near(cleared.x, initialRight, 0.05) && cleared.width === 0 && near(clearedDom.foRight, initialDom.foRight),
  `x=${cleared.x}, w=${cleared.width}, foRight=${clearedDom.foRight} vs ${initialDom.foRight}`
);

await page.keyboard.type("Test");
await page.waitForTimeout(150);
await page.keyboard.press("Meta+Enter");
await page.waitForTimeout(200);
const committed = await readModel("r_hug");
const committedDom = await readDom("r_hug");
check(
  "hug right-align: retyping and committing preserves right boundary",
  near(committed.x + committed.width, initialRight, 0.05) && near(committedDom.foRight, initialDom.foRight),
  `${committed.x + committed.width} vs ${initialRight}, dom ${committedDom.foRight} vs ${initialDom.foRight}`
);

// 2. Right-aligned fixed-width text
const fixedBefore = await readModel("r_fixed");
const fixedDomBefore = await readDom("r_fixed");
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("r_fixed"));
await page.waitForTimeout(150);
await page.mouse.dblclick(
  (fixedDomBefore.foLeft + fixedDomBefore.foRight) / 2,
  (fixedDomBefore.foTop + fixedDomBefore.foBottom) / 2
);
await page.waitForTimeout(200);
await page.keyboard.press("End");
await page.keyboard.type(" longer text");
await page.keyboard.press("Meta+Enter");
await page.waitForTimeout(200);
const fixedAfter = await readModel("r_fixed");
check(
  "fixed right-align: x and width remain unchanged",
  fixedAfter.x === fixedBefore.x && fixedAfter.width === fixedBefore.width,
  `x ${fixedBefore.x}->${fixedAfter.x}, w ${fixedBefore.width}->${fixedAfter.width}`
);

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await browser.close();
process.exit(failed === 0 && errors.length === 0 ? 0 : 1);
