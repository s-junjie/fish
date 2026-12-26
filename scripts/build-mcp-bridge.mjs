import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = path.join(root, "packages", "fish-mcp-bridge");
const srcDir = path.join(pkgDir, "src");
const outDir = path.join(pkgDir, "dist");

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

async function writeDefaults() {
  const result = await esbuild.build({
    stdin: {
      contents: [
        'import { AGENT_TOOLS } from "./src/plugins/agent/engine/tool-schemas.ts";',
        'import { MCP_SYSTEM_INSTRUCTIONS } from "./src/plugins/agent/engine/prompts.ts";',
        "export { AGENT_TOOLS, MCP_SYSTEM_INSTRUCTIONS };"
      ].join("\n"),
      resolveDir: root,
      loader: "ts"
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node20",
    logLevel: "silent",
    plugins: [rawMdPlugin]
  });
  const code = result.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
  const payload = {
    instructions: mod.MCP_SYSTEM_INSTRUCTIONS,
    tools: mod.AGENT_TOOLS
  };
  fs.writeFileSync(path.join(srcDir, "defaults.json"), `${JSON.stringify(payload, null, 2)}\n`);
  return mod.AGENT_TOOLS.length;
}

async function buildBridge() {
  fs.mkdirSync(outDir, { recursive: true });
  const result = await esbuild.build({
    entryPoints: [path.join(srcDir, "index.ts")],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    target: "node20",
    outfile: path.join(outDir, "index.js"),
    banner: { js: "#!/usr/bin/env node" },
    logLevel: "silent"
  });
  const outFile = path.join(outDir, "index.js");
  fs.writeFileSync(outFile, result.outputFiles[0].contents);
  fs.chmodSync(outFile, 0o755);
  return fs.statSync(outFile).size;
}

const toolCount = await writeDefaults();
const bytes = await buildBridge();
console.log(
  `✓ fish-mcp-bridge  ${(bytes / 1024).toFixed(1)} KB  ${toolCount} default tools  ${path.relative(root, path.join(outDir, "index.js"))}`
);
