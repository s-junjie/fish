
import { execSync } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const vitest = path.resolve(root, "node_modules/.bin/vitest");

function step(name, cmd) {
  console.log(`\n=== ${name} ===`);
  console.log(`$ ${cmd}\n`);
  try {
    execSync(cmd, { cwd: root, stdio: "inherit" });
  } catch {
    console.error(`\n✖ ${name} failed — aborting verify.`);
    process.exit(1);
  }
}

step("Type check (tsc --noEmit)", "npx tsc --noEmit");
step("Build", "npm run build");
step("Unit tests (full)", `"${vitest}" run --no-coverage`);
step("E2E (real Chromium)", "node scripts/run-e2e.mjs");

console.log("\n✅ verify passed: typecheck + build + unit + e2e");
