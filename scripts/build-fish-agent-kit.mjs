#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { renderSkill, skillVariables, stampSkillVersions } from "./lib/skill-render.mjs";
import { STABLE_KIT, STABLE_MANIFEST } from "./lib/release-layout.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const kit = path.join(root, "dist", "fish-agent-kit");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const docVersion = JSON.parse(fs.readFileSync(path.join(root, "src/core/dsl/versions.json"), "utf8")).current;

const configPath = path.join(root, "kit.config.json");
let configuredUrl = "";
if (fs.existsSync(configPath)) {
  try {
    configuredUrl = String(JSON.parse(fs.readFileSync(configPath, "utf-8")).url ?? "").trim();
  } catch (err) {
    console.error(`kit.config.json is not valid JSON: ${err.message}`);
    process.exit(2);
  }
}
const kitUrl = (process.env.FISH_KIT_URL?.trim() || configuredUrl).trim();
if (kitUrl) {
  let parsed;
  try {
    parsed = new URL(kitUrl);
  } catch {
    console.error(`KIT_URL is not an absolute URL: ${kitUrl}`);
    process.exit(2);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    console.error(`KIT_URL must be http(s), got ${parsed.protocol}`);
    process.exit(2);
  }
}

const kitOrigin = kitUrl ? new URL(kitUrl).origin : "";

const FILES = [
  { from: "src/core/dsl/fish.schema.json", to: "tools/fish.schema.json" },
  { from: "dist/index.html", to: "templates/blank.fish.html" },
  { from: "scripts/shot.sh", to: "tools/shot.sh" },
  { from: "scripts/shot.ps1", to: "tools/shot.ps1" }
];

const SKILL_SOURCE = "agent-kit/SKILL.md";
const DIRS = [{ from: "agent-kit/references", to: "references" }];

const BUNDLES = [
  { from: "src/core/cli/fish.ts", to: "tools/fish.cjs" },
  { from: "scripts/fish-launcher.sh", to: "tools/fish" }
];

const BROWSER_BUNDLES = [
  { from: "src/core/cli/image-harness.ts", to: "tools/image-harness.js" },
  { from: "src/core/cli/html-harness.ts", to: "tools/html-harness.js" }
];

const missing = [{ from: SKILL_SOURCE }, ...FILES, ...DIRS, ...BUNDLES, ...BROWSER_BUNDLES].filter((f) =>
  !fs.existsSync(path.join(root, f.from))
);
if (missing.length > 0) {
  console.error(
    `agent kit not written — missing build inputs:\n${missing.map((f) => `  ${f.from}`).join("\n")}\n` +
      `Run \`npm run build\` first.`
  );
  process.exit(2);
}

fs.rmSync(kit, { recursive: true, force: true });
fs.mkdirSync(kit, { recursive: true });

for (const { from, to } of FILES) {
  const dest = path.join(kit, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(root, from), dest);
  fs.chmodSync(dest, fs.statSync(path.join(root, from)).mode & 0o777);
}

for (const { from, to } of DIRS) {
  fs.cpSync(path.join(root, from), path.join(kit, to), { recursive: true });
}

const skillSource = fs.readFileSync(path.join(root, SKILL_SOURCE), "utf-8");
const skillText = kitUrl
  ? renderSkill(
      skillSource,
      skillVariables({
        origin: new URL(kitUrl).origin,
        version: pkg.version,
        docVersion,
        kitFile: new URL(kitUrl).pathname.replace(/^\/+/, ""),
        kitUrl
      })
    )
  : stampSkillVersions(skillSource, { version: pkg.version, docVersion });
fs.writeFileSync(path.join(kit, "SKILL.md"), skillText);

const lucideIconsDir = path.join(root, "node_modules/lucide-react/dist/esm/icons");
const lucideNames = fs.existsSync(lucideIconsDir)
  ? fs
      .readdirSync(lucideIconsDir)
      .filter((f) => f.endsWith(".mjs"))
      .map((f) => f.slice(0, -4))
      .sort()
      .join(",")
  : "";

for (const { from, to } of BUNDLES) {
  const dest = path.join(kit, to);
  if (from.endsWith(".ts")) {
    await build({
      entryPoints: [path.join(root, from)],
      outfile: dest,
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node18",
      define: {
        __FISH_APP_VERSION__: JSON.stringify(pkg.version),
        __FISH_KIT_MANIFEST_URL__: JSON.stringify(kitOrigin ? `${kitOrigin}/${STABLE_MANIFEST}` : ""),
        __FISH_KIT_INSTALL_URL__: JSON.stringify(kitOrigin ? `${kitOrigin}/${STABLE_KIT}` : ""),
        __FISH_LUCIDE_NAMES__: JSON.stringify(lucideNames)
      },
      minify: true,
      legalComments: "none",
      logLevel: "warning"
    });
  } else {
    fs.copyFileSync(path.join(root, from), dest);
  }
  fs.chmodSync(dest, 0o755);
}

for (const { from, to } of BROWSER_BUNDLES) {
  await build({
    entryPoints: [path.join(root, from)],
    outfile: path.join(kit, to),
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "chrome100",
    minify: true,
    legalComments: "none",
    logLevel: "warning"
  });
  fs.chmodSync(path.join(kit, to), 0o644);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const emitted = [
  path.join(kit, "SKILL.md"),
  ...FILES.map((f) => path.join(kit, f.to)),
  ...DIRS.flatMap((d) => walk(path.join(kit, d.to))),
  ...BUNDLES.map((f) => path.join(kit, f.to)),
  ...BROWSER_BUNDLES.map((f) => path.join(kit, f.to))
];
const bytes = emitted.reduce((sum, file) => sum + fs.statSync(file).size, 0);
console.log(
  `\n  kit    dist/fish-agent-kit  ${(bytes / 1024).toFixed(1)} KB, ${emitted.length} files ` +
    `(shell 2 ×)`
);
console.log(
  kitUrl
    ? `  skill  SKILL.md pinned to ${kitUrl}\n`
    : `  skill  SKILL.md stamped v${pkg.version} / dialect ${docVersion}; release URLs unset\n`
);
