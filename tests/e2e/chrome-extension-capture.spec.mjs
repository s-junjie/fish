import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const extDir = path.resolve(process.cwd(), "chrome-extension");
const scripts = ["shared.js", "styles.js", "authored.js", "svg-defs.js", "serialize.js", "content.js"];
const sources = Object.fromEntries(scripts.map((file) => [file, fs.readFileSync(path.join(extDir, file), "utf8")]));

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${detail}` : ""}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));

await page.route("http://site.test/**", async (route) => {
  const url = route.request().url();
  if (url.endsWith("/bg.png")) {
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64"
      )
    });
    return;
  }
  await route.fulfill({
    status: 200,
    contentType: "text/html",
    body: `<!doctype html><html><head>
<link rel="stylesheet" href="http://cdn.test/theme.css">
<style>
:root{--brand:#2563eb}
.card{color:var(--brand); background-image:url("/bg.png"); display:grid; grid-template-columns:1fr 2fr; line-height:1.5; }
.badge::before{content:"B";color:red;}
</style></head>
<body class="page-body" style="background:rgb(10,20,30); padding:12px">
<div id="capture" class="card"><span class="badge">Hi</span>
<svg width="24" height="24"><use href="#sprite-icon"></use><use href="http://cdn.test/sprite.svg#ext-icon"></use></svg>
<x-shadow-card></x-shadow-card>
</div>
<svg style="display:none"><symbol id="sprite-icon" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="currentColor"/></symbol></svg>
<script>customElements.define('x-shadow-card', class extends HTMLElement{ constructor(){ super(); const root=this.attachShadow({mode:'open'}); root.innerHTML='<style>:host{display:block;color:rgb(1,100,2)}.inner::before{content:"S"}</style><div class="inner">shadow-text</div>'; }});</script>
</body></html>`
  });
});
await page.route("http://cdn.test/theme.css", (route) =>
  route.fulfill({ status: 200, contentType: "text/css", body: ".badge { color: rgb(200, 0, 0); }" })
);

await page.goto("http://site.test/page");
await page.evaluate(() => {
  const texts = {
    "http://cdn.test/theme.css":
      ":root{--cdnToken:#fff}\n.badge { color: rgb(200, 0, 0); background-image:url(bg2.png); }",
    "http://cdn.test/sprite.svg":
      '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="ext-icon" viewBox="0 0 24 24"><path d="M0 0h24v24H0z" fill="url(#grad)"/></symbol><linearGradient id="grad"><stop offset="0" stop-color="red"/></linearGradient></svg>'
  };
  window.chrome = {
    runtime: {
      onMessage: { addListener() {} },
      sendMessage(msg, cb) {
        if (msg.action === "fetch-text") {
          const results = {};
          for (const url of msg.urls) if (texts[url]) results[url] = texts[url];
          cb({ success: true, results });
          return;
        }
        cb({ success: true, results: {} });
      }
    }
  };
});
for (const file of scripts) await page.addScriptTag({ content: sources[file] });

const out = await page.evaluate(async () => {
  const card = document.querySelector("#capture");
  const elHtml = await window.FishCapture.captureEnvelope(card, "element", "T", 64000000);
  const pageHtml = await window.FishCapture.captureEnvelope(document.body, "page", "T", 64000000);
  let tooLarge = false;
  try {
    await window.FishCapture.captureEnvelope(card, "element", "T", 10);
  } catch {
    tooLarge = true;
  }
  return { elHtml, pageHtml, tooLarge };
});

check(
  "element capture records authored var()/fr/line-height declarations",
  /data-fish-authored="[^"]*var\(--brand\)/.test(out.elHtml) &&
    out.elHtml.includes("1fr 2fr") &&
    /data-fish-authored="[^"]*line-height/.test(out.elHtml)
);
check("element capture flattens open shadow roots", out.elHtml.includes("shadow-text") && out.elHtml.includes("data-fish-shadow"));
check(
  "element capture rewrites internal and external SVG sprite references",
  out.elHtml.includes('href="#sprite-icon"') &&
    /<use[^>]*href="#ext-icon"/.test(out.elHtml) &&
    out.elHtml.includes('id="ext-icon"') &&
    out.elHtml.includes('id="grad"')
);
check("page capture does not nest a second body element", !/<body[^>]*>[\s\S]*<body/i.test(out.pageHtml));
check(
  "page capture preserves source body attributes",
  /<body[^>]*class="page-body"/.test(out.pageHtml) &&
    /<body[^>]*background:rgb\(10,20,30\); padding:12px/.test(out.pageHtml)
);
check(
  "page capture absolutizes CSS URLs and inlines cross-origin stylesheets",
  out.pageHtml.includes('url("http://site.test/bg.png")') &&
    out.pageHtml.includes("rgb(200, 0, 0)") &&
    out.pageHtml.includes('url("http://cdn.test/bg2.png")') &&
    out.pageHtml.includes("[data-fish-shadow=\"s")
);
check("page capture keeps pseudo-element rules", out.pageHtml.includes(".badge::before"));
check("oversized captures are rejected with the import limit", out.tooLarge);
check("no page errors", errors.length === 0, errors.join(" | "));

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await browser.close();
process.exit(failed.length === 0 ? 0 : 1);
