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

const rect = (id, x, y, w, h, extra = {}) => ({
  id,
  type: "rect",
  name: id,
  x,
  y,
  width: w,
  height: h,
  fills: [{ type: "solid", color: "#3B82F6" }],
  ...extra
});

const applySetup = (elements) =>
  page.evaluate((els) => {
    const bridge = window.__FISH_BRIDGE__;
    const base = bridge.getDoc();
    bridge.setElements(els, { canvas: { ...base.canvas, width: 4000, height: 3000 } });
  }, elements);

const paintsNode = (id) =>
  page.evaluate((elId) => window.__FISH_BRIDGE__.getPaintedIds().includes(elId), id);
const hasMissingPlaceholder = () =>
  page.evaluate(() => {
    const bridge = window.__FISH_BRIDGE__;
    return bridge.getPaintedIds().some((id) => {
      const node = bridge.getNodeInfo(id);
      return node && node.fills.some((f) => typeof f.color === "string" && f.color.toLowerCase().includes("239, 68, 68"));
    });
  });

const readView = () =>
  page.evaluate(() => {
    const svg = document.querySelector("[data-canvas-root] svg");
    const box = svg.parentElement.getBoundingClientRect();
    const m = /translate\((-?[\d.]+), (-?[\d.]+)\) scale\(([\d.]+)\)/.exec((() => { const s = document.querySelector("[data-stage-transform]"); const a = s && s.getAttribute("transform"); if (a) return a; const svg = s && s.ownerSVGElement; const t = svg ? getComputedStyle(svg).transform : ""; const m = /matrix\(([\d.eE+-]+), 0, 0, ([\d.eE+-]+), ([\d.eE+-]+), ([\d.eE+-]+)\)/.exec(t); return m ? "translate(" + m[3] + ", " + m[4] + ") scale(" + m[1] + ")" : null; })());
    return {
      pan: { x: parseFloat(m[1]), y: parseFloat(m[2]) },
      zoom: parseFloat(m[3]),
      rect: { left: box.left, top: box.top }
    };
  });
const toScreen = async (wx, wy) => {
  const v = await readView();
  return { x: v.rect.left + v.pan.x + wx * v.zoom, y: v.rect.top + v.pan.y + wy * v.zoom };
};
const settle = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const findIn = (id) =>
  page.evaluate(
    (elId) => {
      const find = (list) => {
        for (const el of list) {
          if (el.id === elId) return el;
          const hit = find(el.children || []);
          if (hit) return hit;
        }
        return null;
      };
      return find(window.__FISH_BRIDGE__.getElements()) ?? null;
    },
    id
  );
const rightClickWorld = async (wx, wy) => {
  const p = await toScreen(wx, wy);
  await page.mouse.click(p.x, p.y, { button: "right" });
  await settle();
};
const menuItems = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-context-item]")].map(
      (n) => `${n.getAttribute("data-context-item")}${n.disabled ? ":off" : ""}`
    )
  );
const clickItem = async (id) => {
  await page.click(`[data-context-item="${id}"]`);
  await settle();
};
const select = async (id) => {
  await page.evaluate((elId) => window.__FISH_BRIDGE__.selectElement(elId), id);
  await settle();
};

await applySetup([
  rect("a", 300, 300, 120, 80, { fills: [{ type: "solid", color: "#FF0000" }], borderRadius: 12 }),
  rect("b", 600, 300, 120, 80, { fills: [{ type: "solid", color: "#00FF00" }] }),
  {
    id: "comp1",
    type: "component",
    name: "Chip",
    x: 900,
    y: 300,
    width: 120,
    height: 80,
    children: [rect("comp1_label", 12, 20, 60, 40)]
  },
  { id: "inst1", type: "instance", name: "Chip", componentId: "comp1", x: 900, y: 500, width: 120, height: 80 }
]);
await settle();
await select("a");
check("nothing is open before a right-click", await page.locator("[data-context-menu]").count(), 0);
await rightClickWorld(360, 340);
check("right-clicking a layer opens the menu", await page.locator("[data-context-menu]").count(), 1);
const onLayer = await menuItems();
check(
  "it lists the clipboard, the properties and the structure commands, in that order",
  onLayer,
  [
    "cut",
    "copy",
    "paste:off",
    "duplicate",
    "copyAsPng",
    "copyStyle",
    "pasteStyle:off",
    "group",
    "ungroup:off",
    "createSection",
    "flatten",
    "bringToFront",
    "sendToBack",
    "toggleMask",
    "createComponent",
    "lock",
    "delete"
  ]
);
check("paste is off with an empty clipboard", onLayer.includes("paste:off"), true);
check("paste properties is off with nothing copied", onLayer.includes("pasteStyle:off"), true);
check("a plain shape is not offered detach", onLayer.includes("detachInstance"), false);

await page.keyboard.press("Escape");
await settle();
check("escape closes the menu", await page.locator("[data-context-menu]").count(), 0);

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement(""));
await settle();
await rightClickWorld(200, 520);
check("empty canvas still opens the menu", await page.locator("[data-context-menu]").count(), 1);
check("and with nothing selected it offers paste only", await menuItems(), ["paste:off", "pasteStyle:off"]);
await page.keyboard.press("Escape");
await settle();

await select("a");
await rightClickWorld(960, 540);
check("a right-click does not change the selection", await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds()), ["a"]);
check(
  "and the menu is still the selected layer's, not the one under the pointer",
  (await menuItems()).includes("detachInstance"),
  false
);
await page.keyboard.press("Escape");
await settle();

await select("inst1");
await rightClickWorld(960, 540);
check("selecting an instance offers detach", (await menuItems()).includes("detachInstance"), true);
await clickItem("detachInstance");
const detached = await findIn("inst1");
check("detaching from the menu turned the instance into a frame", detached.type, "frame");
check("keeping the id the instance had", detached.id, "inst1");
check("and the children it hands over are real nodes, not derived clones", detached.children.map((c) => c.__instanceId ?? null), [null]);

await select("a");
await page.locator('[data-layer-id="b"]').click({ button: "right" });
await settle();
check("right-clicking a layer row opens the menu", await page.locator("[data-context-menu]").count(), 1);
check("and it does not select the row", await page.evaluate(() => window.__FISH_BRIDGE__.getSelectedIds()), ["a"]);
await page.keyboard.press("Escape");
await settle();

await select("a");
await rightClickWorld(360, 340);
await clickItem("copyStyle");
check("the menu closes after a command", await page.locator("[data-context-menu]").count(), 0);
await select("b");
await rightClickWorld(660, 340);
check("paste properties is on once something is copied", (await menuItems()).includes("pasteStyle"), true);
await clickItem("pasteStyle");

const painted = await findIn("b");
check("pasted properties carry the fill", painted.fills, [{ type: "solid", color: "#FF0000" }]);
check("pasted properties carry the corner radius", painted.borderRadius, 12);
check("pasted properties leave the geometry alone", [painted.x, painted.y, painted.width, painted.height], [600, 300, 120, 80]);

await applySetup([
  rect("a", 300, 300, 120, 80, { fills: [{ type: "solid", color: "#FF0000" }], borderRadius: 12 }),
  rect("b", 600, 300, 120, 80, { fills: [{ type: "solid", color: "#00FF00" }] }),
  rect("c", 900, 300, 120, 80, { fills: [{ type: "solid", color: "#0000FF" }] })
]);
await settle();
await select("a");
await select("a");
const pressOptionCmd = (letter, dead) =>
  page.evaluate(
    ({ l, k }) => window.dispatchEvent(
      new KeyboardEvent("keydown", { key: k, code: `Key${l}`, metaKey: true, altKey: true, bubbles: true, cancelable: true })
    ),
    { l: letter, k: dead }
  );
await pressOptionCmd("C", "\u00e7"); // ç
await settle();
await select("c");
await pressOptionCmd("V", "\u221a"); // √
await settle();
check("the ⌥⌘C / ⌥⌘V shortcuts work with the characters macOS sends", (await findIn("c")).fills, [
  { type: "solid", color: "#FF0000" }
]);
check("and the corner radius came with it", (await findIn("c")).borderRadius, 12);

await applySetup([
  rect("a", 300, 300, 120, 80),
  rect("locked", 600, 300, 120, 80, { locked: true }),
  rect("lockedByKey", 900, 300, 120, 80, { locked: true })
]);
await settle();
await page.locator('[data-layer-id="locked"]').click();
await settle();
await page.locator('[data-layer-id="locked"]').click({ button: "right" });
await settle();
const onLocked = await menuItems();
check("a locked layer still gets a menu", onLocked.includes("copy"), true);
check("copy stays available on it", onLocked.includes("copy:off"), false);
check("cut is off on a locked layer", onLocked.includes("cut:off"), true);
check("delete is available on a locked layer", onLocked.includes("delete:off"), false);
check(
  "the lock command offers the unlock",
  (await page.locator('[data-context-item="lock"] span').first().textContent()).trim(),
  "Unlock"
);
await clickItem("delete");
check("deleting a locked layer from the panel removes it", await findIn("locked"), null);
check("the unlocked neighbour stays", Boolean(await findIn("a")), true);
await page.locator('[data-layer-id="lockedByKey"]').click();
await settle();
await page.keyboard.press("Delete");
await settle();
check("the Delete key removes a locked layer selected in the panel", await findIn("lockedByKey"), null);

await applySetup([
  {
    id: "comp1",
    type: "component",
    name: "Button",
    x: 300,
    y: 600,
    width: 200,
    height: 80,
    children: [rect("comp1_label", 20, 20, 120, 40, { fills: [{ type: "solid", color: "#FFFFFF" }] })]
  },
  { id: "inst1", type: "instance", name: "Button", componentId: "comp1", x: 700, y: 600, width: 200, height: 80 }
]);
await settle();
check("the instance paints its master", await paintsNode("inst1_comp1_label"), true);

await select("comp1");
await rightClickWorld(400, 640);
await clickItem("cut");
check("the cut removed the master from the document", await findIn("comp1"), null);
check("the instance keeps painting its master through the cut", await paintsNode("inst1_comp1_label"), true);
check("and never shows the missing-master placeholder", await hasMissingPlaceholder(), false);

const PASTE_KEY = process.platform === "darwin" ? "Meta+V" : "Control+v";
await page.keyboard.press(PASTE_KEY);
await settle();
const back = await findIn("comp1");
check("the paste brings the master back", Boolean(back), true);
check("with the id every instance links to", back.id, "comp1");
check("at the position it was cut from", [back.x, back.y], [300, 600]);
check("the instance paints its master again", await paintsNode("inst1_comp1_label"), true);
check("and the placeholder is gone", await hasMissingPlaceholder(), false);

await page.keyboard.press(PASTE_KEY);
await settle();
const afterRepeat = await page.evaluate(() => {
  const els = window.__FISH_BRIDGE__.getElements();
  return {
    masters: els.filter((e) => e.type === "component").length,
    instances: els.filter((e) => e.type === "instance").map((e) => ({ id: e.id, componentId: e.componentId }))
  };
});
check("a repeat paste does not mint a second main component", afterRepeat.masters, 1);
check("it pastes an instance of the master instead", afterRepeat.instances.length, 2);
check("pointing at the master that is there", afterRepeat.instances[1].componentId, "comp1");
check("and the document still has one id per node", await page.evaluate(() => {
  const ids = [];
  const walk = (list) => list.forEach((el) => { ids.push(el.id); walk(el.children || []); });
  walk(window.__FISH_BRIDGE__.getElements());
  return new Set(ids).size === ids.length;
}), true);

await applySetup([
  {
    id: "comp1",
    type: "component",
    name: "Button",
    x: 300,
    y: 600,
    width: 200,
    height: 80,
    children: [rect("comp1_label", 20, 20, 120, 40)]
  },
  { id: "inst1", type: "instance", name: "Button", componentId: "comp1", x: 700, y: 600, width: 200, height: 80 }
]);
await settle();
await select("comp1");
await page.keyboard.press("Backspace");
await settle();
check(
  "deleting a live master says the instances kept their last known definition",
  await page.locator("text=/last known definition/").count() > 0,
  true
);
check("and the instances really still paint", await paintsNode("inst1_comp1_label"), true);

await applySetup([
  {
    id: "comp1",
    type: "component",
    name: "Chip",
    x: 300,
    y: 600,
    width: 200,
    height: 80,
    children: [rect("comp1_label", 20, 20, 120, 40, { borderRadius: 8 })]
  },
  { id: "inst1", type: "instance", name: "Chip", componentId: "comp1", x: 700, y: 600, width: 200, height: 80 }
]);
await settle();
check("the instance paints the child it projects", await paintsNode("inst1_comp1_label"), true);

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
const insideInstance = await menuItems();
check(
  "an instance's child gets the whole command set, not the paste-only menu",
  insideInstance.length >= 14,
  true
);
check("copy is on for it", insideInstance.includes("copy:off"), false);
check("copy as PNG is on for it", insideInstance.includes("copyAsPng:off"), false);
check("copy properties is on for it", insideInstance.includes("copyStyle:off"), false);
check("tracing it back to the master is on for it", insideInstance.includes("goToMainComponent"), true);
check("and it is not offered as a new main component", insideInstance.includes("createComponent"), false);
for (const id of ["cut", "duplicate", "group", "ungroup", "bringToFront", "sendToBack"]) {
  check(`nothing offers ${id} on a layer the instance places`, insideInstance.includes(`${id}:off`), true);
}
check(
  "no row that writes into the tree is left switched on",
  insideInstance
    .filter((row) => !row.endsWith(":off"))
    .filter(
      (id) =>
        !["copy", "copyAsPng", "copyStyle", "paste", "pasteStyle", "goToMainComponent", "lock", "delete"].includes(id)
    ),
  []
);

const overrideFor = (property) =>
  page.evaluate((prop) => {
    const inst = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "inst1");
    const ov = (inst.overrides ?? []).find((o) => o.property === prop);
    return ov ? [ov.targetId, ov.property, ov.value] : null;
  }, property);

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
check("lock is on for it", (await menuItems()).includes("lock:off"), false);
await clickItem("lock");
check("locking one writes the lock onto the instance", await overrideFor("locked"), ["comp1_label", "locked", true]);
await rightClickWorld(200, 520);
check(
  "and the row now offers to release it",
  (await page.locator('[data-context-item="lock"] span').first().textContent()).trim(),
  "Unlock"
);
await clickItem("lock");
check("the second click releases it instead of locking again", await overrideFor("locked"), [
  "comp1_label",
  "locked",
  false
]);

await applySetup([
  rect("src", 300, 900, 88, 24, { fills: [{ type: "solid", color: "#F97316" }], opacity: 0.4 }),
  rect("dst", 500, 900, 64, 20, { fills: [{ type: "solid", color: "#10B981" }] }),
  {
    id: "comp1",
    type: "component",
    name: "Chip",
    x: 300,
    y: 600,
    width: 200,
    height: 80,
    children: [rect("comp1_label", 20, 20, 120, 40, { borderRadius: 8 })]
  },
  { id: "inst1", type: "instance", name: "Chip", componentId: "comp1", x: 700, y: 600, width: 200, height: 80 }
]);
await settle();

await select("src");
await rightClickWorld(320, 910);
await clickItem("copyStyle");

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
check("paste properties is on for a layer the instance places", (await menuItems()).includes("pasteStyle:off"), false);
await clickItem("pasteStyle");
check("it lands as a fill on the instance", await overrideFor("fills"), [
  "comp1_label",
  "fills",
  [{ type: "solid", color: "#F97316" }]
]);
check("and so does the opacity that came with it", await overrideFor("opacity"), [
  "comp1_label",
  "opacity",
  0.4
]);
check(
  "the master's own child keeps its fill",
  await page.evaluate(() => {
    const master = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "comp1");
    return master.children[0].fills;
  }),
  [{ type: "solid", color: "#3B82F6" }]
);
const projectedPaint = await page.evaluate(() => {
  const node = window.__FISH_BRIDGE__.getNodeInfo("inst1_comp1_label");
  if (!node) return null;
  const fill = node.fills.find((f) => typeof f.color === "string");
  return {
    fill: fill ? fill.color.toLowerCase() : null,
    opacity: String(node.opacity)
  };
});
check("the canvas repaints it in the source's colour", projectedPaint.fill, "#f97316");
check("and carries the pasted opacity", projectedPaint.opacity, "0.4");

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
await clickItem("copyStyle");
await select("dst");
await rightClickWorld(520, 910);
await clickItem("pasteStyle");
check("and copies back out of the instance", await page.evaluate(() => {
  const el = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "dst");
  return { fills: el.fills, opacity: el.opacity };
}), { fills: [{ type: "solid", color: "#F97316" }], opacity: 0.4 });

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
await clickItem("copy");
await page.evaluate(() => window.__FISH_BRIDGE__.selectElement(""));
await page.keyboard.press(PASTE_KEY);
await settle();
const pastedChild = await page.evaluate(() => {
  const els = window.__FISH_BRIDGE__.getElements();
  return els
    .filter((e) => e.type === "rect" && e.width === 120 && e.height === 40)
    .map((e) => ({ x: e.x, y: e.y, radius: e.borderRadius, derived: e.__instanceId ?? null }));
});
check(
  "the copy is a node of its own, not filed at the page origin",
  pastedChild.length === 1 && !(pastedChild[0].x === 0 && pastedChild[0].y === 0),
  true
);
check("it kept the master's corner radius", pastedChild[0]?.radius, 8);
check("and it is a real node, not a clone that refuses every edit", pastedChild[0]?.derived, null);
check("the instance still paints its own child", await paintsNode("inst1_comp1_label"), true);
check(
  "and no second instance was minted",
  await page.evaluate(() => window.__FISH_BRIDGE__.getElements().filter((e) => e.type === "instance").length),
  1
);

await select("inst1_comp1_label");
await settle();
await page.locator('[data-layer-id="inst1_comp1_label"]').click({ button: "right" });
await settle();
check("the layer-panel row offers copy too", (await menuItems()).includes("copy:off"), false);
await page.keyboard.press("Escape");
await settle();

await select("inst1_comp1_label");
await rightClickWorld(200, 520);
check("delete is on for it", (await menuItems()).includes("delete:off"), false);
await clickItem("delete");
check("deleting one hides it inside this instance only", await overrideFor("visible"), [
  "comp1_label",
  "visible",
  false
]);
check("and the canvas stops painting it", await paintsNode("inst1_comp1_label"), false);
check(
  "while the master still carries it",
  await page.evaluate(() => {
    const master = window.__FISH_BRIDGE__.getElements().find((e) => e.id === "comp1");
    return (master.children ?? []).map((c) => c.id);
  }),
  ["comp1_label"]
);

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.ok ? "" : `  -> ${JSON.stringify(r.actual)} (expected ${JSON.stringify(r.expected)})`}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
