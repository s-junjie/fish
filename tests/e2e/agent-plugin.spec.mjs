import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openLeftPanel } from "./_support/open-left-panel.mjs";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const agentBundle = path.resolve(process.cwd(), "dist-plugins/fish.agent/1.0.0/plugin.js");
const iconsBundle = path.resolve(process.cwd(), "dist-plugins/fish.icons/1.1.0/plugin.js");

if (!fs.existsSync(agentBundle) || !fs.existsSync(iconsBundle)) {
  console.error("missing built plugin bundles — run npm run plugin:build");
  process.exit(1);
}

const results = [];
const pageErrors = [];
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  results.push({ name, ok: Boolean(ok) });
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-agent-e2e-"));
const docHtml = path.join(dir, "agent-e2e.html");
fs.copyFileSync(html, docHtml);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
const page = await context.newPage();
page.on("pageerror", (e) => pageErrors.push(String(e)));

await page.route("https://openrouter.ai/api/v1/models", async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      data: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", architecture: { input_modalities: ["text", "image"] } },
        { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", architecture: { input_modalities: ["text", "image"] } }
      ]
    })
  });
});

await page.route("https://openrouter.ai/api/v1/chat/completions", async (route) => {
  const reqBody = route.request().postDataJSON();
  // Continuation turns end with the tool result; the initial turn ends with the
  // user message even though earlier tool exchanges stay in the history.
  const msgs = Array.isArray(reqBody?.messages) ? reqBody.messages : [];
  const hasToolResult = msgs[msgs.length - 1]?.role === "tool";
  const isWeatherBuild = JSON.stringify(reqBody?.messages ?? []).includes("weather card");
  let sse;
  if (hasToolResult) {
    sse = isWeatherBuild
      ? 'data: {"choices":[{"delta":{"content":"Created weather artboard."}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":140,"completion_tokens":35,"total_tokens":175}}\n\ndata: [DONE]\n\n'
      : 'data: {"choices":[{"delta":{"content":"Updated @rect_ai to warm amber."}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":140,"completion_tokens":35,"total_tokens":175}}\n\ndata: [DONE]\n\n';
  } else if (isWeatherBuild) {
    const weatherOps = {
      ops: [
        { op: "create-token", name: "bg", value: "#0F172A" },
        { op: "create-token", name: "ink", value: "#F8FAFC" },
        {
          op: "insert",
          position: "side-by-side",
          element: {
            id: "weather_today",
            type: "frame",
            name: "Weather / Today",
            width: 390,
            height: 600,
            display: "flex",
            "flex-direction": "column",
            padding: 24,
            gap: 16,
            background: "$bg",
            children: []
          }
        },
        {
          op: "insert",
          parentId: "weather_today",
          element: {
            id: "weather_city",
            type: "text",
            name: "City Header",
            content: "Shanghai · 24°",
            "font-size": 28,
            "font-weight": 700,
            color: "$ink"
          }
        }
      ]
    };
    sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"Creating Weather / Today artboard with tokens."}}]}\n\n',
      `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_w1","function":{"name":"apply_ops","arguments":${JSON.stringify(JSON.stringify(weatherOps))}}}]}}]}\n\n`,
      'data: {"choices":[],"usage":{"prompt_tokens":150,"completion_tokens":60,"total_tokens":210}}\n\n',
      "data: [DONE]\n\n"
    ].join("");
  } else {
    sse = 'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_1","function":{"name":"apply_ops","arguments":"{\\"ops\\":[{\\"op\\":\\"patch\\",\\"targetId\\":\\"rect_ai\\",\\"props\\":{\\"fills\\":[{\\"type\\":\\"solid\\",\\"color\\":\\"#E8A33D\\"}]}}]}"}}]}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":110,"completion_tokens":25,"total_tokens":135}}\n\ndata: [DONE]\n\n';
  }
  await route.fulfill({
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
    body: sse
  });
});

await page.goto(pathToFileURL(docHtml).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__);
await openLeftPanel(page);
await page.waitForSelector('[data-toggle-right-inspector="true"]', { timeout: 10000 }).catch(() => {});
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
  window.__FISH_BRIDGE__.setElements([
    {
      id: "rect_ai",
      type: "rect",
      name: "Accent Tile",
      x: 160,
      y: 160,
      width: 240,
      height: 140,
      fills: [{ type: "solid", color: "#2A2D36" }]
    }
  ]);
});

await page.click('[data-tool="agent"]');
const agentFloatWin = page.locator('[data-floating-window="true"]:has-text("Agent")');
await agentFloatWin.waitFor({ timeout: 10000 });
check("agent panel opens floating by default (not docked)", (await page.locator('[data-agent-panel="true"]').count()) === 0);
await page.setInputFiles('input[type="file"][name="agent-plugin-file"]', agentBundle);
await page.waitForSelector('[data-fish-plugin="fish.agent"]', { timeout: 15000 });
await page.waitForSelector('input[type="password"]', { timeout: 10000 });
check("fish.agent installs and mounts inside Agent panel", (await page.locator('[data-fish-plugin="fish.agent"]').count()) === 1);

await page.click('[data-tool="resources"]');
await page.setInputFiles('input[type="file"][name="resource-file"]', iconsBundle);
await page.waitForSelector('[data-fish-plugin="fish.icons"]', { timeout: 15000 });

const bothOpen = await page.evaluate(() => {
  const ag = document.querySelector('[data-fish-plugin="fish.agent"]');
  const ic = document.querySelector('[data-fish-plugin="fish.icons"]');
  return Boolean(ag && ic && ag.getBoundingClientRect().width > 0 && ic.getBoundingClientRect().width > 0);
});
check("floating agent window and fish.icons floating window stay open together", bothOpen);

const readAgentWinPos = () =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-floating-window="true"]')].find((n) =>
      n.textContent?.includes("Agent")
    );
    if (!el) return null;
    const style = el.style;
    return { x: parseFloat(style.left), y: parseFloat(style.top) };
  });

const initialPos = await readAgentWinPos();
const headerBox = await agentFloatWin.locator('[data-floating-window-header="true"]').boundingBox();
if (!headerBox || !initialPos) throw new Error("missing floating header box");
await page.mouse.move(headerBox.x + 80, headerBox.y + 18);
await page.mouse.down();
await page.mouse.move(headerBox.x - 140, headerBox.y + 100, { steps: 6 });
await page.mouse.up();
const movedPos = await readAgentWinPos();

await agentFloatWin.locator('button[title="Close"]').click();
await page.waitForTimeout(250);
await page.click('[data-tool="agent"]');
await agentFloatWin.waitFor({ timeout: 10000 });
const restoredPos = await readAgentWinPos();
const rememberedAfterToggle = Boolean(
  movedPos &&
  restoredPos &&
  (Math.abs(movedPos.x - initialPos.x) > 50 || Math.abs(movedPos.y - initialPos.y) > 20) &&
  Math.abs(restoredPos.x - movedPos.x) <= 1 &&
  Math.abs(restoredPos.y - movedPos.y) <= 1
);
check("floating agent window remembers dragged position across close/reopen", rememberedAfterToggle, `${JSON.stringify(movedPos)} -> ${JSON.stringify(restoredPos)}`);

await page.keyboard.press("Tab");
const hiddenUnderUiHide = await page.evaluate(() => {
  const fl = [...document.querySelectorAll('[data-floating-window="true"]')].find((el) =>
    el.textContent?.includes("Agent")
  );
  return Boolean(fl && fl.classList.contains("hidden"));
});
check("floating agent window hides when UI is hidden with Tab", hiddenUnderUiHide);
await page.keyboard.press("Tab");
await page.waitForSelector('[data-fish-plugin="fish.agent"] input[type="password"]', { timeout: 10000 });

const newChatHiddenInSettings =
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="New conversation"]').count()) === 0;
check("New chat (+) button is hidden on settings page", newChatHiddenInSettings);
const settingsActiveInSettings =
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="Model settings"][data-active="true"][aria-pressed="true"]').count()) === 1;
check("Settings button is active on settings page", settingsActiveInSettings);

await page.fill('[data-fish-plugin="fish.agent"] input[type="password"]', "sk-or-e2e-key");
await page.locator('[data-fish-plugin="fish.agent"] button:has-text("Connect & Fetch Models")').click();
await page.waitForSelector('[data-fish-plugin="fish.agent"] option[value="anthropic/claude-sonnet-4"]', { state: "attached", timeout: 10000 });
await page.locator('[data-fish-plugin="fish.agent"] button:has-text("Save Settings")').click();

const headerModelCount = await page.locator('[data-fish-plugin="fish.agent"] select option').count();
check("header model select populates from real fetched models", headerModelCount >= 2, `${headerModelCount} options`);
const hasDraftPolish = (await page.locator('[data-fish-plugin="fish.agent"] button:has-text("Polish")').count()) > 0;
check("simplified header has no Draft/Polish mode switch", !hasDraftPolish);

await page.locator('[data-floating-window="true"]:has-text("Icon Explorer") button[title="Close"]').click();
await page.click('[data-layer-row="rect_ai"]');
const agentComposer = page.locator('[data-fish-plugin="fish.agent"] [data-agent-composer-input="true"]').first();
await agentComposer.click();
await page.keyboard.press("End");
await page.keyboard.type("Make fill amber #E8A33D");
await agentComposer.press("Enter");

await page.waitForFunction(
  () => {
    const els = window.__FISH_BRIDGE__?.getElements?.() ?? [];
    return els[0]?.fills?.[0]?.color?.toUpperCase() === "#E8A33D";
  },
  null,
  { timeout: 20000 }
);
check("Agent panel updates canvas rect in a single turn", true);

await page.locator('[data-fish-plugin="fish.agent"] [data-agent-context-ring="true"]').click();
const usagePopover = page.locator('[data-fish-plugin="fish.agent"] [data-agent-usage-popover="true"]');
const usageText = (await usagePopover.textContent()) ?? "";
check("Context ring opens session usage popover with AI call count and tokens", /2 calls/.test(usageText) && /Input/.test(usageText), usageText);
await page.locator('[data-fish-plugin="fish.agent"] [data-agent-context-ring="true"]').click();
const undoButtonCount = await page.locator('[data-fish-plugin="fish.agent"] button:has-text("Undo")').count();
check("DiffBar has no Undo button", undoButtonCount === 0, `${undoButtonCount} undo buttons`);
await page.waitForSelector('[data-fish-plugin="fish.agent"] [data-agent-markdown="true"]', { timeout: 10000 });
const msgSelectable = await page.evaluate(() => {
  const md = document.querySelector('[data-fish-plugin="fish.agent"] [data-agent-markdown="true"]');
  return md ? getComputedStyle(md).userSelect : "";
});
check("Agent chat text is selectable for copy (user-select: text)", msgSelectable === "text", msgSelectable);

await page.locator('[data-fish-plugin="fish.agent"] button[title="Switch to full-page context"]').first().click();
await page.fill('[data-fish-plugin="fish.agent"] [data-agent-composer-input="true"]', "Create a weather card");
await page.locator('[data-fish-plugin="fish.agent"] button:has-text("Send")').click();
await page.waitForFunction(
  () => (window.__FISH_BRIDGE__?.getElements?.() ?? []).length >= 2,
  null,
  { timeout: 20000 }
);
const importedSummary = await page.evaluate(() => {
  const els = window.__FISH_BRIDGE__.getElements();
  const added = els[1];
  return {
    count: els.length,
    name: added?.name,
    childName: added?.children?.[0]?.name,
    x: added?.x,
    width: added?.width,
    height: added?.height,
    type: added?.type
  };
});
check(
  "native DSL ops stream side-by-side artboard with semantic layer names",
  importedSummary.count === 2 &&
    importedSummary.type === "frame" &&
    importedSummary.name === "Weather / Today" &&
    importedSummary.childName === "City Header" &&
    importedSummary.x >= 400 &&
    Math.abs(importedSummary.width - 390) <= 2,
  JSON.stringify(importedSummary)
);

const titlebarControlsPresent =
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="New conversation"]').count()) === 1 &&
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="Model settings"]').count()) === 1;
check("New chat (+) and Settings buttons are integrated in the floating header", titlebarControlsPresent);

await page.click('[data-floating-window="true"]:has-text("Agent") button[title="Model settings"]');
const newChatHiddenWhenToggledToSettings =
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="New conversation"]').count()) === 0;
check("New chat (+) button disappears when opening settings from chat", newChatHiddenWhenToggledToSettings);
await page.click('[data-floating-window="true"]:has-text("Agent") button[title="Model settings"]');
const newChatRestoredOnReturn =
  (await page.locator('[data-floating-window="true"]:has-text("Agent") button[title="New conversation"]').count()) === 1;
check("New chat (+) button returns when exiting settings back to chat", newChatRestoredOnReturn);

await page.locator('[data-fish-plugin="fish.agent"] :text("Created weather artboard.")').waitFor({ timeout: 10000 });
const timelineToggle = page.locator('[data-agent-timeline="true"] > button:has-text("Worked")').last();
await timelineToggle.waitFor({ timeout: 10000 });
const workedLabel = await timelineToggle.textContent();
check("completed process flow collapses into Worked summary bar", Boolean(workedLabel && /Worked/.test(workedLabel)), workedLabel ?? "");
await timelineToggle.click();

const thinkingAccordion = page.locator('[data-agent-thinking-history="true"]').last();
await thinkingAccordion.waitFor({ timeout: 10000 });
await thinkingAccordion.locator("button").click();
const thinkingText = await thinkingAccordion.textContent();
check(
  "thinking history persists inside collapsible Worked flow and expands on click",
  Boolean(thinkingText && thinkingText.includes("Creating Weather / Today artboard with tokens.")),
  thinkingText ?? ""
);

await page.locator('[data-fish-plugin="fish.agent"] button[data-agent-pick="true"]').click();
await page.click('[data-layer-row="rect_ai"]');
const pickedChipText = await page
  .locator('[data-fish-plugin="fish.agent"] [data-agent-composer-input="true"] [data-mention-id="rect_ai"]')
  .textContent();
check("Pick Layer tool inserts inline @layer chip into composer when clicking a layer", Boolean(pickedChipText && pickedChipText.includes("@")), pickedChipText ?? "");

const composerInput = page.locator('[data-fish-plugin="fish.agent"] [data-agent-composer-input="true"]');
await composerInput.click();
await page.keyboard.type("check @Weather");
await page.waitForSelector('[data-fish-plugin="fish.agent"] [data-agent-mention-popover="true"]', { timeout: 10000 });
await page.keyboard.press("Enter");
const mentionChipCount = await composerInput.locator('[data-mention-id]').count();
check("Typing @ opens layer popover and Enter inserts inline mention chip", mentionChipCount >= 2, `chips=${mentionChipCount}`);

await composerInput.fill("");
const frameAndChild = await page.evaluate(() => {
  const frame = window.__FISH_BRIDGE__.getElements()[1];
  return { frameId: frame?.id ?? "", childId: frame?.children?.[0]?.id ?? "" };
});
if (!frameAndChild.frameId || !frameAndChild.childId) throw new Error("missing nested child element for pick test");
const childPoint = await page.evaluate((id) => {
  const b = window.__FISH_BRIDGE__.getScreenBox(id);
  return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null;
}, frameAndChild.childId);
await page.mouse.click(childPoint.x, childPoint.y);
const pickedIdsAfterCanvasClick = await composerInput.locator("[data-mention-id]").evaluateAll((els) =>
  els.map((el) => el.getAttribute("data-mention-id"))
);
check(
  "Pick Layer canvas single-click follows normal canvas selection (outer frame only)",
  pickedIdsAfterCanvasClick.length === 1 && pickedIdsAfterCanvasClick[0] === frameAndChild.frameId,
  JSON.stringify(pickedIdsAfterCanvasClick)
);
const pickModKey = process.platform === "darwin" ? "Meta" : "Control";
await page.keyboard.down(pickModKey);
await page.mouse.click(childPoint.x, childPoint.y);
await page.keyboard.up(pickModKey);
const pickedIdsAfterModClick = await composerInput.locator("[data-mention-id]").evaluateAll((els) =>
  els.map((el) => el.getAttribute("data-mention-id"))
);
check(
  "Pick Layer canvas Cmd/Ctrl+click appends inner layer while keeping previous chip",
  pickedIdsAfterModClick.length === 2 &&
    pickedIdsAfterModClick[0] === frameAndChild.frameId &&
    pickedIdsAfterModClick[1] === frameAndChild.childId,
  JSON.stringify(pickedIdsAfterModClick)
);

check("no uncaught page errors during E2E session", pageErrors.length === 0, pageErrors.join(" | "));

await browser.close();
fs.rmSync(dir, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length === 0 ? 0 : 1);
