import { describe, it, expect } from "vitest";
import { getActivePage } from "../src/core/dsl/document-ops";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import versions from "../src/core/dsl/versions.json";
import schema from "../src/core/dsl/fish.schema.json";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import { OVERRIDABLE_PROPERTIES } from "../src/core/dsl/constants";
import { normalizeDesignDocument, CANONICAL_KEYS } from "../src/core/dsl/normalize";
import { FIT_ALIASES } from "../src/core/dsl/normalize/shared";
import { WRITTEN_ELEMENT_KEYS, INPUT_ONLY_KEYS, writtenKeyOf } from "../src/core/dsl/written-keys";
import { CSS_KEY_MAP } from "../src/core/dsl/css-spelling";
import { REGISTRY_NO_CSS_EQUIVALENT as NO_CSS_EQUIVALENT } from "../src/core/dsl/property-registry";
import { ADJUST_KEYS } from "../src/core/dsl/color-filter";
import { en } from "../src/i18n";
import { LAYOUT_KEYS, GRID_ONLY_LAYOUT_KEYS, FLEX_ONLY_LAYOUT_KEYS } from "../src/core/dsl/normalize/auto-layout";
import { createEmptyDocument } from "../src/core/data-bridge";
import { NODE_BLOCK_TYPES } from "../src/plugins/_shared/agent-core/flat-dsl/types";
import { FLAT_DSL_AT_RULES, FLAT_DSL_GRAMMAR } from "../src/plugins/_shared/agent-core/flat-dsl/grammar";
import { parseDslSections } from "../src/plugins/_shared/agent-core/dsl-sections";
import { APP_VERSION } from "../src/core/version";
import {
  ELEMENT_TYPES,
  BOOLEAN_OPS,
  AUTO_LAYOUT_MODES,
  AUTO_LAYOUT_DIRECTIONS,
  PAINT_TYPES,
  EFFECT_TYPES,
  WIDTH_SIZING_MODES,
  MASK_MODES,
  BLEND_MODES,
} from "../src/core/dsl/schema-enums";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf-8");
const DSL_DOC = "src/plugins/_shared/agent-core/dsl.md";
const docBlock = (html: string) =>
  /<script\s+id=["']design-doc["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1] ?? "";


describe("the document dialect has one source", () => {
  it("derives the reader constant from versions.json", () => {
    expect(LATEST_DOCUMENT_VERSION).toBe(versions.current);
  });

  it("keeps the bundled JSON schema on the current dialect", () => {
    expect(schema.properties.version.enum).toEqual([versions.current]);
  });

it("declares no duplicate key, which JSON would silently resolve to the last", () => {
    const raw = read("src/core/dsl/fish.schema.json");

const report: string[] = [];
    const stack: Array<{ keys: Set<string>; path: string }> = [];
    const tokens = /"(?:[^"\\]|\\.)*"\s*:|[{}\[\]]/g;
    let path: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = tokens.exec(raw))) {
      const tok = m[0];
      if (tok === "{" || tok === "[") {
        stack.push({ keys: new Set(), path: path.join("/") });
        path = [...path, "[]"];
      } else if (tok === "}" || tok === "]") {
        stack.pop();
        path = path.slice(0, -1);
      } else {
        const key = JSON.parse(tok.slice(0, tok.lastIndexOf(":"))) as string;
        const frame = stack[stack.length - 1];
        if (frame) {
          if (frame.keys.has(key)) report.push(`${frame.path || "<root>"}: "${key}" declared twice`);
          frame.keys.add(key);
        }
      }
    }
    expect(report, report.join("; ")).toEqual([]);
  });

it("keeps the runtime enum copy in step with fish.schema.json", () => {
    const defs = schema.definitions;
    expect([...ELEMENT_TYPES]).toEqual(defs.DesignElement.properties.type.enum);
    expect([...BOOLEAN_OPS]).toEqual(defs.BooleanOp.enum);
    expect([...AUTO_LAYOUT_MODES]).toEqual(defs.AutoLayout.properties.mode.enum);
    expect([...AUTO_LAYOUT_DIRECTIONS]).toEqual(defs.AutoLayout.properties.direction.enum);
    expect([...PAINT_TYPES]).toEqual(defs.Paint.properties.type.enum);
    expect([...EFFECT_TYPES]).toEqual(defs.Effect.properties.type.enum);
    expect([...WIDTH_SIZING_MODES]).toEqual(defs.ElementSizing.properties.width.enum);
    expect([...MASK_MODES]).toEqual(defs.MaskMode.enum);
    expect([...BLEND_MODES]).toEqual(defs.BlendMode.enum);
  });

it("publishes the input spellings the normalizer accepts", () => {
    const width = (schema.definitions.DesignElement.properties as any).width;
    const widths = width.oneOf.find((branch: any) => Array.isArray(branch.enum))?.enum ?? [];
    expect(widths).toEqual([...WIDTH_SIZING_MODES]);
    const sizing = (schema.definitions.DesignElement.properties as any).sizing;
    expect(sizing.oneOf.some((branch: any) => branch.type === "string")).toBe(true);
  });

  it("keeps the showcase document's version a build-time substitution", () => {
    expect(docBlock(read("index.html"))).toContain('"version": "__FISH_DOC_VERSION__"');
    expect(read("vite.config.ts")).toContain("__FISH_DOC_VERSION__");
  });

it("keeps the in-app Figma importer free of a hardcoded dialect", () => {
    const importer = read("src/plugins/importer/figma/figma-import.ts");
    expect(importer).not.toMatch(/version:\s*["']0\./);
    expect(importer).not.toMatch(/LATEST_DOCUMENT_VERSION|versions\.json/);
expect(importer).toContain("pages,");
    expect(importer).toContain("elements:");
  });

  it("stamps a new document with the current dialect", () => {
    expect(createEmptyDocument().version).toBe(LATEST_DOCUMENT_VERSION);
  });

describe("the app version has one source", () => {
    const pkg = JSON.parse(read("package.json")) as { version: string };

    it("stamps the shell from package.json", () => {
      const config = read("vite.config.ts");
      expect(config).toContain("__FISH_APP_VERSION__: JSON.stringify(pkg.version)");
      expect(APP_VERSION).toBe(pkg.version);
    });

    it("has the release manifest claim that same version", () => {
const writer = read("scripts/write-release-manifest.mjs");
      expect(writer).toContain('path.resolve(process.cwd(), "package.json")');
      expect(writer).toMatch(/version:\s*pkg\.version/);
      expect(writer).not.toMatch(/version:\s*"[0-9]+\.[0-9]+/);
    });

    it("makes the update path compare against the stamped version, not a literal", () => {
      expect(read("src/core/update/check.ts")).toContain("isNewer(release.version, APP_VERSION)");
      expect(read("src/core/update/check.ts")).not.toMatch(/APP_VERSION\s*[,)]?\s*$/m);
    });
  });

it("keeps dsl.md describing the current dialect", () => {
    const skill = read(DSL_DOC);
    expect(skill).toContain(`"version": "${versions.current}"`);
    expect(skill).toContain("Local Coordinate Convention");
    expect(skill).not.toContain("canvas absolute");
  });

it("keeps dsl.md's blend vocabulary in step with the engine's", () => {
    const line = read(DSL_DOC)
      .split("\n")
      .find((l) => l.includes("**Blend mode**"));
    expect(line, "dsl.md states the blend vocabulary").toBeTruthy();
    for (const mode of BLEND_MODES) {
      expect(line!, `${mode} is a published blend mode`).toContain(`\`${mode}\``);
    }
  });

  it("reads a document at the current version without relabelling it", () => {
    const res = normalizeDesignDocument({ version: versions.current, elements: [] });
    expect(res.document.version).toBe(versions.current);
  });

describe.skipIf(!fs.existsSync(path.join(root, "dist/index.html")))("the built shell", () => {
it("keeps the loader last, so the app mounts before the first paint", () => {
      const shell = read("dist/index.html");
      const bodyClose = shell.lastIndexOf("</body>");
      const loader = shell.lastIndexOf("<script>", bodyClose);
      expect(loader, "no inline loader before </body>").toBeGreaterThan(0);
      const app = shell.indexOf('<div id="app">');
      expect(app, "no mount point before the loader").toBeGreaterThan(-1);
      expect(app, "the loader runs before #app exists").toBeLessThan(loader);
      expect(shell.indexOf('type="fish/deflate-b86"'), "the payloads live with the loader").toBeLessThan(loader);
      expect(shell, "the runtime is still inline").not.toContain('<script type="module"');
    });

it("names in dsl.md only the blocks the shell actually carries", () => {
      const skill = read(DSL_DOC);
      const shell = read("dist/index.html");
      for (const id of ["design-doc", "fish-rt-css", "fish-rt"]) {
        expect(skill, `dsl.md does not mention #${id}`).toContain(`#${id}`);
        expect(shell, `the shell has no #${id}`).toContain(`id="${id}"`);
      }
    });
  });
});

describe("hand-written schema copies stay in step", () => {
  const sameSet = (a: readonly string[], b: readonly string[]) =>
    expect([...a].sort()).toEqual([...b].sort());

  it("keeps the overridable property list in step with fish.schema.json", () => {
    const schemaList =
      schema.definitions.DesignElement.properties.overrides.items.properties.property.enum;
    sameSet(OVERRIDABLE_PROPERTIES, schemaList);
  });

it("publishes exactly the keys the file writes", () => {
    for (const key of CANONICAL_KEYS) {
      expect(key.includes("_"), `snake_case key listed: ${key}`).toBe(false);
    }
    sameSet([...WRITTEN_ELEMENT_KEYS], Object.keys(schema.definitions.DesignElement.properties));
  });

  it("publishes no input-only alias", () => {
    const published = Object.keys(schema.definitions.DesignElement.properties);
    expect(published.filter((key) => INPUT_ONLY_KEYS.has(key))).toEqual([]);
    for (const key of published) {
      expect(writtenKeyOf(key), `${key} must be its own published spelling`).toBe(key);
    }
    expect([...INPUT_ONLY_KEYS].filter((key) => WRITTEN_ELEMENT_KEYS.has(key))).toEqual([]);
  });

  it("publishes CSS names, and camelCase only where CSS has no property", () => {
    const published = Object.keys(schema.definitions.DesignElement.properties);
    for (const key of published.filter((name) => /[a-z][A-Z]/.test(name))) {
      expect(
        key in NO_CSS_EQUIVALENT || key in CSS_KEY_MAP,
        `${key} has a CSS name or must be exempt in css-spelling.ts`
      ).toBe(true);
    }
    expect(INPUT_ONLY_KEYS.has("grid-area")).toBe(true);
  });

  it("allows every CSS-spelled written value in DesignElement.properties", () => {
    const resolveRef = (branch: any): any =>
      typeof branch?.$ref === "string"
        ? branch.$ref
            .replace(/^#\//, "")
            .split("/")
            .reduce((acc: any, seg: string) => acc?.[seg], schema)
        : branch;

    const matchesSchema = (val: unknown, node: any): boolean => {
      const s = resolveRef(node);
      if (!s) return false;
      if (Array.isArray(s.oneOf)) return s.oneOf.filter((b: any) => matchesSchema(val, b)).length === 1;
      if (Array.isArray(s.anyOf)) return s.anyOf.some((b: any) => matchesSchema(val, b));
      if (Array.isArray(s.enum)) return s.enum.includes(val);
      if (s.type === "number") return typeof val === "number";
      if (s.type === "string") {
        if (typeof val !== "string") return false;
        return typeof s.pattern === "string" ? new RegExp(s.pattern).test(val) : true;
      }
      if (s.type === "array") return Array.isArray(val);
      return false;
    };

    const props = schema.definitions.DesignElement.properties as Record<string, any>;
    const samples: Record<string, unknown[]> = {
      x: [0, "0", "12.5px", "-4px"],
      y: [0, "0", "12.5px", "-4px"],
      width: [100, "0", "100px", "fixed", "fit-content", "max-content", "fill"],
      height: [100, "0", "100px", "fixed", "fit-content", "fill"],
      perspective: [800, "0", "900px"],
      gap: [12, "0", "12px", "8px 16px", -8, "-8px", "-8 -4"],
      "row-gap": [8, "0", "8px", -8, "-8px"],
      "column-gap": [8, "0", "8px", -8, "-8px"],
      padding: [12, "0", "8px 16px"],
      margin: [8, "0", "-4px 8px"],
      "border-radius": [8, "0", "8px 16px"],
      "font-size": [16, "16px"],
      "letter-spacing": [0, "0", "-0.5px", "0.05em"],
      "text-decoration": ["underline", "underline line-through", ["underline"]]
    };

    for (const [key, values] of Object.entries(samples)) {
      for (const value of values) {
        expect(matchesSchema(value, props[key]), `${key} should validate ${JSON.stringify(value)}`).toBe(true);
      }
    }
  });

it("keeps the paint fit enum in step with what FIT_ALIASES resolves", () => {
    const resolved = [...new Set(Object.values(FIT_ALIASES))].sort();
    sameSet(schema.definitions.Paint.properties.fit.enum, resolved);
  });

it("keeps the colour axes in step across the engine, the schema, the doc and the panel", () => {
    sameSet(ADJUST_KEYS, Object.keys(schema.definitions.ColorFilter.properties));
    for (const key of ADJUST_KEYS) {
      expect(en.adjust[key], `${key} needs a slider label`).toBeTruthy();
    }

    const lines = read(DSL_DOC).split("\n");
    const start = lines.findIndex((l) => l.includes("**Color filter**"));
    const block: string[] = [];
    for (let i = start; i < lines.length && (i === start || !/^- \*\*/.test(lines[i])); i++) {
      block.push(lines[i]);
    }
    for (const key of ADJUST_KEYS) {
      expect(block.join("\n"), `dsl.md names ${key}`).toContain(`\`${key}\``);
    }
  });

it("states on the layer adjust that only an image layer reads it", () => {
    expect(schema.definitions.Paint.properties.adjust.description).toMatch(/image layer only/i);
  });

it("states that a focal point is three positions", () => {
    expect(schema.definitions.Paint.properties.focalPoint.description).toMatch(/three positions/i);
  });

it("does not tell authors that fonts[] is inert when the export honours it", () => {
    const skill = read(DSL_DOC);
expect(skill).not.toMatch(/renderer does not read it/);
    expect(skill).not.toMatch(/no `@font-face` is injected from it/);
    expect(skill).toMatch(/@font-face[\s\S]*exportCanvasSvg|exportCanvasSvg`? emits an `@font-face`/);
    expect(read("src/core/export-svg-serialize.ts")).toMatch(/serializeFontFaces\(doc\)/);
    expect(read("src/core/export.ts")).toMatch(/serializeDocumentToSvgString/);
  });

it("declares exactly the AssetRef fields the engine stores", () => {
    expect(Object.keys(schema.definitions.AssetRef.properties).sort()).toEqual(
      ["credit", "duration", "height", "id", "name", "uri", "width"].sort()
    );
  });

  it("knows every layout key the schema declares", () => {
for (const key of Object.keys(schema.definitions.AutoLayout.properties)) {
      expect(LAYOUT_KEYS.has(key), `layout key not recognised: ${key}`).toBe(true);
    }
  });

  it("keeps the grid-only and flex-only layout keys apart", () => {
for (const key of GRID_ONLY_LAYOUT_KEYS) {
      expect(FLEX_ONLY_LAYOUT_KEYS.includes(key), `in both lists: ${key}`).toBe(false);
      expect(LAYOUT_KEYS.has(key), `not a recognised layout key: ${key}`).toBe(true);
    }
    for (const key of FLEX_ONLY_LAYOUT_KEYS) {
      expect(LAYOUT_KEYS.has(key), `not a recognised layout key: ${key}`).toBe(true);
    }
  });

  it("names every element type the DSL declares, and keeps its own type", () => {
for (const type of ELEMENT_TYPES) {
      const { document, repairs } = normalizeDesignDocument({
        version: versions.current,
        canvas: { width: 400, height: 300, unit: "px" },
        elements: [{ id: `e_${type}`, type }]
      } as never);
      const el = getActivePage(document).children[0] as { type?: string } | undefined;
      expect(el?.type, `"${type}" did not survive normalization`).toBe(type);
      expect(
        repairs.filter((r) => r.kind === "type"),
        `"${type}" needed a type repair`
      ).toEqual([]);
    }
  });

describe("dsl.md", () => {
    const skill = read(DSL_DOC);
    const section = (title: string) => {
      const start = skill.indexOf(`## ${title}`);
      expect(start, `missing section: ${title}`).toBeGreaterThan(-1);
      const rest = skill.slice(start + 1);
      const end = rest.indexOf("\n## ");
      return end === -1 ? rest : rest.slice(0, end);
    };

    it("documents the complete Flat DSL grammar surface", () => {
      const flat = section("Flat DSL");
      for (const type of NODE_BLOCK_TYPES) {
        expect(flat, `Flat DSL section omits element type ${type}`).toContain(`\`${type}\``);
      }
      for (const rule of FLAT_DSL_AT_RULES) {
        expect(flat, `Flat DSL section omits @${rule}`).toContain(`@${rule}`);
      }
      expect(flat).toContain("bare `#id`");
      expect(flat).toContain("never creates a page");
      expect(FLAT_DSL_GRAMMAR.nodeTypes).toEqual([...NODE_BLOCK_TYPES]);
      expect(FLAT_DSL_GRAMMAR.atRules).toEqual([...FLAT_DSL_AT_RULES]);
      const sections = parseDslSections(skill);
      expect(sections.get("syntax")).toContain("## Flat DSL");
      expect(sections.get("syntax")).toContain("@repeat");
    });

    it("keeps dsl.md as the single Flat DSL specification", () => {
      const agentCoreDir = path.join(root, "src/plugins/_shared/agent-core");
      const specs = fs
        .readdirSync(agentCoreDir)
        .filter((name) => name.endsWith(".md") && name !== "dsl.md")
        .filter((name) => /^##\s+Flat DSL\b/m.test(fs.readFileSync(path.join(agentCoreDir, name), "utf8")));
      expect(specs).toEqual([]);
      expect(fs.existsSync(path.join(agentCoreDir, "dsl.md"))).toBe(true);
    });

    it("documents exactly the element types the DSL has", () => {
const rows = [
        ...section("Element Primitives").matchAll(/^\| `([a-zA-Z-]+)` \|(?! *Payload keys)/gm)
      ].map((m) => m[1]);
      sameSet(rows, ELEMENT_TYPES);
    });

    it("describes an image as a fill, not as an element type", () => {
expect(skill).toMatch(/image is a \*\*fill layer\*\*/);
      expect(skill).not.toMatch(/image fill renders as nothing/);
      expect(ELEMENT_TYPES as readonly string[]).not.toContain("image");
      expect(PAINT_TYPES as readonly string[]).toContain("image");
    });

    it("does not still call space-evenly unsupported now that flex implements it", () => {
const start = skill.indexOf("### What CSS has and this dialect does not");
      expect(start, "missing the unsupported-CSS section").toBeGreaterThan(-1);
      const list = skill.slice(start, skill.indexOf("### What this dialect has", start));
      expect(list, "flex has space-evenly now").not.toContain("space-evenly");
      expect(list, "a row aligns baselines now").not.toContain("align-items: baseline");
      expect(list, "justify-self is still absent").toContain("justify-self");
    });

    it("states the same overridable property list as the engine", () => {
      const line = skill
        .split("\n")
        .find((l) => l.includes("overrides[].property` is restricted to"));
      expect(line, "missing the overridable property list").toBeTruthy();
      const cssToRuntime = Object.fromEntries(
        Object.entries(CSS_KEY_MAP)
          .filter(([runtime, css]) => css !== "(flattened)" && OVERRIDABLE_PROPERTIES.includes(runtime as any))
          .map(([runtime, css]) => [css, runtime])
      );
      const listed = [...line!.matchAll(/`([a-zA-Z-]+)`/g)].map(
        (m) => cssToRuntime[m[1]] ?? m[1]
      );
      sameSet(listed, OVERRIDABLE_PROPERTIES);
    });

it("names no component from src/ui", async () => {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
          const rel = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(rel);
          else if (entry.name.endsWith(".tsx")) files.push(rel);
        }
      };
      walk("src/ui");

const codes = await Promise.all(files.map((file) => fs.promises.readFile(path.join(root, file), "utf-8")));
      const names = new Set<string>();
      for (const code of codes) {
        for (const m of code.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][A-Za-z0-9]*)/g)) names.add(m[1]);
        for (const m of code.matchAll(/export\s+const\s+([A-Z][A-Za-z0-9]*)\s*[:=]/g)) names.add(m[1]);
      }
expect(names.size, "found no exported ui symbols to check against").toBeGreaterThan(100);

      const leaked = [...names]
        .filter((name) => new RegExp(`\\b${name}\\b`).test(skill))
        .sort();
      expect(
        leaked,
        "dsl.md is read by external authors: explain a behaviour, not the component that implements it"
      ).toEqual([]);
    });

it("documents every window.__fish member, and nothing that was removed", () => {
const hook = read("src/ui/hooks/useFishBridge.ts");
      const block = /__fish\s*=\s*\{([\s\S]*?)\n\s{2,4}\};/.exec(hook);
      expect(block, "could not read the __fish object out of useFishBridge.ts").toBeTruthy();
const members = [...block![1].matchAll(/^ {4}(?:get\s+)?([a-zA-Z]+)\s*[:(]/gm)].map((m) => m[1]);
      expect(members.length, "read no members out of __fish").toBeGreaterThan(4);
      for (const member of members) {
        expect(section("Inspection & Verification APIs"), `__fish.${member} is undocumented`).toContain(
          `\`${member}`
        );
      }
    });
  });

describe("headless report channel", () => {
    it("is wired to both the hook and the canvas-only view", () => {
const root = read("src/ui/canvas/CanvasOnlyRoot.tsx");
      expect(root).toContain("useHeadlessReport");
      expect(root).toContain("headlessOrigin=");
      expect(read("src/ui/hooks/useHeadlessReport.ts")).toContain('id = REPORT_ID');
    });

    it("is documented for the author who has to reach it with a browser CLI", () => {
      const skill = read(DSL_DOC);
      expect(skill).toContain("report=1");
      expect(skill).toMatch(/--dump-dom|shot\.sh/);
    });
  });
});

describe("sizing modes are reported when they are not modes", () => {
  const repairsFor = (sizing: unknown) =>
    normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 800, height: 600 },
      elements: [{ id: "t", type: "text", content: "x", sizing, style: { fontSize: 14 } }]
    }).repairs.filter((r) => r.kind === "sizing");

  it("reports a number where a mode belongs, and says where a pixel size goes", () => {
    const [repair] = repairsFor({ width: 200 });
    expect(repair, "a numeric sizing.width was dropped in silence").toBeTruthy();
    expect(repair!.path).toBe("/pages/0/children/0/sizing/width");
    expect(repair!.message).toMatch(/not a sizing mode/);
    expect(repair!.message).toMatch(/element's own width/);
  });

  it("reports each axis separately", () => {
    const paths = repairsFor({ width: 200, height: 40 }).map((r) => r.path);
    expect(paths).toEqual(["/pages/0/children/0/sizing/width", "/pages/0/children/0/sizing/height"]);
  });

  it("reports a misspelt mode", () => {
    expect(repairsFor({ width: "wide" })).toHaveLength(1);
  });

  it("reports a misspelt shorthand instead of dropping the axis in silence", () => {
    const [repair] = repairsFor("max-contentpx");
    expect(repair, "a bad `sizing` string was dropped without a repair").toBeTruthy();
    expect(repair!.path).toBe("/pages/0/children/0/sizing");
    expect(repair!.message).toMatch(/not a sizing mode/);
  });

  it("stays silent for a real mode and for its aliases", () => {
    for (const sizing of [{ width: "fill" }, { width: "hug" }, { height: "auto" }, { width: "max-content" }]) {
      expect(repairsFor(sizing), JSON.stringify(sizing)).toHaveLength(0);
    }
  });

  it("still reports an unknown sizing key", () => {
expect(repairsFor({ width: "fill", depth: "fill" }).map((r) => r.path)).toContain(
      "/pages/0/children/0/sizing/depth"
    );
  });
});
