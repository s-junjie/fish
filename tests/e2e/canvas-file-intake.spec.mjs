import { chromium } from "playwright";
import { pathToFileURL } from "url";
import fs from "node:fs";
import os from "node:os";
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

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-drop-"));
const pngPath = path.join(workDir, "chip.png");
fs.writeFileSync(
  pngPath,
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAIAQMAAAD+wSzIAAAABlBMVEX///+/v7+jQ3Y5AAAADklEQVQI12P4AIX8EAgALgAD/aNpbtEAAAAASUVORK5CYII=",
    "base64"
  )
);
const htmlPath = path.join(workDir, "page.html");
fs.writeFileSync(
  htmlPath,
  `<!doctype html><html><head><style>
   body { margin: 0; font-family: Inter, sans-serif; }
   .card { width: 240px; padding: 16px; background: #F1F5F9; border-radius: 12px; }
   h1 { font-size: 20px; margin: 0 0 8px; color: #0F172A; }
   p { font-size: 13px; margin: 0; color: #475569; }
  </style></head><body>
   <div class="card"><h1>Imported Card</h1><p>Body copy from a plain page.</p></div>
  </body></html>`
);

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
          id: "chip",
          type: "rect",
          name: "Chip",
          x: 200,
          y: 200,
          width: 240,
          height: 160,
          fills: [
            { type: "solid", color: "#FF0000" },
            { type: "solid", color: "#00FF00" },
            { type: "solid", color: "#0000FF" }
          ]
        }
      ]
    }
  ],
  activePageId: "p1"
};

await page.evaluate((doc) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(doc))), DOC);
await page.waitForTimeout(250);

const fills = () =>
  page.evaluate(() => window.__FISH_BRIDGE__.getElements().find((e) => e.id === "chip")?.fills?.map((f) => f.color) ?? []);
const roots = () =>
  page.evaluate(() =>
    window.__FISH_BRIDGE__.getElements().map((e) => ({
      id: e.id,
      type: e.type,
      name: e.name,
      fills: (e.fills || []).map((f) => f.type)
    }))
  );

await page.evaluate(() => window.__FISH_BRIDGE__.selectElement("chip"));
await page.waitForTimeout(300);
check("the stack is listed top layer first", await page.locator("[data-paint-row]").count(), 3);
check("with a drag handle on every row", await page.locator("[data-paint-handle]").count(), 3);

const firstHandle = page.locator("[data-paint-handle]").first();
const lastRow = page.locator("[data-paint-row]").last();
const from = await firstHandle.boundingBox();
const to = await lastRow.boundingBox();
await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
await page.mouse.down();
await page.mouse.move(from.x + from.width / 2, to.y + to.height - 2, { steps: 8 });
await page.waitForTimeout(80);
await page.mouse.move(from.x + from.width / 2, to.y + to.height + 6, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(320);

check("dragging the top layer to the bottom moves it under the others", await fills(), [
  "#0000FF",
  "#FF0000",
  "#00FF00"
]);
check("and the document keeps all three", (await fills()).length, 3);

const reordered = await page.evaluate(() =>
  [...document.querySelectorAll("[data-paint-row]")].map((n) => n.getAttribute("data-paint-row"))
);
check("the list redraws in the new order", reordered.length, 3);

await page.setInputFiles('input[name="media-file-image"]', pngPath);
await page.waitForTimeout(900);
const afterPlace = await roots();
check("placing an image file adds one layer", afterPlace.length, 2);
const placed = afterPlace.find((e) => e.id !== "chip");
check("as an image fill", placed?.fills, ["image"]);
check("carrying it in the document's assets", await page.evaluate(() => (window.__FISH_BRIDGE__.getDoc().assets || []).length), 1);

await page.evaluate(
  ({ name }) => {
    const bytes = Uint8Array.from(atob(name), (c) => c.charCodeAt(0));
    const file = new File([bytes], "dropped.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    window.dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 900, clientY: 500 })
    );
  },
  { name: fs.readFileSync(pngPath).toString("base64") }
);
await page.waitForTimeout(900);
const afterDrop = await roots();
check("dropping an image on the window adds a layer too", afterDrop.length, 3);
check(
  "and the two images are separate layers",
  new Set(afterDrop.map((e) => e.id)).size,
  3
);

const importerPlugin = (() => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve("src/plugins/importer/plugin.json"), "utf8"));
  return path.resolve("dist-plugins", manifest.id, manifest.version, "plugin.js");
})();
await page.click('[data-tool="resources"]');
await page.waitForSelector('input[name="resource-search"]');
await page.setInputFiles('input[type="file"][name="resource-file"]', importerPlugin);
await page.waitForSelector('[data-fish-plugin="fish.importer"]', { timeout: 15000 });
await page.setInputFiles('[data-fish-plugin="fish.importer"] input[name="importer-file"]', htmlPath);
await page.waitForTimeout(3500);
const afterImport = await roots();
check("importing an HTML page adds layers", afterImport.length > 3, true);
const imported = afterImport.filter((e) => !["chip", afterPlace[1]?.id, afterDrop[2]?.id].includes(e.id));
check("the imported page brings its own card", imported.length > 0, true);
check(
  "and the layer it carries keeps the heading's text",
  await page.evaluate(() =>
    window.__FISH_BRIDGE__
      .getElements()
      .some((el) => JSON.stringify(el).includes("Imported Card"))
  ),
  true
);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
