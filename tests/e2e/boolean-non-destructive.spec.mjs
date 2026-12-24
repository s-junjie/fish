import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";
import { openLeftPanel } from "./_support/open-left-panel.mjs";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  -> ${detail}`}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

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
const settle = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

await page.evaluate(() => {
  const bridge = window.__FISH_BRIDGE__;
  const base = bridge.getDoc();
  bridge.setElements(
    [
      {
        id: "r1",
        type: "rect",
        name: "Rect A",
        x: 200,
        y: 200,
        width: 120,
        height: 120,
        fills: [{ type: "solid", color: "#3B82F6" }]
      },
      {
        id: "r2",
        type: "rect",
        name: "Rect B",
        x: 260,
        y: 200,
        width: 120,
        height: 120,
        fills: [{ type: "solid", color: "#10B981" }]
      },
      {
        id: "holeA",
        type: "rect",
        name: "Outer",
        x: 520,
        y: 200,
        width: 140,
        height: 140,
        fills: [{ type: "solid", color: "#EF4444" }]
      },
      {
        id: "holeB",
        type: "rect",
        name: "Inner Hole",
        x: 560,
        y: 240,
        width: 60,
        height: 60,
        fills: [{ type: "solid", color: "#F59E0B" }]
      }
    ],
    { canvas: { ...base.canvas, width: 1400, height: 900 } }
  );
  bridge.selectElements(["r1", "r2"]);
});
await settle();

await page.click('[aria-label="Boolean operations"]');
await settle();
await page.click('button:has-text("Union Selection")');
await settle();

const afterUnion = await page.evaluate(() => window.__FISH_BRIDGE__.getElements());
const boolEl = afterUnion.find((e) => e.type === "boolean");
check(
  "Boolean union creates non-destructive boolean element preserving children",
  boolEl && boolEl.booleanOp === "union" && boolEl.children?.length === 2 && Math.abs(boolEl.width - 180) < 0.5,
  JSON.stringify(boolEl ? { type: boolEl.type, op: boolEl.booleanOp, width: boolEl.width, n: boolEl.children?.length } : null)
);

const unionPathD = await page.evaluate((id) => {
  return window.__FISH_BRIDGE__.getNodeInfo(id)?.shapePathD || "";
}, boolEl?.id ?? "");
check("Boolean element renders non-empty SVG path on canvas", unionPathD.length > 0, `d.length=${unionPathD.length}`);

await page.click('[data-testid="boolean-op-subtract"]');
await settle();
const afterSub = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  const d = window.__FISH_BRIDGE__.getNodeInfo(id)?.shapePathD || "";
  return { op: el?.booleanOp, width: el?.width, n: el?.children?.length, d };
}, boolEl?.id ?? "");
check(
  "Switching boolean op via inspector updates booleanOp, width, and SVG path while keeping children",
  afterSub.op === "subtract" && Math.abs(afterSub.width - 60) < 0.5 && afterSub.n === 2 && afterSub.d !== unionPathD,
  JSON.stringify(afterSub)
);

await page.click('[data-testid="boolean-op-intersect"]');
await settle();
const afterIntersect = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  return { op: el?.booleanOp, x: el?.x, width: el?.width };
}, boolEl?.id ?? "");
check(
  "Intersect op updates bounds to overlap box cleanly",
  afterIntersect.op === "intersect" && Math.abs(afterIntersect.x - 260) < 0.5 && Math.abs(afterIntersect.width - 60) < 0.5,
  JSON.stringify(afterIntersect)
);

await page.click('[data-testid="boolean-op-exclude"]');
await settle();
const afterExclude = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  return { op: el?.booleanOp, width: el?.width };
}, boolEl?.id ?? "");
check(
  "Exclude op restores full span bounds",
  afterExclude.op === "exclude" && Math.abs(afterExclude.width - 180) < 0.5,
  JSON.stringify(afterExclude)
);

await page.click('[data-testid="boolean-op-union"]');
await settle();

const expandBtn = page.locator(`[data-layer-row="${boolEl.id}"] button`).first();
if (await expandBtn.isVisible()) {
  await expandBtn.click();
  await settle();
}
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("r2"));
await settle();

const overlayWireCount = await page.locator('[data-boolean-child-wireframe="r2"]').count();
const overlayParentCount = await page.locator(`[data-boolean-parent-outline="${boolEl.id}"]`).count();
check(
  "Selecting a child inside boolean renders wireframe child & parent outline overlay",
  overlayWireCount === 1 && overlayParentCount === 1,
  `wire=${overlayWireCount}, parent=${overlayParentCount}`
);

const wireBox = await page.locator('[data-boolean-child-wireframe="r2"]').boundingBox();
if (wireBox) {
  const sx = wireBox.x + wireBox.width / 2;
  const sy = wireBox.y + wireBox.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 40, sy, { steps: 5 });
  await page.mouse.up();
  await settle();
}
const afterChildDrag = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  return { width: el?.width, r2x: el?.children?.find((c) => c.id === "r2")?.x };
}, boolEl.id);
check(
  "Dragging a boolean child on canvas updates compiled parent width live",
  afterChildDrag.width > 195,
  JSON.stringify(afterChildDrag)
);

await page.evaluate(() => window.__FISH_BRIDGE__.undo());
await settle();
const afterUndoDrag = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  return { width: el?.width };
}, boolEl.id);
check(
  "Undo after moving boolean child restores exact boolean group bounds",
  Math.abs(afterUndoDrag.width - 180) < 0.5,
  JSON.stringify(afterUndoDrag)
);

await page.evaluate((id) => window.__FISH_BRIDGE__.selectElements([id]), boolEl.id);
await settle();
const mrHandle = await page.locator('[data-resize-handle="mr"]').boundingBox();
if (mrHandle) {
  const hx = mrHandle.x + mrHandle.width / 2;
  const hy = mrHandle.y + mrHandle.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(hx + 60, hy, { steps: 5 });
  await page.mouse.up();
  await settle();
}
const afterResize = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  return { width: el?.width, cWidths: el?.children?.map((c) => c.width) };
}, boolEl.id);
check(
  "Resizing BooleanElement scales children proportionally without destroying children",
  afterResize.width > 200 && afterResize.cWidths?.length === 2 && afterResize.cWidths[0] > 125,
  JSON.stringify(afterResize)
);

await page.evaluate((id) => {
  const els = window.__FISH_BRIDGE__.getElements();
  window.__FISH_BRIDGE__.setElements(
    els.map((e) => (e.id === id ? { ...e, borderRadius: 10 } : e))
  );
}, boolEl.id);
await settle();
const roundedState = await page.evaluate((id) => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === id);
  const d = window.__FISH_BRIDGE__.getNodeInfo(id)?.shapePathD || "";
  return { borderRadius: el?.borderRadius, hasCurve: /[CQ]/i.test(d) };
}, boolEl.id);
check(
  "Boolean borderRadius produces curved SVG outline while remaining type boolean",
  roundedState.borderRadius === 10 && roundedState.hasCurve,
  JSON.stringify(roundedState)
);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElements(["holeA", "holeB"]));
await settle();
await page.click('[aria-label="Boolean operations"]');
await settle();
await page.click('button:has-text("Subtract Selection")');
await settle();

const holeBoolId = await page.evaluate(() => {
  const els = window.__FISH_BRIDGE__.getElements();
  const h = els.find((e) => e.type === "boolean" && e.children?.some((c) => c.id === "holeB"));
  return h?.id ?? null;
});
const holeScreenBox = holeBoolId
  ? await page.evaluate((id) => window.__FISH_BRIDGE__.getScreenBox(id), holeBoolId)
  : null;
if (holeScreenBox) {
  const cx = holeScreenBox.left + holeScreenBox.width / 2;
  const cy = holeScreenBox.top + holeScreenBox.height / 2;
  await page.mouse.dblclick(cx, cy);
  await settle();
}
const afterHoleDblClick = await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds());
check(
  "Double-clicking subtracted hole drills down and selects inner operand",
  afterHoleDblClick.includes("holeB"),
  JSON.stringify(afterHoleDblClick)
);

await page.evaluate((id) => window.__FISH_BRIDGE__.selectElements([id]), boolEl.id);
await settle();
await page.click('[data-testid="boolean-flatten"]');
await settle();
const flattened = await page.evaluate((id) => window.__FISH_BRIDGE__.getElements().find((e) => e.id === id), boolEl.id);
check(
  "Flatten converts BooleanElement to permanent PathElement without children",
  flattened && flattened.type === "path" && !flattened.children,
  JSON.stringify(flattened ? { type: flattened.type, hasKids: Boolean(flattened.children) } : null)
);

await page.evaluate((id) => window.__FISH_BRIDGE__.selectElements([id]), holeBoolId);
await settle();
await page.keyboard.press("Meta+Shift+g");
await settle();
const afterMetaUngroup = await page.evaluate(() => window.__FISH_BRIDGE__.getElements().map((e) => ({ id: e.id, type: e.type })));
if (afterMetaUngroup.some((e) => e.id === holeBoolId)) {
  await page.keyboard.press("Control+Shift+g");
  await settle();
}
const finalElements = await page.evaluate(() => window.__FISH_BRIDGE__.getElements().map((e) => ({ id: e.id, type: e.type })));
check(
  "Ungroup dissolves boolean group back into top-level operand shapes",
  !finalElements.some((e) => e.id === holeBoolId) &&
    finalElements.some((e) => e.id === "holeA") &&
    finalElements.some((e) => e.id === "holeB"),
  JSON.stringify(finalElements)
);

check("Zero uncaught page errors", errors.length === 0, errors.join(" | "));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
