import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import path from "node:path";

// Where the DRAWN line sits inside the box the author sees.
//
// CSS applies `letter-spacing` after every character, the last one included, so
// the box the browser reserves for a line is exactly one tracking wider than the
// ink in it. Alignment is computed against that reserved box, which left centred
// text half a tracking left of centre and right-aligned text a whole tracking
// short of the right edge — in the export as well as on the canvas, because both
// align the width the browser reports.
//
// The box is NOT the thing to shrink: measured, `"Hello world"` at 24px tracked
// by 4 laid out as ONE line in the reserved 162.7px box and as TWO in the 158.7px
// ink-width one. So the fix moves the painted line instead — a margin on the
// wrapper, NOT a CSS transform: WebKit drops an ancestor `transform` for a
// `foreignObject` whose HTML content creates a containing block, and a translate
// there painted the whole text at the SVG origin in Safari. This spec measures
// the ink (`Range.getBoundingClientRect` over the text node) against the
// element's own box, which is the thing a person judges "centred" by.
//
// The untracked pair is the control: it has to stay put, or the fix has moved
// text nobody asked it to move.
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok: !!ok });
}

const TRACKING = 8;

const ELEMENTS = () => [
  {
    id: "mid_plain",
    type: "text",
    name: "mid-plain",
    x: 100,
    y: 100,
    width: 400,
    height: 60,
    content: "Centre me",
    style: { fontFamily: "Inter", fontSize: 24, color: "#000000", align: "center", fontVariantNumeric: "normal" }
  },
  {
    id: "mid_tracked",
    type: "text",
    name: "mid-tracked",
    x: 100,
    y: 200,
    width: 400,
    height: 60,
    content: "Centre me",
    style: {
      fontFamily: "Inter",
      fontSize: 24,
      color: "#000000",
      align: "center",
      letterSpacing: TRACKING,
      fontVariantNumeric: "normal"
    }
  },
  {
    id: "end_plain",
    type: "text",
    name: "end-plain",
    x: 100,
    y: 300,
    width: 400,
    height: 60,
    content: "Right me",
    style: { fontFamily: "Inter", fontSize: 24, color: "#000000", align: "right", fontVariantNumeric: "normal" }
  },
  {
    id: "end_tracked",
    type: "text",
    name: "end-tracked",
    x: 100,
    y: 400,
    width: 400,
    height: 60,
    content: "Right me",
    style: {
      fontFamily: "Inter",
      fontSize: 24,
      color: "#000000",
      align: "right",
      letterSpacing: TRACKING,
      fontVariantNumeric: "normal"
    }
  }
];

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

await page.evaluate((elements) => {
  const base = window.__FISH_BRIDGE__.getDoc();
  window.__FISH_BRIDGE__.applyDoc(
    window.__fish.normalize({
      ...base,
      canvas: { width: 900, height: 600 },
      pages: [{ id: "p1", name: "Page 1", children: elements }],
      activePageId: "p1"
    }).document
  );
}, ELEMENTS());

/**
 * The element's own box, and the extent of the GLYPHS painted inside it.
 *
 * A `Range` over the whole text node reports the inline box, which includes the
 * trailing `letter-spacing` — the very thing under test — so measuring it would
 * measure the reserved box back and prove nothing. The first character's rect
 * gives the glyph start, and the LAST character's rect ends one tracking past
 * its glyph, so the tracking (scaled like everything else on the canvas) comes
 * back off. What is left is the ink: the part a person sees.
 *
 * The scale is not assumed: it is the rendered box over the document's own
 * width, because the canvas opens fitted rather than at 1:1.
 */
/**
 * The element's own box, and the extent of the GLYPHS painted inside it.
 *
 * In the canvas renderer the settled text is rasterised, so the ink is read
 * from the stage pixels: the darkest pixels inside the element's screen box
 * give the glyph start and end. The box itself comes from the layout scene, so
 * the comparison is between where the glyphs landed and the box that owns them.
 */
const geometryOf = (id) =>
  page.evaluate((id) => {
    const specs = window.__FISH_BRIDGE__.getElements();
    const find = (list) => {
      for (const el of list) {
        if (el.id === id) return el;
        if (el.children) {
          const hit = find(el.children);
          if (hit) return hit;
        }
      }
      return null;
    };
    const spec = find(specs);
    const stage = document.querySelector("[data-canvas-stage]");
    const ctx = stage.getContext("2d");
    const rect = stage.getBoundingClientRect();
    const dpr = stage.width / rect.width;
    const box = window.__FISH_BRIDGE__.getScreenBox(id);
    if (!box || !spec) return { missing: true };
    const x0 = Math.max(0, Math.floor((box.left - rect.left) * dpr) - 20);
    const x1 = Math.min(stage.width - 1, Math.ceil((box.right - rect.left) * dpr) + 20);
    const y0 = Math.max(0, Math.floor((box.top - rect.top) * dpr) - 20);
    const y1 = Math.min(stage.height - 1, Math.ceil((box.bottom - rect.top) * dpr) + 20);
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    if (w <= 0 || h <= 0) return { missing: true };
    const data = ctx.getImageData(x0, y0, w, h).data;
    let minX = Infinity;
    let maxX = -1;
    let minY = Infinity;
    let maxY = -1;
    let ink = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (data[i + 3] < 128 || lum > 128) continue;
        ink++;
        const cx = x + x0;
        const cy = y + y0;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
      }
    }
    if (!ink) return { missing: true };
    const inkLeft = rect.left + minX / dpr;
    const inkRight = rect.left + (maxX + 1) / dpr;
    const scale = box.width / spec.width;
    return {
      scale,
      boxLeft: box.left,
      boxRight: box.right,
      boxCx: box.left + box.width / 2,
      inkLeft,
      inkRight,
      inkWidth: inkRight - inkLeft,
      inkCx: (inkLeft + inkRight) / 2
    };
  }, id);

const readGeometry = async () => {
  for (let attempt = 0; attempt < 100; attempt++) {
    const plainMid = await geometryOf("mid_plain");
    const trackMid = await geometryOf("mid_tracked");
    const plainEnd = await geometryOf("end_plain");
    const trackEnd = await geometryOf("end_tracked");
    if (!plainMid.missing && !trackMid.missing && !plainEnd.missing && !trackEnd.missing) {
      return { plainMid, trackMid, plainEnd, trackEnd };
    }
    await page.waitForTimeout(50);
  }
  return { plainMid: { missing: true }, trackMid: { missing: true }, plainEnd: { missing: true }, trackEnd: { missing: true } };
};
const { plainMid, trackMid, plainEnd, trackEnd } = await readGeometry();

const rendered =
  !plainMid.missing && !trackMid.missing && !plainEnd.missing && !trackEnd.missing;
check("all four texts render", rendered);
check(
  "the tracked elements really carry the tracking, so the test is not a no-op",
  trackMid.inkWidth > plainMid.inkWidth + TRACKING * trackMid.scale * 3 &&
    trackEnd.inkWidth > plainEnd.inkWidth + TRACKING * trackEnd.scale * 3,
  `centre tracked=${trackMid.inkWidth.toFixed(2)} plain=${plainMid.inkWidth.toFixed(2)}, right tracked=${trackEnd.inkWidth.toFixed(2)} plain=${plainEnd.inkWidth.toFixed(2)}`
);

const TOL = 1;

check(
  "centre: untracked ink is centred (control)",
  Math.abs(plainMid.inkCx - plainMid.boxCx) <= TOL,
  `ink cx=${plainMid.inkCx.toFixed(2)} box cx=${plainMid.boxCx.toFixed(2)} delta=${(plainMid.inkCx - plainMid.boxCx).toFixed(2)}`
);
check(
  "centre: tracked ink is centred too, not half a tracking left",
  Math.abs(trackMid.inkCx - trackMid.boxCx) <= TOL,
  `ink cx=${trackMid.inkCx.toFixed(2)} box cx=${trackMid.boxCx.toFixed(2)} delta=${(trackMid.inkCx - trackMid.boxCx).toFixed(2)} (before the fix: ${(-TRACKING * trackMid.scale / 2).toFixed(2)})`
);
check(
  "right: untracked ink ends at the box's right edge (control)",
  Math.abs(plainEnd.inkRight - plainEnd.boxRight) <= TOL,
  `ink right=${plainEnd.inkRight.toFixed(2)} box right=${plainEnd.boxRight.toFixed(2)} delta=${(plainEnd.inkRight - plainEnd.boxRight).toFixed(2)}`
);
check(
  "right: tracked ink ends at the box's right edge, not a whole tracking short",
  Math.abs(trackEnd.inkRight - trackEnd.boxRight) <= TOL,
  `ink right=${trackEnd.inkRight.toFixed(2)} box right=${trackEnd.boxRight.toFixed(2)} delta=${(trackEnd.inkRight - trackEnd.boxRight).toFixed(2)} (before the fix: ${(-TRACKING * trackEnd.scale).toFixed(2)})`
);

/**
 * The other half: the box did not move. `el.width` is the browser's reserved
 * width, and shrinking it to the ink width is what makes the browser wrap early.
 * A tracked line that fits its box on one line has to keep fitting.
 */
const linesOf = (id) =>
  page.evaluate((id) => {
    const stage = document.querySelector("[data-canvas-stage]");
    const ctx = stage.getContext("2d");
    const rect = stage.getBoundingClientRect();
    const dpr = stage.width / rect.width;
    const box = window.__FISH_BRIDGE__.getScreenBox(id);
    if (!box) return 0;
    const x0 = Math.max(0, Math.floor((box.left - rect.left) * dpr));
    const x1 = Math.min(stage.width, Math.ceil((box.right - rect.left) * dpr));
    const y0 = Math.max(0, Math.floor((box.top - rect.top) * dpr));
    const y1 = Math.min(stage.height, Math.ceil((box.bottom - rect.top) * dpr));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) return 0;
    const data = ctx.getImageData(x0, y0, w, h).data;
    let bands = 0;
    let inBand = false;
    for (let y = 0; y < h; y++) {
      let rowInk = false;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (data[i + 3] >= 128 && lum <= 128) {
          rowInk = true;
          break;
        }
      }
      if (rowInk && !inBand) bands++;
      inBand = rowInk;
    }
    return bands;
  }, id);

check(
  "the tracked line still fits on one line, so the box was not shrunk under it",
  (await linesOf("mid_tracked")) === 1,
  `lines=${await linesOf("mid_tracked")}`
);

check("no console errors", errors.length === 0, errors.slice(0, 2).join(" | "));

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} checks passed`);
console.log("pageErrors", errors.slice(0, 3));
await browser.close();
process.exit(passed === results.length ? 0 : 1);
