import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

// A rotated LINE's two endpoint dots are the whole selection chrome for a line
// (Figma parity — no box, no rotate corners), so when they are placed in canvas
// space instead of the element's own frame there is nothing left that touches
// the line: the dots sit on the un-rotated endpoints, level with each other,
// while the segment runs diagonally between them.
//
// The probe measures each dot against the RENDERED segment rather than against
// coordinates it recomputes — the handles are in the element's local frame
// inside a rotated group, so only a composed screen position answers "is the
// handle on the line", and recomputing that here would test this file.
const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

const results = [];
const check = (name, ok, detail = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

// `width`/`height` are `|dx|`/`|dy|` on a line and normalize normally writes
// them; the bridge applies a document verbatim, so they are stated here rather
// than left for the builder to fill in.
const LINE = { id: "rl_line", type: "line", name: "Ruler", x: 200, y: 300, dx: 240, dy: 0, width: 240, height: 0 };
const RECT = { id: "rl_rect", type: "rect", name: "Box", x: 700, y: 300, width: 240, height: 140, borderRadius: 24 };
const ROT = 37;

const ELEMENTS = [
  { ...LINE, rotation: ROT, strokes: [{ width: 8, color: "#111111" }] },
  { ...RECT, rotation: ROT, fillEnabled: false, strokes: [{ width: 8, color: "#111111" }] }
];

const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const select = async (id) => {
  await page.evaluate((elementId) => window.__FISH_BRIDGE__.selectElement(elementId), id);
  await settle();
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
  bridge.setElements(JSON.parse(JSON.stringify(elements)), { canvas: { ...base.canvas, width: 1920, height: 1080 } });
}, ELEMENTS);
await settle();

await select(LINE.id);

const lineEnds = (lineId) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === lineId);
  const info = window.__FISH_BRIDGE__.getNodeInfo(lineId);
  const stage = document.querySelector("[data-canvas-root] [data-stage-transform]");
  const sm = stage.getScreenCTM();
  const wm = info.worldMatrix;
  const M = new DOMMatrix([sm.a, sm.b, sm.c, sm.d, sm.e, sm.f]).multiply(new DOMMatrix([wm.a, wm.b, wm.c, wm.d, wm.e, wm.f]));
  const at = (x, y) => {
    const q = new DOMPoint(x, y).matrixTransform(M);
    return { x: q.x, y: q.y };
  };
  return [at(0, 0), at(el.dx, el.dy)];
};

const probe = await page.evaluate(
  ({ lineId }) => {
    // A node's own local point, in screen pixels, through whatever transform
    // chain it is actually mounted under.
    const toScreen = (node, x, y) => {
      const m = node.getScreenCTM();
      return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
    };
    const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === lineId);
    const info = window.__FISH_BRIDGE__.getNodeInfo(lineId);
    const stage = document.querySelector("[data-canvas-root] [data-stage-transform]");
    const sm = stage.getScreenCTM();
    const wm = info.worldMatrix;
    const M = new DOMMatrix([sm.a, sm.b, sm.c, sm.d, sm.e, sm.f]).multiply(new DOMMatrix([wm.a, wm.b, wm.c, wm.d, wm.e, wm.f]));
    const at = (x, y) => {
      const q = new DOMPoint(x, y).matrixTransform(M);
      return { x: q.x, y: q.y };
    };
    const dots = [...document.querySelectorAll("circle[data-line-endpoint-dot]")];
    const hitHandles = [...document.querySelectorAll("circle[data-line-endpoint]")];
    return {
      ends: [at(0, 0), at(el.dx, el.dy)],
      dots: dots.map((d) => toScreen(d, +d.getAttribute("cx"), +d.getAttribute("cy"))),
      cursors: hitHandles.map((h) => h.style.cursor)
    };
  },
  { lineId: LINE.id }
);

const near = (p, q, tol = 1) => Math.abs(p.x - q.x) < tol && Math.abs(p.y - q.y) < tol;
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

/** The line's painted endpoints and its two handles, all in screen pixels. */
const painted = () =>
  page.evaluate((lineId) => {
    const toScreen = (node, x, y) => {
      const m = node.getScreenCTM();
      return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
    };
    const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === lineId);
    const info = window.__FISH_BRIDGE__.getNodeInfo(lineId);
    const stage = document.querySelector("[data-canvas-root] [data-stage-transform]");
    const sm = stage.getScreenCTM();
    const wm = info.worldMatrix;
    const M = new DOMMatrix([sm.a, sm.b, sm.c, sm.d, sm.e, sm.f]).multiply(new DOMMatrix([wm.a, wm.b, wm.c, wm.d, wm.e, wm.f]));
    const at = (x, y) => {
      const q = new DOMPoint(x, y).matrixTransform(M);
      return { x: q.x, y: q.y };
    };
    const dots = [...document.querySelectorAll("circle[data-line-endpoint-dot]")];
    return {
      start: at(0, 0),
      end: at(el.dx, el.dy),
      dot0: toScreen(dots[0], +dots[0].getAttribute("cx"), +dots[0].getAttribute("cy")),
      dot1: toScreen(dots[1], +dots[1].getAttribute("cx"), +dots[1].getAttribute("cy"))
    };
  }, LINE.id);

check("a rotated line shows exactly its two endpoint dots", probe.dots.length === 2, JSON.stringify(probe.dots));
check("endpoint handles use default cursor (not crosshair)", probe.cursors.every((c) => c === "default"), JSON.stringify(probe.cursors));
check(
  "each dot is painted on the segment's own end",
  probe.dots.length === 2 && near(probe.dots[0], probe.ends[0]) && near(probe.dots[1], probe.ends[1]),
  `dots ${JSON.stringify(probe.dots)}\n      ends ${JSON.stringify(probe.ends)}`
);
check(
  "and the two are NOT level with each other, which is what the un-rotated box gives",
  probe.dots.length === 2 && Math.abs(probe.dots[0].y - probe.dots[1].y) > 4,
  `y = ${probe.dots.map((d) => Math.round(d.y)).join(", ")}`
);

// --- a shape, whose box must ride the same shared transform ---------------
// Measured off the composed transform, not read off the attribute: the same
// rotation is spelled `rotate(37 cx cy)` or `translate(cx,cy) rotate(37)
// translate(-cx,-cy)` depending on how the renderer emits it, and the question
// is whether the box turns, not which spelling it used.
await select(RECT.id);
const boxRotation = await page.evaluate((id) => {
  const info = window.__FISH_BRIDGE__.getNodeInfo(id);
  if (!info) return null;
  const m = info.worldMatrix;
  return (Math.atan2(m.b, m.a) * 180) / Math.PI;
}, RECT.id);
check(
  "the shape box carries the same rotation",
  boxRotation !== null && Math.abs(boxRotation - ROT) < 0.5,
  `${boxRotation === null ? "no box" : `${boxRotation.toFixed(2)}°`}`
);

// --- dragging the END -----------------------------------------------------
// The reported defect. `dx`/`dy` live in the element's own frame and, under a
// box-centre pivot, that frame is re-based by the very `dx` the drag changes —
// so writing the far end swung the near one as well. Pivoting a line on its
// ORIGIN removes the coupling: `x`/`y` cannot move, so the start endpoint is
// pinned and only the dragged one answers the pointer.
await select(LINE.id);
const before = await painted();

const drag = async (which, dx, dy) => {
  const box = await page.locator("circle[data-line-endpoint]").nth(which).boundingBox();
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + (dx * i) / 10, from.y + (dy * i) / 10);
  await settle();
  const activeMidDrag = await page.evaluate((idx) => {
    const dots = [...document.querySelectorAll("circle[data-line-endpoint-dot]")];
    const dot = dots[idx];
    const other = dots[idx === 0 ? 1 : 0];
    return {
      activeAttr: dot?.getAttribute("data-line-endpoint-active"),
      fill: dot?.getAttribute("fill"),
      stroke: dot?.getAttribute("stroke"),
      otherActive: other?.getAttribute("data-line-endpoint-active")
    };
  }, which);
  check(
    `dragging endpoint ${which} renders it in active pen-style state`,
    activeMidDrag.activeAttr === "true" &&
      activeMidDrag.fill === "#1B72FF" &&
      activeMidDrag.stroke === "#FFFFFF" &&
      activeMidDrag.otherActive === null,
    JSON.stringify(activeMidDrag)
  );
  await page.mouse.up();
  await settle();
  const activeAfterUp = await page.evaluate((idx) => {
    const dot = document.querySelectorAll("circle[data-line-endpoint-dot]")[idx];
    return dot?.getAttribute("data-line-endpoint-active");
  }, which);
  check(`releasing endpoint ${which} clears active state`, activeAfterUp === null);
  return { x: from.x + dx, y: from.y + dy };
};

const endTarget = await drag(1, -50, 60);
const afterEnd = await painted();

check(
  "dragging the far end leaves the near end exactly where it was",
  near(afterEnd.start, before.start, 0.5),
  `was ${JSON.stringify(before.start)}, now ${JSON.stringify(afterEnd.start)}`
);
check(
  "and the dragged end lands under the pointer",
  near(afterEnd.end, endTarget, 1),
  `pointer ${JSON.stringify(endTarget)}, endpoint ${JSON.stringify(afterEnd.end)}`
);
check("the handle is still on the segment", near(afterEnd.dot1, afterEnd.end, 0.5), `dot ${JSON.stringify(afterEnd.dot1)} end ${JSON.stringify(afterEnd.end)}`);

// --- dragging the near end ------------------------------------------------
// Each endpoint moves independently: dragging the start endpoint puts it under
// the cursor while keeping the opposite (end) endpoint pinned where it was.
const startTarget = await drag(0, 60, 90);
const afterStart = await painted();

check(
  "dragging the near end puts it under the pointer",
  near(afterStart.start, startTarget, 1),
  `pointer ${JSON.stringify(startTarget)}, endpoint ${JSON.stringify(afterStart.start)}`
);
check("and its handle rides with it", near(afterStart.dot0, afterStart.start, 0.5), `dot ${JSON.stringify(afterStart.dot0)} end ${JSON.stringify(afterStart.start)}`);
check(
  "dragging the near end leaves the far end pinned where it was",
  near(afterStart.end, afterEnd.end, 0.5),
  `was ${JSON.stringify(afterEnd.end)}, now ${JSON.stringify(afterStart.end)}`
);

// --- Enter on a line must NOT open vector path edit mode ------------------
await page.keyboard.press("Enter");
await settle();
const enteredPathEdit = await page.evaluate(() => Boolean(document.querySelector('[data-path-edit="true"]')));
check("pressing Enter on a line does not enter vector path edit mode", !enteredPathEdit);

check("no page errors", errors.length === 0, errors.join(" | "));

await browser.close();
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);