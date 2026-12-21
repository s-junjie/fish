

export interface FlagSpec {

  name: string;
  short?: string;
  arity: 0 | 1;

  display?: string;

  required?: boolean;
}

export interface FormSpec {

  head: string;

  verbs?: string[];
  flags: FlagSpec[];

  syntax?: string;
}

export interface CommandSpec {
  name: string;
  desc: string;
  forms: FormSpec[];
}

const on = (name: string): FlagSpec => ({ name, arity: 0 });

const of = (name: string, display: string, required = false): FlagSpec => ({
  name,
  arity: 1,
  display,
  required
});

const OUT = { name: "--out", short: "-o", arity: 1, display: "-o|--out FILE" } as const satisfies FlagSpec;

const DOC = "<doc.fish.html | doc.json>";

export const COMMANDS: CommandSpec[] = [
  {
    name: "check",
    desc: "normalize + validate the document block and print what the engine would change.",
    forms: [
      {
        head: `check ${DOC}`,
        flags: [
          on("--json"),
          on("--strict"),
          on("--geometry"),
          on("--audit"),
          of("--audit-tolerance", "--audit-tolerance N"),
          on("--strict-assets"),
          of("--page", "--page <id>"),
          of("--skip-page", "--skip-page <id|name>"),
          on("--all-pages"),
          of("--baseline", "--baseline <doc>")
        ]
      }
    ]
  },
  {
    name: "brief",
    desc: "report the tokens, styles and assets the document carries — or, with no document yet, the intent record and material in the current working directory (cwd).",
    forms: [{ head: `brief [${DOC}]`, flags: [on("--outline"), of("--depth", "--depth N"), on("--json")] }]
  },
  {
    name: "query",
    desc: "find element IDs matching type, name pattern, parent, fill/token, font size, or text content.",
    forms: [
      {
        head: `query ${DOC}`,
        flags: [
          of("--page", "--page <id>"),
          of("--type", "--type <type,...>"),
          of("--name", "--name <pattern>"),
          of("--parent", "--parent <id>"),
          on("--direct"),
          of("--fill", "--fill <hex|$token>"),
          of("--token", "--token <id|$name>"),
          of("--font-size", "--font-size N"),
          of("--text", "--text <substring>"),
          of("--limit", "--limit N"),
          on("--json")
        ]
      }
    ]
  },
  {
    name: "inspect",
    desc: `report ONE element: the box it actually got, its effective style, its parents,
         and — for an instance — the slots its overrides may address.`,
    forms: [{ head: `inspect <elementId> ${DOC}`, flags: [on("--all"), on("--dsl"), of("--depth", "--depth N"), on("--json")] }]
  },
  {
    name: "dump",
    desc: "export a document page as Flat DSL to stdout.",
    forms: [{ head: `dump ${DOC}`, flags: [of("--page", "--page <id>"), of("--depth", "--depth N")] }]
  },
  {
    name: "compact",
    desc: "emit the canonical compact JSON of a document, assets preserved.",
    forms: [{ head: `compact ${DOC}`, flags: [OUT] }]
  },
  {
    name: "diff",
    desc: "compare pages, tokens, styles, assets and elements between two documents.",
    forms: [{ head: `diff ${DOC} ${DOC}`, flags: [on("--json")] }]
  },
  {
    name: "schema",
    desc: "list definitions/keys, read a dsl.md topic (--topic syntax returns the Flat DSL grammar), or look up one key or definition in tools/fish.schema.json (aliases resolve).",
    forms: [{ head: "schema [key]", flags: [on("--list"), of("--find", "--find WORD"), of("--topic", "--topic TOPIC"), on("--json")] }]
  },
  {
    name: "assets",
    desc: "inspect doc.assets[] with the size each one costs; search, import, convert SVG icons, embed or prune.",
    forms: [
      { head: `assets ${DOC}`, flags: [on("--json")] },
      {
        head: "assets search <query>",
        verbs: ["search"],
        flags: [
          of("--source", "--source openverse|wikimedia|pixabay|lucide|ri"),
          of("--limit", "--limit N"),
          of("--size", "--size N"),
          of("--stroke-width", "--stroke-width N"),
          of("--add-to", "--add-to <doc>"),
          of("--pick", "--pick N"),
          on("--embed"),
          of("--to", "--to <elementId>"),
          on("--replace"),
          on("--trim"),
          on("--json")
        ]
      },
      {
        head: "assets icon <svg...>",
        verbs: ["icon"],
        flags: [
          of("--size", "--size N"),
          of("--stroke-width", "--stroke-width N"),
          of("--name", "--name N"),
          on("--json")
        ]
      },
      {
        head: "assets import <file|url...> <doc.fish.html>",
        verbs: ["import"],
        flags: [
          of("--name", "--name N"),
          of("--credit-name", "--credit-name N"),
          of("--credit-url", "--credit-url <url>"),
          of("--to", "--to <elementId>"),
          on("--replace"),
          on("--trim"),
          on("--json")
        ]
      },
      {
        head: "assets embed <doc.fish.html>",
        verbs: ["embed"],
        flags: [of("--id", "--id <assetId>"), on("--all"), on("--json")],
        syntax: "assets embed <doc.fish.html> (--id <assetId> | --all) [--json]"
      },
      {
        head: "assets prune <doc.fish.html>",
        verbs: ["prune"],
        flags: [on("--json")]
      }
    ]
  },
  {
    name: "apply",
    desc: "run Flat DSL blocks (default) or low-level JSON ops against the document block; atomic by default, --partial commits valid blocks and reports failed/skipped ones with line numbers.",
    forms: [
      {
        head: `apply <ops.fish | ops.json | -> <doc.fish.html>`,
        flags: [OUT, on("--dsl"), on("--partial"), on("--compact"), on("--check"), on("--strict"), on("--strict-assets"), on("--embed"), on("--json")]
      }
    ]
  },
  {
    name: "comments",
    desc: 'read a thread and its local context, and reply or resolve in the "#fish-comments" block.',
    forms: [
      { head: "comments list|pending <doc.fish.html>", verbs: ["list", "pending"], flags: [on("--json")] },
      { head: "comments context <doc.fish.html> <threadId>", verbs: ["context"], flags: [] },
      { head: "comments reply <doc.fish.html> <threadId>", verbs: ["reply"], flags: [of("--text", "--text <text>", true)] },
      { head: "comments resolve <doc.fish.html> <threadId>", verbs: ["resolve"], flags: [of("--reply", "--reply <text>")] }
    ]
  },
  {
    name: "import",
    desc: "measure a page in a real browser and emit an editable document.",
    forms: [
      {
        head: "import <page.html>",
        flags: [
          OUT,
          of("--viewport", "--viewport N"),
          of("--viewport-height", "--viewport-height N"),
          of("--name", "--name N"),
          of("--template", "--template FILE"),
          on("--compact"),
          on("--json")
        ]
      }
    ]
  },
  {
    name: "compose",
    desc: "inject a design.json into the shell without regex pitfalls or string corruption.",
    forms: [{ head: "compose <design.json | -> [template.fish.html]", flags: [OUT, on("--compact")] }]
  },
  {
    name: "export",
    desc: "render a PNG of a document through a headless browser (PNG only).",
    forms: [
      {
        head: "export <doc.fish.html>",
        flags: [
          OUT,
          of("--out-dir", "--out-dir DIR"),
          of("--scale", "--scale N"),
          of("--page", "--page <id>"),
          of("--pages", "--pages <id,...>"),
          of("--exclude", "--exclude <id,...>"),
          on("--all-pages"),
          of("--element", "--element ID"),
          of("--format", "--format png")
        ]
      }
    ]
  }
];

const BY_NAME = new Map(COMMANDS.map((spec) => [spec.name, spec]));

export const commandSpec = (name: string): CommandSpec | undefined => BY_NAME.get(name);

export interface ParsedArgs {

  values: Map<string, string | true>;
  positionals: string[];
}

export type ParseResult = { ok: true; value: ParsedArgs } | { ok: false; message: string };

function flagIndex(spec: CommandSpec): Map<string, FlagSpec> {
  const index = new Map<string, FlagSpec>();
  for (const form of spec.forms) {
    for (const flag of form.flags) {
      index.set(flag.name, flag);
      if (flag.short) index.set(flag.short, flag);
    }
  }
  return index;
}

function resolveForm(spec: CommandSpec, positionals: string[]): FormSpec {
  const verb = positionals[0];
  return (
    spec.forms.find((form) => form.verbs?.includes(verb)) ??
    spec.forms.find((form) => !form.verbs) ??
    spec.forms[0]
  );
}

export function parseArgs(rest: string[], spec: CommandSpec): ParseResult {
  const index = flagIndex(spec);
  const values: ParsedArgs["values"] = new Map();
  const positionals: string[] = [];

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];

    if (token.length < 2 || !token.startsWith("-")) {
      positionals.push(token);
      continue;
    }
    const flag = index.get(token);
    if (!flag) return { ok: false, message: `unknown option "${token}" for ${spec.name}` };
    if (flag.arity === 0) {
      values.set(flag.name, true);
      continue;
    }
    const next = rest[i + 1];
    if (next === undefined) return { ok: false, message: `${token} needs a value` };
    values.set(flag.name, next);
    i += 1;
  }

  const form = resolveForm(spec, positionals);
  for (const name of values.keys()) {
    if (!form.flags.some((flag) => flag.name === name)) {
      return { ok: false, message: `option "${name}" is not accepted by "fish ${form.head}"` };
    }
  }

  return { ok: true, value: { values, positionals } };
}

function flagsOf(form: FormSpec): string {
  return form.flags
    .map((flag) => {
      const body = flag.display ?? flag.name;
      return ` ${flag.required ? body : `[${body}]`}`;
    })
    .join("");
}

export function formLine(form: FormSpec): string {
  return `  ./fish ${form.syntax ?? `${form.head}${flagsOf(form)}`}`;
}

export function renderUsage(): string {
  const lines = COMMANDS.flatMap((spec) => spec.forms.map(formLine));
  const descriptions = COMMANDS.map((spec) => `${spec.name.padEnd(9)}${spec.desc}`);
  return `${lines.join("\n")}\n\n${descriptions.join("\n")}`;
}
