
import { readFileSync, writeFileSync } from "node:fs";
import { minify } from "terser";
import { resolve } from "node:path";
import { zstdCompressSync, constants as zc } from "node:zlib";
import { encode, decode, FORBIDDEN, LOADER_DECODER } from "./lib/b122.mjs";
import { zstdDecompress } from "./lib/zstd-decompress.js";
import { scanElements, blockById } from "./lib/html-blocks.mjs";

const DEFAULT_TARGETS = ["dist/index.html"];
const PAYLOAD_TYPE = "fish/zstd-b122";

async function pack(text) {
  const source = Buffer.from(text, "utf-8");
  const compressed = new Uint8Array(
    zstdCompressSync(source, {
      params: {
        [zc.ZSTD_c_compressionLevel]: 19,
        [zc.ZSTD_c_checksumFlag]: 1
      }
    })
  );
  const payload = encode(compressed);
  const roundTripped = decode(payload);
  if (Buffer.compare(Buffer.from(roundTripped), Buffer.from(compressed)) !== 0) {
    throw new Error("b122 round trip failed");
  }
  const inflated = zstdDecompress(compressed);
  if (Buffer.compare(Buffer.from(inflated), source) !== 0) {
    throw new Error("zstd round trip failed");
  }
  return { source, chars: text.length, compressed, payload };
}

async function loader() {
  const zstdSource = readFileSync(new URL("./lib/zstd-decompress.js", import.meta.url), "utf-8")
    .replace(/\bexport\s+/g, "")
    .trim();
  const unminified = `(function(){
${zstdSource}
${LOADER_DECODER}
  if(document.__fishBooted)return;
  document.__fishBooted=1;
  function fail(reason){
    var covers=document.querySelectorAll("[data-fish-preview]");
    for(var c=covers.length;c--;)covers[c].remove();
    var host=document.getElementById("app");
    if(host)host.textContent="This FISH file could not be unpacked: "+reason;
    console.error("[fish] shell decode failed:",reason);
  }
  var stale=document.querySelectorAll("[data-fish-transient]");
  for(var i=0;i<stale.length;i++)stale[i].remove();
  try{
    var blocks=document.querySelectorAll('script[type="${PAYLOAD_TYPE}"]'),styles=[],runtime=null,failure=null;
    for(var b=0;b<blocks.length;b++){
      var block=blocks[b],bytes,text;
      try{
        bytes=fishB122Decode(block.textContent);
        text=new TextDecoder("utf-8",{fatal:true}).decode(zstdDecompress(bytes));
        if(Number(block.getAttribute("data-chars"))!==text.length)throw new Error("payload length mismatch in #"+block.id);
      }catch(err){if(!failure)failure=err;continue}
      if(block.id.indexOf("fish-rt-css")===0)styles.push(text);
      else if(!runtime)runtime=text;
    }
    if(!runtime)throw failure||new Error("no runtime payload");
    for(var s=0;s<styles.length;s++){
      var style=document.createElement("style");
      style.setAttribute("data-fish-transient","");
      style.textContent=styles[s];
      document.head.appendChild(style);
    }
    var script=document.createElement("script");
    script.setAttribute("data-fish-transient","");
    script.textContent=runtime;
    document.body.appendChild(script);
  }catch(err){fail(err&&err.message?err.message:String(err))}
})();
`;
  const { code } = await minify(unminified, { module: false, compress: { passes: 3 }, mangle: true });
  new Function(code);
  return code;
}

async function compressFile(file) {
  const original = readFileSync(file, "utf-8");
  const elements = [...scanElements(original)];
  const scripts = elements.filter((el) => el.tag === "script" && el.attr("type") === "module");
  const styles = elements.filter((el) => el.tag === "style" && el.attr("rel") === "stylesheet");
  if (scripts.length === 0 && (original.includes(`type="${PAYLOAD_TYPE}"`) || original.includes('type="fish/deflate-b86"'))) {
    throw new Error(`${file}: already compressed — run \`npm run build\`, not this script alone`);
  }
  if (scripts.length !== 1) throw new Error(`${file}: expected 1 module script, found ${scripts.length}`);
  if (styles.length === 0) throw new Error(`${file}: no linked stylesheet to pack`);

  const js = await pack(scripts[0].text);
  const css = await Promise.all(styles.map((el) => pack(el.text)));
  const loaderSource = await loader();

  const block = (id, item) =>
    `<script id="${id}" type="${PAYLOAD_TYPE}" data-chars="${item.chars}">${item.payload}</script>`;
  const body = [block("fish-rt-css", css[0]), ...css.slice(1).map((item, i) => block(`fish-rt-css-${i + 1}`, item))]
    .join("\n") +
    `\n${block("fish-rt", js)}` +
    `\n<script>${loaderSource}</script>`;

  const spans = [...styles, ...scripts].sort((a, b) => b.start - a.start);
  let shell = original;
  for (const span of spans) {
    shell = shell.slice(0, span.start) + shell.slice(span.end);
  }
  const bodyClose = shell.lastIndexOf("</body>");
  if (bodyClose < 0) throw new Error(`${file}: no </body>`);
  shell = shell.slice(0, bodyClose) + body + "\n  " + shell.slice(bodyClose);

  verify(file, shell, original, [js, ...css]);

  const after = Buffer.byteLength(shell);

  writeFileSync(file, shell);
  return {
    file,
    before: Buffer.byteLength(original),
    after,
    js: [js.source.length, js.compressed.length, Buffer.byteLength(js.payload, "utf-8")],
    css: css.map((c) => [c.source.length, c.compressed.length, Buffer.byteLength(c.payload, "utf-8")]),
    loader: Buffer.byteLength(loaderSource, "utf-8")
  };
}

function verify(file, shell, original, packed) {
  for (const tag of ["script", "style"]) {
    const elements = [...scanElements(shell)].filter((el) => el.tag === tag).length;
    const closes = (shell.match(new RegExp(`</${tag}`, "gi")) ?? []).length;
    if (elements !== closes) {
      throw new Error(`${file}: ${elements} <${tag}> elements but ${closes} </${tag}> markers`);
    }
  }

  for (const { payload, source, compressed } of packed) {
    for (const needle of FORBIDDEN) {
      if (payload.includes(needle)) throw new Error(`${file}: payload spells ${JSON.stringify(needle)}`);
    }
    const rebuilt = new TextDecoder().decode(zstdDecompress(decode(payload)));
    if (Buffer.compare(Buffer.from(rebuilt, "utf-8"), source) !== 0) {
      throw new Error(`${file}: loader path does not reproduce the original`);
    }
    if (!compressed.length) throw new Error(`${file}: empty zstd stream`);
  }

  for (const id of ["design-doc", "fish-assets"]) {
    const before = blockById(original, id);
    const after = blockById(shell, id);
    if (!before) continue;
    if (before.text !== after?.text) throw new Error(`${file}: the #${id} block changed`);
  }
}

const targets = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_TARGETS;
for (const target of targets) {
  const report = await compressFile(resolve(target));
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.log(
    `${report.file}\n` +
    `  shell      ${kb(report.before)} → ${kb(report.after)}  (${((1 - report.after / report.before) * 100).toFixed(1)}% smaller)\n` +
    `  js         ${kb(report.js[0])} → zstd ${kb(report.js[1])} → b122 ${kb(report.js[2])}\n` +
    report.css.map((c, i) => `  css${i}       ${kb(c[0])} → zstd ${kb(c[1])} → b122 ${kb(c[2])}`).join("\n") +
    `\n  loader     ${kb(report.loader)}`
  );
}