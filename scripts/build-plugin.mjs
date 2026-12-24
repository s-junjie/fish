import * as esbuild from "esbuild";
import { deflateAsync as zopfliDeflateRaw } from "@gfx/zopfli";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import { ALPHABET, decode, encode } from "./lib/b86.mjs";
import { ensureKey, signPlugin } from "./lib/plugin-sign.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN_DIR = path.join(root, "src", "plugins");
const OUT_DIR = path.join(root, "dist-plugins");
const JSX_SHIM = path.join(PLUGIN_DIR, "_host", "jsx-runtime.ts");

const HOSTED = /^(?:preact|react|react-dom)(?:[/]|$)/;

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function listPlugins() {
  return fs
    .readdirSync(PLUGIN_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
    .filter((e) => fs.existsSync(path.join(PLUGIN_DIR, e.name, "plugin.json")))
    .map((e) => e.name);
}

function readMetadata(name) {
  const file = path.join(PLUGIN_DIR, name, "plugin.json");
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    fail(`${name}/plugin.json is not valid JSON: ${err.message}`);
  }
  for (const key of ["id", "name", "version", "hostApi", "category", "icon"]) {
    if (typeof meta[key] !== "string" || !meta[key]) fail(`${name}/plugin.json is missing "${key}"`);
  }
  return meta;
}

const hostOnly = {
  name: "host-only-imports",
  setup(build) {
    build.onResolve({ filter: HOSTED }, (args) => {
      if (args.path === "preact/jsx-runtime") return { path: JSX_SHIM };
      return {
        errors: [
          {
            text: `"${args.path}" must not be bundled: a plugin gets its runtime from the host (import from ../_host instead)`
          }
        ]
      };
    });
  }
};

const rawMdPlugin = {
  name: "raw-md-loader",
  setup(build) {
    build.onResolve({ filter: /\.md\?raw$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, "")),
      namespace: "raw-md"
    }));
    build.onLoad({ filter: /.*/, namespace: "raw-md" }, (args) => ({
      contents: fs.readFileSync(args.path, "utf8"),
      loader: "text"
    }));
  }
};

async function packPluginModule(rawBytes, exportsList) {
  const namedExports = exportsList.filter((name) => name !== "default" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name));
  if (namedExports.length === 0) return { bytes: rawBytes, compressed: false };

  const source = Buffer.from(rawBytes);
  const deflated = Buffer.from(await zopfliDeflateRaw(source, { numiterations: 15 }));
  const payload = encode(deflated);

  const roundTripped = Buffer.from(decode(payload));
  if (Buffer.compare(roundTripped, deflated) !== 0) {
    throw new Error("plugin b86 round trip failed");
  }
  const inflated = inflateRawSync(roundTripped);
  if (Buffer.compare(inflated, source) !== 0) {
    throw new Error("plugin deflate-raw round trip failed");
  }

  const exportClause = `export const{${namedExports.join(",")}}=m;`;
  const wrapper =
    `const A=${JSON.stringify(ALPHABET)},V=new Int16Array(128).fill(-1);` +
    `for(let i=0;i<86;i++)V[A.charCodeAt(i)]=i;` +
    `const P="${payload}",B=[];let i=0;` +
    `for(;i+5<=P.length;i+=5){let v=0;for(let k=0;k<5;k++)v=v*86+V[P.charCodeAt(i+k)];` +
    `B.push(v>>>24,(v>>>16)&255,(v>>>8)&255,v&255)}` +
    `const r=P.length-i;` +
    `if(r>1){let v=0;for(let k=0;k<5;k++)v=v*86+(k<r?V[P.charCodeAt(i+k)]:85);` +
    `const f=[v>>>24,(v>>>16)&255,(v>>>8)&255,v&255];for(let k=0;k<r-1;k++)B.push(f[k])}` +
    `const u=URL.createObjectURL(new Blob([await new Response(new Blob([new Uint8Array(B)]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()],{type:"text/javascript"}));` +
    `let m;try{m=await import(u)}finally{URL.revokeObjectURL(u)}` +
    exportClause;

  const packedBytes = new TextEncoder().encode(wrapper);
  if (packedBytes.length >= rawBytes.length) {
    return { bytes: rawBytes, compressed: false };
  }
  return { bytes: packedBytes, compressed: true };
}

async function buildOne(name) {
  const meta = readMetadata(name);
  const entry = path.join(PLUGIN_DIR, name, "index.tsx");
  if (!fs.existsSync(entry)) fail(`${name} has no index.tsx`);

  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    target: "chrome110",
    minify: true,
    legalComments: "none",
    jsx: "automatic",
    jsxImportSource: "preact",
    splitting: false,
    logLevel: "silent",
    plugins: [hostOnly, rawMdPlugin]
  });

  const rawCode = result.outputFiles[0].contents;
  const outputMeta = Object.values(result.metafile.outputs)[0];
  const packed = await packPluginModule(rawCode, outputMeta?.exports ?? []);
  const code = packed.bytes;

  const manifest = {
    id: meta.id,
    name: meta.name,
    description: meta.description ?? "",
    category: meta.category,
    icon: meta.icon,
    version: meta.version,
    hostApi: meta.hostApi,
    sha256: crypto.createHash("sha256").update(code).digest("hex"),
    bytes: code.length,
    ...(meta.slot !== undefined ? { slot: meta.slot } : {}),
    ...(meta.placement !== undefined ? { placement: meta.placement } : {}),
    ...(meta.width !== undefined ? { width: meta.width } : {}),
    ...(meta.height !== undefined ? { height: meta.height } : {}),
    ...(meta.minWidth !== undefined ? { minWidth: meta.minWidth } : {}),
    ...(meta.minHeight !== undefined ? { minHeight: meta.minHeight } : {}),
    ...(meta.resize !== undefined ? { resize: meta.resize } : {}),
    ...(meta.attribution !== undefined ? { attribution: meta.attribution } : {})
  };

  const signed = await signPlugin(code, manifest);
  const rel = path.join(meta.id, meta.version, "plugin.js");
  const outFile = path.join(OUT_DIR, rel);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, signed.file);

  return {
    manifest,
    outFile,
    rawSize: rawCode.length,
    size: code.length,
    compressed: packed.compressed,
    signedSize: signed.file.length
  };
}

const args = process.argv.slice(2);
const all = args.includes("--all");
const names = all ? listPlugins() : args.filter((a) => !a.startsWith("--"));
if (names.length === 0) fail("name a plugin (icons) or pass --all");

const key = await ensureKey();
if (key.created) console.log("• generated .fish-plugin-key.json (gitignored) — the shell must be rebuilt to trust it");

const results = await Promise.all(names.map((name) => buildOne(name)));
for (const built of results) {
  const kb = (built.size / 1024).toFixed(1);
  const rawKb = (built.rawSize / 1024).toFixed(1);
  const sizeLabel = built.compressed ? `${kb} KB (raw ${rawKb} KB)` : `${kb} KB`;
  console.log(
    `✓ ${built.manifest.id}@${built.manifest.version}  ${sizeLabel}  ${built.manifest.sha256.slice(0, 16)}…  ${path.relative(root, built.outFile)}`
  );
}
