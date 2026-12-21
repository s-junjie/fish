

import "../plugins/install-host-bridge";
import fs from "node:fs";
import { assetsCommand, compactCommand } from "./fish-assets";
import { diffCommand } from "./fish-diff";
import { importHtmlPage } from "./html-import";
import { kitIdentityCheck, kitRootOf } from "./kit-identity";
import { checkKitUpdate } from "./kit-update";
import type { KitUpdate } from "./kit-update";
import { brief } from "./fish-brief";
import { queryCommand } from "./fish-query";
import { dumpCommand, inspect } from "./fish-inspect";
import { commentsCommand } from "./fish-comments";
import { APP_VERSION } from "../version";
import { auditToleranceOf } from "../export-request";
import { check } from "./fish-check";
import { applyAsync } from "./fish-apply";
import { compose } from "./fish-compose";
import { exportDocument } from "./fish-export";
import { schemaCommand } from "./fish-schema";
import { commandSpec, parseArgs, renderUsage } from "./command-spec";

const USAGE = `fish — the FISH agent CLI (nothing to install)

  ./fish --version [--check]
${renderUsage()}

Exit codes: 0 clean, 1 an error diagnostic or a failed op, 2 bad usage.

--check  (with --version) ask the release origin whether a newer FISH is published.
         This is the manual form of a check that otherwise runs at most once a day,
         silently, and only reports a kit that is behind. FISH_NO_UPDATE_CHECK=1
         turns both off.

What a report means, and which check to run when: references/workflow.md.
What each flag's diagnostics are: references/dsl.md.
The key contract is tools/fish.schema.json — one published spelling per key; run ./fish schema to list definitions and keys, or query ./fish schema <key|Def> or --find <word> (never read the whole file).
This text is the syntax, not the judgement.
`;

function main(argv: string[]): number | Promise<number> {

  if (argv[0] === "--version" || argv[0] === "-v" || argv[0] === "version") {
    console.log(`fish ${APP_VERSION}`);
    if (!argv.includes("--check")) return 0;
    return checkKitUpdate({ force: true }).then((result) => {
      console.log(freshnessLine(result));
      return 0;
    });
  }
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h") || argv.includes("help")) {
    console.log(USAGE);
    return 0;
  }

  const identity = kitIdentityCheck(kitRootOf(process.argv[1]));
  if (identity.status === "mismatch") {
    console.error(identity.message);
    return 2;
  }
  return checkKitUpdate().then((result) => {

    if (result.status === "behind" && !result.fromCache) console.error(result.message);
    return dispatch(argv);
  });
}

function dispatch(argv: string[]): number | Promise<number> {
  const [command, ...rest] = argv;
  const spec = commandSpec(command);
  if (!spec) return usage(`unknown command "${command}"`);

  const parsed = parseArgs(rest, spec);
  if (!parsed.ok) return usage(parsed.message);

  const { values, positionals: args } = parsed.value;
  const valueOf = (name: string): string | undefined => {
    const value = values.get(name);
    return typeof value === "string" ? value : undefined;
  };
  const numberOf = (name: string): number | undefined => {
    const value = valueOf(name);
    return value !== undefined ? Number(value) : undefined;
  };

  const opts = {
    json: values.has("--json"),
    check: values.has("--check"),
    strict: values.has("--strict"),
    geometry: values.has("--geometry"),
    audit: values.has("--audit"),
    strictAssets: values.has("--strict-assets"),
    page: valueOf("--page"),
    skipPage: valueOf("--skip-page"),
    allPages: values.has("--all-pages"),
    baseline: valueOf("--baseline"),
    outline: values.has("--outline"),
    depth: numberOf("--depth"),
    type: valueOf("--type"),
    parent: valueOf("--parent"),
    direct: values.has("--direct"),
    fill: valueOf("--fill"),
    token: valueOf("--token"),
    fontSize: numberOf("--font-size"),
    topic: valueOf("--topic"),
    compact: values.has("--compact"),
    dsl: values.has("--dsl"),
    partial: values.has("--partial"),
    embed: values.has("--embed"),
    all: values.has("--all"),
    replace: values.has("--replace"),
    trim: values.has("--trim"),
    out: valueOf("--out"),
    outDir: valueOf("--out-dir"),
    pages: valueOf("--pages"),
    exclude: valueOf("--exclude"),
    format: valueOf("--format"),
    scale: numberOf("--scale"),
    element: valueOf("--element"),
    source: valueOf("--source"),
    limit: numberOf("--limit"),
    size: numberOf("--size"),
    strokeWidth: numberOf("--stroke-width"),
    addTo: valueOf("--add-to"),
    to: valueOf("--to"),
    pick: numberOf("--pick"),
    id: valueOf("--id"),
    name: valueOf("--name"),
    creditName: valueOf("--credit-name"),
    creditUrl: valueOf("--credit-url"),
    viewport: numberOf("--viewport"),
    viewportHeight: numberOf("--viewport-height"),
    template: valueOf("--template"),
    auditTolerance: auditToleranceOf(valueOf("--audit-tolerance")),
    reply: valueOf("--reply"),
    text: valueOf("--text"),
    list: values.has("--list"),
    find: valueOf("--find")
  };
  if (command === "check") {
    if (args.length < 1) return usage("check needs a document");
    return check(args[0], opts);
  }

  if (command === "brief") return brief(args[0] ?? null, opts);
  if (command === "query") {
    if (args.length < 1) return usage("query needs a document");
    return queryCommand(args[0], opts);
  }
  if (command === "inspect") {
    if (args.length < 2) return usage("inspect needs an element id and a document");

    const [first, second] = fs.existsSync(args[0]) ? [args[1], args[0]] : [args[0], args[1]];
    return inspect(second, first, { json: opts.json, allSlots: opts.all, dsl: opts.dsl, depth: opts.depth });
  }
  if (command === "dump") {
    if (args.length < 1) return usage("dump needs a document");
    return dumpCommand(args[0], { page: opts.page, depth: opts.depth });
  }
  if (command === "compact") {
    if (args.length < 1) return usage("compact needs a document");
    return compactCommand(args[0], opts);
  }
  if (command === "diff") {
    if (args.length < 2) return usage("diff needs two documents: diff <v1> <v2>");
    return diffCommand(args[0], args[1], { json: opts.json });
  }
  if (command === "schema") {
    if (args.length > 1) return usage("schema takes at most one key or definition");
    const modeCount = [args.length > 0, opts.list, opts.find !== undefined, opts.topic !== undefined].filter(Boolean).length;
    if (modeCount > 1) {
      return usage("pass either <key|Def>, --list, --find WORD, or --topic TOPIC");
    }
    return schemaCommand(args[0] ?? "", { json: opts.json, list: opts.list, find: opts.find, topic: opts.topic });
  }
  if (command === "assets") {
    return assetsCommand(args, opts);
  }
  if (command === "comments") {
    return commentsCommand(args, opts);
  }
  if (command === "apply") {
    if (args.length < 2) return usage("apply needs ops and a document");
    return applyAsync(args[0], args[1], opts);
  }
  if (command === "import") {
    if (args.length < 1) return usage("import needs a .html page");
    return importHtmlPage(args[0], {
      out: opts.out,
      viewport: opts.viewport,
      viewportHeight: opts.viewportHeight,
      name: opts.name,
      compact: opts.compact,
      json: opts.json,
      template: opts.template
    });
  }
  if (command === "compose") {
    const jsonFile = args[0];
    const templateFile = args[1] ?? (opts.out ? "templates/blank.fish.html" : undefined);
    if (!jsonFile || !templateFile) return usage("compose needs a design.json and a template.fish.html (or --out with default template)");
    return compose(jsonFile, templateFile, opts);
  }
  if (command === "export") {
    if (args.length < 1) return usage("export needs a document (.fish.html)");
    return exportDocument(args[0], opts);
  }
  return usage(`unknown command "${command}"`);
}

function freshnessLine(result: KitUpdate): string {
  switch (result.status) {
    case "behind":
      return result.message;
    case "current":
      return `  release ${result.latest} — this kit is current.`;
    case "unknown":
      return "  the release could not be read (offline, or the origin did not answer) — this kit may be behind.";
    case "off":
      if (result.reason === "opted-out") return "  release check is off (FISH_NO_UPDATE_CHECK).";
      if (result.reason === "dev-build") return "  a dev build has no release to compare against.";
      return "  this build carries no release origin, so there is nothing to check against.";
  }
}

function usage(message: string): number {
  console.error(`${message}\n\n${USAGE}`);
  return 2;
}

const cliResult = main(process.argv.slice(2));
if (typeof cliResult === "number") {
  process.exitCode = cliResult;
} else {
  cliResult.then((code) => {
    process.exitCode = code;
  });
}
