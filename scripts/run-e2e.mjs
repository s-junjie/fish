import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const rootDir = process.cwd();
const distHtml = path.resolve(rootDir, "dist/index.html");

if (!fs.existsSync(distHtml)) {
  console.error("dist/index.html not found! Run 'npm run build' first.");
  process.exit(1);
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-e2e-"));
const pristine = path.join(workDir, "index.html");
fs.cpSync(distHtml, pristine);

const e2eDir = path.resolve(rootDir, "tests/e2e");
const specs = fs
  .readdirSync(e2eDir)
  .filter((f) => f.endsWith(".spec.mjs"))
  .sort();

const argConcurrency = (() => {
  if (process.argv.includes("--serial")) return 1;
  const env = Number(process.env.FISH_E2E_CONCURRENCY);
  if (Number.isFinite(env) && env >= 1) return Math.floor(env);
  return Math.max(2, Math.min(6, os.cpus().length - 2));
})();
const concurrency = Math.max(1, Math.min(argConcurrency, specs.length));

console.log(
  `\n=== Running ${specs.length} E2E Test Suites, ${concurrency} at a time ` +
    `(isolated copies of dist/index.html) ===\n`
);

let passedSuites = 0;
let failedSuites = 0;
const failures = [];

function runSpec(spec) {
  return new Promise((resolve) => {
    const specPath = path.join(e2eDir, spec);
    const specDir = path.join(workDir, spec.replace(/\.spec\.mjs$/, ""));
    fs.mkdirSync(specDir, { recursive: true });
    const shell = path.join(specDir, "index.html");
    fs.cpSync(pristine, shell);

    const start = Date.now();
    const child = spawn("node", [specPath, shell], { cwd: rootDir, stdio: ["ignore", "pipe", "pipe"] });

    let output = "";
    child.stdout.on("data", (c) => { output += c; });
    child.stderr.on("data", (c) => { output += c; });

    let settled = false;
    const finish = (status, note = "") => {
      if (settled) return;
      settled = true;
      const duration = ((Date.now() - start) / 1000).toFixed(2);
      if (status === 0) {
        passedSuites++;
        console.log(`✔ [${spec}] PASSED (${duration}s)\n`);
      } else {
        failedSuites++;
        failures.push(spec);
        console.error(`✖ [${spec}] FAILED${note} (${duration}s)\n`);
        if (output.trim()) console.error(output.trimEnd() + "\n");
      }
      resolve();
    };

    child.on("error", (err) => {
      output += `\n${err.stack || err}`;
      finish(-1, " (could not start)");
    });
    child.on("close", (code, signal) => {
      if (signal) finish(-1, ` (killed by ${signal})`);
      else finish(code);
    });
  });
}

async function runAll() {
  let next = 0;
  const worker = async () => {
    while (next < specs.length) {
      const spec = specs[next++];
      console.log(`▶ [${spec}]`);
      await runSpec(spec);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

await runAll();

if (!fs.existsSync(distHtml)) {
  console.warn("\n! dist/index.html is gone (a concurrent build emptied outDir) — left for it to finish.\n");
} else if (fs.statSync(distHtml).size !== fs.statSync(pristine).size) {
  console.warn("\n! dist/index.html changed while the suite ran (an open tab auto-saves to it) — restored.\n");
  fs.cpSync(pristine, distHtml);
}

fs.rmSync(workDir, { recursive: true, force: true });

console.log(`===============================================`);
console.log(`E2E Summary: ${passedSuites} passed, ${failedSuites} failed`);
if (failures.length) console.log(`Failed: ${failures.join(", ")}`);
console.log(`===============================================\n`);

if (failedSuites > 0) {
  process.exit(1);
}