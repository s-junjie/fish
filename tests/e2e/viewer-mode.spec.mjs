import { chromium } from "playwright";
import { pathToFileURL } from "url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const shell = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  results.push({ name, ok, actual, expected });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  -> ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`}`);
};

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
  pages: [
    {
      id: "p1",
      name: "Home",
      canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
      children: [
        {
          id: "hero",
          type: "frame",
          name: "Hero",
          x: 100,
          y: 100,
          width: 600,
          height: 400,
          fills: [{ type: "solid", color: "#E2E8F0" }],
          children: [
            {
              id: "hero_title",
              type: "text",
              name: "Title",
              x: 40,
              y: 40,
              width: 400,
              height: 60,
              content: "Watch this deck",
              style: { fontFamily: "Inter", fontSize: 40, color: "#0F172A" }
            }
          ]
        }
      ]
    },
    {
      id: "p2",
      name: "About",
      canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
      children: [
        {
          id: "about_mark",
          type: "rect",
          name: "About mark",
          x: 200,
          y: 200,
          width: 300,
          height: 200,
          fills: [{ type: "solid", color: "#1B72FE" }]
        }
      ]
    }
  ],
  activePageId: "p1"
};

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-viewer-"));
const shellHtml = fs.readFileSync(shell, "utf8");
const withDoc = shellHtml.replace(
  /<script id="design-doc" type="application\/json"><\/script>/,
  `<script id="design-doc" type="application/json">${JSON.stringify(DOC)}</script>`
);
if (withDoc === shellHtml) throw new Error("could not find the empty design-doc block to seed");

const viewerPath = path.join(workDir, "viewer.html");
fs.writeFileSync(viewerPath, withDoc, "utf8");
const readOnlyPath = path.join(workDir, "read-only.html");
fs.writeFileSync(
  readOnlyPath,
  withDoc.replace("</head>", '<meta name="fish:policy" content="read-only"></head>'),
  "utf8"
);
const presentationPath = path.join(workDir, "presentation.html");
fs.writeFileSync(
  presentationPath,
  withDoc.replace("</head>", '<meta name="fish:policy" content="presentation"></head>'),
  "utf8"
);

const browser = await chromium.launch();
const errors = [];
const open = async (file, query = "") => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto(pathToFileURL(file).href + query);
  await page.waitForSelector("[data-viewer-stage]");
  await page.waitForTimeout(700);
  return page;
};

const cameraOf = (page) =>
  page.evaluate(() => {
    const svg = document.querySelector("[data-viewer-stage] > svg");
    const transform = getComputedStyle(svg).transform;
    if (transform === "none") return { zoom: 1, x: 0, y: 0 };
    const m = /matrix\(([^)]+)\)/.exec(transform);
    const parts = m ? m[1].split(",").map(Number) : [1, 0, 0, 1, 0, 0];
    return { zoom: Math.round(parts[0] * 1000) / 1000, x: Math.round(parts[4]), y: Math.round(parts[5]) };
  });

const viewer = await open(viewerPath, "?view=viewer");
check("the viewer draws its own stage", await viewer.locator("[data-viewer-stage]").count(), 1);
check("and paints the page", await viewer.locator('[data-element-id="hero"]').count(), 1);
check("without the editor's inspector", await viewer.locator('[data-ui-panel="right"]').count(), 0);
check("or its tool dock", await viewer.locator('[data-ui-panel="dock"]').count(), 0);

const fitted = await cameraOf(viewer);
check("the board is fitted to the window", fitted.zoom > 0.1 && fitted.zoom < 4, true);

await viewer.click('[aria-label="Zoom out"]');
await viewer.waitForTimeout(300);
const zoomedOut = await cameraOf(viewer);
check("the zoom-out button pulls the camera back", zoomedOut.zoom < fitted.zoom, true);

await viewer.click('[aria-label="Zoom in"]');
await viewer.waitForTimeout(300);
check("and zoom-in pushes it forward again", (await cameraOf(viewer)).zoom > zoomedOut.zoom, true);

await viewer.click('[aria-label="Fit to screen"]');
await viewer.waitForTimeout(300);
check("fit restores the framed view", (await cameraOf(viewer)).zoom, fitted.zoom);

const before = await cameraOf(viewer);
const stageBox = await viewer.locator("[data-viewer-stage]").boundingBox();
await viewer.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
await viewer.mouse.down();
await viewer.mouse.move(stageBox.x + stageBox.width / 2 + 120, stageBox.y + stageBox.height / 2 + 60, { steps: 10 });
await viewer.mouse.up();
await viewer.waitForTimeout(300);
const dragged = await cameraOf(viewer);
check("dragging the stage pans it", dragged.x !== before.x && dragged.y !== before.y, true);
check("and does not change the zoom", dragged.zoom, before.zoom);

await viewer.click('[aria-label="Fit to screen"]');
await viewer.waitForTimeout(300);
const target = await viewer.locator('[data-element-id="hero"]').boundingBox();
await viewer.mouse.dblclick(target.x + target.width / 2, target.y + target.height / 2);
await viewer.waitForTimeout(400);
check("double-clicking reads the board at 100%", (await cameraOf(viewer)).zoom, 1);

await viewer.click('[aria-label="Pages"]');
await viewer.waitForTimeout(300);
check("the page list opens", await viewer.locator("[data-viewer-stage]").count(), 1);
const pageCount = await viewer.locator("button:has-text('About')").count();
check("with a row per page", pageCount >= 1, true);
await viewer.locator("button:has-text('About')").first().click();
await viewer.waitForTimeout(500);
check("choosing one swaps the board", await viewer.locator('[data-element-id="about_mark"]').count(), 1);
check("and takes the old page away", await viewer.locator('[data-element-id="hero"]').count(), 0);

await viewer.click('[aria-label="Pages"]');
await viewer.waitForTimeout(250);
await viewer.locator("button:has-text('Home')").first().click();
await viewer.waitForTimeout(400);
await viewer.click('[aria-label="Present"]');
await viewer.waitForTimeout(700);
check("the present button starts the deck", await viewer.locator("[data-present-stage]").count(), 1);
check("and the deck offers its exit", await viewer.locator("[data-present-exit]").count(), 1);
await viewer.keyboard.press("Escape");
await viewer.waitForTimeout(400);
check("escape leaves the deck", await viewer.locator("[data-present-stage]").count(), 0);
check("and the viewer is still there", await viewer.locator("[data-viewer-stage]").count(), 1);
await viewer.close();

const readOnly = await open(readOnlyPath);
check("a read-only file boots straight into the viewer", await readOnly.locator("[data-viewer-stage]").count(), 1);
check("and says why it is not editable", await readOnly.locator("text=Read only").count(), 1);
await readOnly.close();

const presentation = await open(presentationPath);
await presentation.waitForSelector('[data-present-stage="true"]');
check(
  "a presentation file boots into the deck, not the board",
  await presentation.locator('[data-present-stage="true"]').count(),
  1
);
check(
  "and paints the first slide",
  await presentation.locator('[data-present-stage="true"] [data-element-id="hero"]').count(),
  1
);
check("but offers no way out of it", await presentation.locator("[data-present-exit]").count(), 0);
await presentation.keyboard.press("Escape");
await presentation.waitForTimeout(400);
check(
  "escape does not leave a presentation file",
  await presentation.locator('[data-present-stage="true"]').count(),
  1
);
await presentation.close();

const canvasOnlyPage = await browser.newPage({ viewport: { width: 1200, height: 800 } });
canvasOnlyPage.on("pageerror", (e) => errors.push(String(e)));
await canvasOnlyPage.goto(pathToFileURL(viewerPath).href + "?view=canvas");
await canvasOnlyPage.waitForSelector('[data-element-id="hero"]');
await canvasOnlyPage.waitForTimeout(500);
check("canvas-only paints the page too", await canvasOnlyPage.locator('[data-element-id="hero"]').count(), 1);
check("without the editor's panels", await canvasOnlyPage.locator('[data-ui-panel="right"]').count(), 0);
check("and without the tool dock", await canvasOnlyPage.locator('[data-ui-panel="dock"]').count(), 0);
check("or the title bar", await canvasOnlyPage.locator("[data-title-bar]").count(), 0);
await canvasOnlyPage.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
