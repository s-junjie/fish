import { chromium } from "playwright";
import { pathToFileURL } from "url";
import path from "path";

const html = path.resolve(process.cwd(), process.argv[2] ?? "dist/index.html");
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  -> ${detail}` : ""}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
});

await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => !!window.__FISH_BRIDGE__ && !!window.__fish);

const tsxSource = `
import * as React from "react";
import { defineProperties } from "figma:react";

export default function MetricCard({
  title = "Revenue",
  active = true,
  avatar = "https://example.com/avatar.png",
}: {
  title?: string;
  active?: boolean;
  avatar?: string;
}) {
  return (
    <div
      data-card="true"
      data-avatar={avatar}
      className={\`p-4 h-full w-full \${active ? "gap-1 bg-blue-500 text-white" : "gap-3 bg-zinc-800 text-zinc-200"} border-t\`}
    >
      <div data-title="true">{title}</div>
    </div>
  );
}

defineProperties(MetricCard, {
  title: { type: "string", defaultValue: "Revenue" },
  active: { type: "boolean", defaultValue: true },
  avatar: { type: "string", defaultValue: "https://example.com/avatar.png" },
});
`;

await page.evaluate(async () => {
  const btn = document.querySelector('[data-tool="code"]');
  if (btn) btn.click();
});
await page.waitForTimeout(200);

const created = await page.evaluate((src) => {
  const els = window.__FISH_BRIDGE__.getElements();
  const codeEl = els.find((el) => el.type === "code");
  return { count: els.length, codeId: codeEl?.codeId ?? null, id: codeEl?.id ?? null };
}, tsxSource);
check("dock button creates a code component", Boolean(created.id && created.codeId), JSON.stringify(created));

await page.evaluate(({ id, codeId, src }) => {
  const ta = document.querySelector('[data-code-editor-panel="true"] textarea');
  if (ta) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(ta, src);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  }
}, { id: created.id, codeId: created.codeId, src: tsxSource });

await page.waitForTimeout(700);

const iframeHandle = await page.$(`iframe[data-code-embed-id="${created.id}"]`);
check("code component iframe mounts on canvas", Boolean(iframeHandle));

if (iframeHandle) {
  const frame = await iframeHandle.contentFrame();
  await frame.waitForSelector('[data-card="true"]', { timeout: 5000 });
  const initialState = await frame.evaluate(() => {
    const card = document.querySelector('[data-card="true"]');
    const title = document.querySelector('[data-title="true"]');
    const style = card ? getComputedStyle(card) : null;
    return {
      title: title?.textContent,
      avatar: card?.getAttribute("data-avatar"),
      bg: style?.backgroundColor,
      borderTopWidth: style?.borderTopWidth,
      borderRightWidth: style?.borderRightWidth
    };
  });
  check("initial TSX render matches prop & URL default", initialState.title === "Revenue" && initialState.avatar === "https://example.com/avatar.png", JSON.stringify(initialState));
  check("template literal Tailwind class & border-t applied", initialState.bg === "rgb(59, 130, 246)" && initialState.borderTopWidth === "1px" && initialState.borderRightWidth === "0px", JSON.stringify(initialState));

  await page.evaluate(({ id }) => {
    const doc = window.__fish.doc;
    const next = structuredClone(doc);
    for (const el of next.pages[0].children) {
      if (el.id === id) {
        el.props = { ...(el.props || {}), title: "Updated Title", active: false };
      }
    }
    window.__FISH_BRIDGE__.applyDoc(next);
  }, { id: created.id });
  await page.waitForTimeout(350);

  const updatedState = await frame.evaluate(() => {
    const card = document.querySelector('[data-card="true"]');
    const title = document.querySelector('[data-title="true"]');
    return {
      title: title?.textContent,
      bg: card ? getComputedStyle(card).backgroundColor : ""
    };
  });
  check("prop change hot-updates iframe without reload", updatedState.title === "Updated Title" && updatedState.bg === "rgb(39, 39, 42)", JSON.stringify(updatedState));
}

const png = await page.evaluate(async () => window.__fish.exportCanvasPng());
check("exportCanvasPng returns valid PNG data URL", typeof png === "string" && png.startsWith("data:image/png;") && png.length > 200, typeof png);

check("zero pageerror/console.error", errors.length === 0, errors.join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok);
if (failed.length > 0) process.exit(1);
