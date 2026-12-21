import { chromium } from "playwright";
import { pathToFileURL } from "url";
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

const DOC = {
  version: "0.1",
  canvas: { width: 1200, height: 800 },
  pages: [{ id: "p1", name: "Page 1", canvas: { width: 1200, height: 800 }, children: [] }],
  activePageId: "p1",
  tokens: [
    { id: "tok_ink", type: "color", name: "ink", value: "#111111" },
    { id: "tok_brand", type: "color", name: "brand", value: "#1B72FF" },
    { id: "tok_gap", type: "number", name: "spacing 8", value: 8, category: "spacing" }
  ]
};

const docTokens = () =>
  page.evaluate(() =>
    (window.__FISH_BRIDGE__.getDoc().tokens || []).map((t) => ({
      id: t.id,
      type: t.type,
      name: t.name,
      value: typeof t.value === "object" && t.value ? t.value.ref ?? t.value : t.value
    }))
  );
const docModes = () =>
  page.evaluate(() => (window.__FISH_BRIDGE__.getDoc().modes || []).map((m) => ({ id: m.id, name: m.name })));

await page.evaluate((doc) => window.__FISH_BRIDGE__.applyDoc(JSON.parse(JSON.stringify(doc))), DOC);
await page.waitForTimeout(250);

await page.click('[data-testid="inspector-tab-design"]');
await page.waitForTimeout(150);
await page.click('button[aria-label="Tokens Table"]');
await page.waitForTimeout(400);
check("the table opens on the colours", await page.locator("table").count(), 1);
check("with one header per mode", await page.locator("thead th").count(), 3);
check("a single mode is labelled as the value column", (await page.innerText("thead")).toUpperCase().includes("VALUE"), true);

const rowNames = () => page.evaluate(() => [...document.querySelectorAll("tbody tr td:first-child span")].map((n) => n.textContent.trim()));
check("the document's colour tokens are listed", (await rowNames()).sort(), ["brand", "ink"]);

await page.click('button[aria-label="New token"]');
await page.waitForTimeout(300);
const created = await docTokens();
check("New token adds a colour token", created.length, 4);
const addedName = created[created.length - 1].name;
check("named from its axis", /^color \d+$/.test(addedName), true);
check("with a blue default, ready to be changed", created[created.length - 1].value, "#1B72FF");
check("and its name field is open for typing", await page.locator('input[name="token-name"]').count(), 1);

await page.fill('input[name="token-name"]', "surface");
await page.keyboard.press("Enter");
await page.waitForTimeout(250);
check("typing a name renames the new token", (await docTokens()).some((t) => t.name === "surface"), true);

const inkRow = page.locator("tbody tr", { hasText: "ink" }).first();
await inkRow.locator("td span.cursor-text").first().dblclick();
await page.waitForTimeout(180);
await page.fill('input[name="token-name"]', "TextPrimary");
await page.keyboard.press("Enter");
await page.waitForTimeout(250);
check("double-click renames an existing token", (await docTokens()).some((t) => t.name === "TextPrimary"), true);
check("keeping its id, so bound layers do not move", (await docTokens()).some((t) => t.id === "tok_ink"), true);

const surfaceRow = page.locator("tbody tr", { hasText: "surface" }).first();
await surfaceRow.hover();
await surfaceRow.locator('button[aria-label="Delete color token"]').click();
await page.waitForTimeout(300);
check("delete removes the token", (await docTokens()).some((t) => t.name === "surface"), false);
check("and leaves the rest alone", (await docTokens()).length, 3);

await page.click('button[aria-label="New mode"]');
await page.waitForTimeout(250);
check("New mode opens a dialog", await page.locator('[role="dialog"]').count(), 1);
await page.fill('input[name="mode-name"]', "Dark");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
check("confirming adds the mode to the document", (await docModes()).map((m) => m.name), ["Default", "Dark"]);
check("and a column for it", await page.locator("thead th").count(), 4);
const headers = (await page.innerText("thead")).toUpperCase();
check("both columns are named once there is more than one", headers.includes("DEFAULT") && headers.includes("DARK"), true);

const aliasCell = page.locator("tbody tr", { hasText: "TextPrimary" }).first().locator("td").nth(1);
await aliasCell.hover();
await page.waitForTimeout(120);
await aliasCell.locator("[data-token-alias-trigger]").first().click();
await page.waitForTimeout(300);
check("a cell can offer its alias picker", await page.locator('[data-token-alias-picker="1"]').count(), 1);
await page.fill('[data-token-alias-search]', "brand");
await page.waitForTimeout(200);
await page.click('[data-token-alias-option="tok_brand"]');
await page.waitForTimeout(300);
check("picking a token links the value to it", (await docTokens()).find((t) => t.id === "tok_ink")?.value, "tok_brand");
check(
  "and the cell now shows the alias rather than a colour",
  (await page.locator("tbody tr", { hasText: "TextPrimary" }).first().locator("[data-token-alias-pill]").first().innerText()).trim(),
  "brand"
);

const pill = page.locator("tbody tr", { hasText: "TextPrimary" }).first().locator("[data-token-alias-pill]").first();
await pill.hover();
await page.waitForTimeout(120);
await page.locator("tbody tr", { hasText: "TextPrimary" }).first().locator("[data-token-alias-detach]").first().click();
await page.waitForTimeout(300);
check(
  "the value it restores is the one the alias stood for",
  String((await docTokens()).find((t) => t.id === "tok_ink")?.value).toUpperCase(),
  "#1B72FF"
);

await page.click('button:has-text("Numbers")');
await page.waitForTimeout(300);
check("the numbers tab lists number tokens only", (await rowNames()).sort(), ["spacing 8"]);
await page.click('button[aria-label="New token"]');
await page.waitForTimeout(300);
const numbers = (await docTokens()).filter((t) => t.type === "number");
check("New token adds a number token on this tab", numbers.length, 2);
check("defaulting to the spacing step", numbers[numbers.length - 1].value, 8);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log("pageErrors", errors.slice(0, 5));

await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
