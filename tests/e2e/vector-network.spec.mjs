import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "node:path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");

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
await page.evaluate(() => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements([], { canvas: { ...base.canvas, width: 2000, height: 1400 } });
});
await page.waitForTimeout(500);

const getChildren = () =>
  page.evaluate(() => {
    const doc = window.__FISH_BRIDGE__.getDoc();
    return doc.pages.find((p) => p.id === doc.activePageId).children;
  });

const setEls = async (els) => {
  await page.evaluate((elements) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(JSON.parse(JSON.stringify(elements)), { canvas: { ...base.canvas, width: 2000, height: 1400 } });
  }, els);
  await page.waitForTimeout(450);
};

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

const canvasOrigin = await page.evaluate(() => {
  const rect = document.querySelector("[data-canvas-area]")?.getBoundingClientRect()
    ?? document.querySelector("svg")?.getBoundingClientRect();
  return rect ? { x: rect.left, y: rect.top } : { x: 240, y: 48 };
});

// ---- 1. Pen multi-curve drawing + close loop + Esc/Enter roundtrip ----------
await page.keyboard.press("p");
await page.waitForTimeout(250);

const pt = (dx, dy) => ({ x: canvasOrigin.x + dx, y: canvasOrigin.y + dy });
const p1 = pt(400, 260);
const p2 = pt(560, 260);
const p3 = pt(480, 380);

await page.mouse.click(p1.x, p1.y);
await page.waitForTimeout(120);
await page.mouse.move(p2.x, p2.y);
await page.mouse.down();
await page.mouse.move(p2.x + 25, p2.y + 40, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(120);
await page.mouse.click(p3.x, p3.y);
await page.waitForTimeout(150);

const v0Box = await boxOf('[data-path-edit] [data-anchor-index="0"]');
check("Pen creates multi-vertex overlay during draw", !!v0Box);
if (v0Box) {
  await page.mouse.click(v0Box.cx, v0Box.cy);
  await page.waitForTimeout(250);
}

const afterDraw = await getChildren();
const drawn = afterDraw[0];
check(
  "Pen closes 3-vertex Bezier loop as VectorNetwork",
  drawn?.type === "path" &&
    drawn.d === undefined &&
    drawn.network?.vertices?.length === 3 &&
    drawn.network?.segments?.length === 3 &&
    drawn.network?.regions?.length === 1 &&
    drawn.network?.segments?.some((s) => !!s.tangentStart || !!s.tangentEnd),
  JSON.stringify(drawn?.network)
);

await page.keyboard.press("Escape");
await page.waitForTimeout(200);
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
check("Escape exits vector edit mode", (await boxOf("[data-path-edit]")) === null);

await page.evaluate((id) => window.__FISH_BRIDGE__.selectElement(id), drawn.id);
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
const reEnterV1 = await boxOf('[data-path-edit] [data-anchor-index="1"]');
if (reEnterV1) {
  await page.mouse.click(reEnterV1.cx, reEnterV1.cy);
  await page.waitForTimeout(150);
}
check(
  "re-entering edit mode restores 3 vertices and curve handles",
  (await page.evaluate(() => document.querySelectorAll("[data-path-edit] [data-anchor-index]").length)) === 3 &&
    (await page.evaluate(() => document.querySelectorAll("[data-path-edit] [data-control-index]").length)) > 0
);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ---- 2. 3-way branching network + Move drag --------------------------------
await setEls([
  {
    id: "y_branch",
    type: "path",
    name: "Branch",
    x: 400,
    y: 200,
    width: 200,
    height: 200,
    strokes: [{ color: "#ffffff", width: 2 }],
    network: {
      vertices: [
        { x: 100, y: 100 },
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 100, y: 200 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 0, end: 2 },
        { start: 0, end: 3 }
      ]
    }
  }
]);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("y_branch"));
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);

const junction = await boxOf('[data-path-edit] [data-anchor-index="0"]');
check("3-way branch exposes center junction vertex", !!junction);
if (junction) {
  await page.mouse.move(junction.cx, junction.cy);
  await page.mouse.down();
  await page.mouse.move(junction.cx + 35, junction.cy - 20, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
const branchAfter = (await getChildren())[0];
check(
  "dragging 3-way junction moves shared vertex and keeps all 3 segments attached",
  branchAfter.network.vertices[0].x !== 100 && branchAfter.network.segments.length === 3,
  JSON.stringify(branchAfter.network.vertices[0])
);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ---- 3. Shift+Backspace heal delete + Cmd+Z in-session undo ----------------
await setEls([
  {
    id: "open_chain",
    type: "path",
    name: "Chain",
    x: 300,
    y: 250,
    width: 300,
    height: 100,
    strokes: [{ color: "#ffffff", width: 2 }],
    network: {
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 0 },
        { x: 300, y: 0 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 }
      ]
    }
  }
]);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("open_chain"));
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);

const v1 = await boxOf('[data-path-edit] [data-anchor-index="1"]');
if (v1) {
  await page.mouse.click(v1.cx, v1.cy);
  await page.waitForTimeout(150);
  await page.keyboard.down("Shift");
  await page.keyboard.press("Backspace");
  await page.keyboard.up("Shift");
  await page.waitForTimeout(250);
}
const healed = (await getChildren())[0];
check(
  "Shift+Backspace heal-deletes middle vertex while bridging neighbors",
  healed.network.vertices.length === 3 &&
    healed.network.segments.length === 2 &&
    (await boxOf("[data-path-edit]")) !== null,
  JSON.stringify(healed.network)
);

await page.keyboard.press("Meta+z");
await page.waitForTimeout(250);
const restored = (await getChildren())[0];
check(
  "Cmd+Z inside edit session restores healed vertex without leaving edit mode",
  restored.network.vertices.length === 4 &&
    restored.network.segments.length === 3 &&
    (await boxOf("[data-path-edit]")) !== null,
  JSON.stringify(restored.network.vertices.length)
);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ---- 4. Bend tool + single-vertex Corner Radius ----------------------------
await setEls([
  {
    id: "square_el",
    type: "path",
    name: "Square",
    x: 400,
    y: 250,
    width: 160,
    height: 160,
    fills: [{ type: "solid", color: "#3b82f6" }],
    strokes: [{ color: "#ffffff", width: 2 }],
    network: {
      vertices: [
        { x: 0, y: 0 },
        { x: 160, y: 0 },
        { x: 160, y: 160 },
        { x: 0, y: 160 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 }
      ],
      regions: [{ windingRule: "nonzero", loops: [[0, 1, 2, 3]] }]
    }
  }
]);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("square_el"));
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);

const bendBtn = await boxOf('button[title="Bend (⌘)"]');
if (bendBtn) await page.mouse.click(bendBtn.cx, bendBtn.cy);
await page.waitForTimeout(150);

const seg0Box = await boxOf('[data-path-edit] [data-segment-index="0"]');
check("Bend mode highlights top segment hit target", !!seg0Box);
if (seg0Box) {
  await page.mouse.move(seg0Box.cx, seg0Box.cy);
  await page.mouse.down();
  await page.mouse.move(seg0Box.cx, seg0Box.cy - 40, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
const bent = (await getChildren())[0];
check(
  "dragging a straight segment in Bend mode pulls cubic tangents",
  !!bent.network.segments[0].tangentStart && !!bent.network.segments[0].tangentEnd,
  JSON.stringify(bent.network.segments[0])
);

const moveBtn = await boxOf('button[title="Move (V)"]');
if (moveBtn) await page.mouse.click(moveBtn.cx, moveBtn.cy);
await page.waitForTimeout(150);
const v2Box = await boxOf('[data-path-edit] [data-anchor-index="2"]');
if (v2Box) {
  await page.mouse.click(v2Box.cx, v2Box.cy);
  await page.waitForTimeout(150);
  const radInput = page.locator('div[title="Corner Radius"] input');
  await radInput.fill("16");
  await radInput.press("Enter");
  await page.waitForTimeout(250);
}
const rounded = (await getChildren())[0];
check(
  "single-vertex Corner Radius stores on vertex 2 cleanly",
  rounded.network.vertices[2].cornerRadius === 16,
  JSON.stringify(rounded.network.vertices[2])
);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ---- 5. Paint Bucket (B) multi-region fill toggle --------------------------
await setEls([
  {
    id: "split_sq",
    type: "path",
    name: "Split",
    x: 400,
    y: 250,
    width: 160,
    height: 160,
    fills: [{ type: "solid", color: "#22c55e" }],
    strokes: [{ color: "#ffffff", width: 2 }],
    network: {
      vertices: [
        { x: 0, y: 0 },
        { x: 160, y: 0 },
        { x: 160, y: 160 },
        { x: 0, y: 160 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 },
        { start: 3, end: 0 },
        { start: 0, end: 2 }
      ]
    }
  }
]);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("split_sq"));
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);

await page.keyboard.press("b");
await page.waitForTimeout(150);
const sqScreen = await boxOf('[data-element-id="split_sq"]');
check("split square found on screen", !!sqScreen);
if (sqScreen) {
  await page.mouse.click(sqScreen.x + sqScreen.w * 0.75, sqScreen.y + sqScreen.h * 0.25);
  await page.waitForTimeout(200);
  const oneReg = (await getChildren())[0];
  check("Paint Bucket fills first triangular face", oneReg.network.regions?.length === 1, JSON.stringify(oneReg.network.regions));

  await page.mouse.click(sqScreen.x + sqScreen.w * 0.25, sqScreen.y + sqScreen.h * 0.75);
  await page.waitForTimeout(200);
  const twoReg = (await getChildren())[0];
  check("Paint Bucket fills second independent triangular face", twoReg.network.regions?.length === 2, JSON.stringify(twoReg.network.regions));

  await page.mouse.click(sqScreen.x + sqScreen.w * 0.75, sqScreen.y + sqScreen.h * 0.25);
  await page.waitForTimeout(200);
  const backToOne = (await getChildren())[0];
  check("Paint Bucket toggles first region fill back off", backToOne.network.regions?.length === 1, JSON.stringify(backToOne.network.regions));
}

// ---- 6. Paint Bucket auto-adds default fill when path has no fill ----------
await setEls([
  {
    id: "unfilled_tri",
    type: "path",
    name: "Triangle",
    x: 400,
    y: 250,
    width: 160,
    height: 160,
    strokes: [{ color: "#ffffff", width: 2 }],
    network: {
      vertices: [
        { x: 0, y: 0 },
        { x: 160, y: 0 },
        { x: 80, y: 160 }
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 0 }
      ]
    }
  }
]);
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("unfilled_tri"));
await page.waitForTimeout(150);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
await page.keyboard.press("b");
await page.waitForTimeout(150);
const triScreen = await boxOf('[data-element-id="unfilled_tri"]');
if (triScreen) {
  await page.mouse.click(triScreen.cx, triScreen.y + triScreen.h * 0.35);
  await page.waitForTimeout(250);
}
const autoFilled = (await getChildren())[0];
check(
  "Paint Bucket auto-adds default fill color when path has no fill",
  autoFilled.fillEnabled === true &&
    Array.isArray(autoFilled.fills) &&
    autoFilled.fills.length > 0 &&
    autoFilled.network?.regions?.length === 1,
  JSON.stringify({ fillEnabled: autoFilled.fillEnabled, fills: autoFilled.fills, regions: autoFilled.network?.regions })
);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// ---- 7. Single Enter exits open Pen drawing on the first press ------------
await setEls([]);
await page.keyboard.press("p");
await page.waitForTimeout(150);
await page.mouse.click(p1.x, p1.y);
await page.waitForTimeout(120);
await page.mouse.click(p2.x, p2.y);
await page.waitForTimeout(120);
await page.keyboard.press("Enter");
await page.waitForTimeout(250);
const openCommitted = (await getChildren())[0];
check(
  "single Enter commits open Pen path and exits edit mode immediately",
  (await boxOf("[data-path-edit]")) === null &&
    openCommitted?.type === "path" &&
    openCommitted.network?.vertices?.length === 2,
  JSON.stringify({ overlay: await boxOf("[data-path-edit]"), vertices: openCommitted?.network?.vertices })
);

check("no console errors", errors.length === 0, errors.slice(0, 3).join(" | "));

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
