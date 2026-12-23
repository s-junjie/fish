import { describe, it, expect, vi } from "vitest";
import { getActivePage } from "../src/core/dsl/document-ops";
import { normalizeDesignDocument } from "../src/core/dsl/normalize/document";
import { normalizeTextStyle } from "../src/core/dsl/normalize/text-sizing";
import { applyTextTransform } from "../src/core/export-text";
import schema from "../src/core/dsl/fish.schema.json";
import { EFFECT_TYPES } from "../src/core/dsl/schema-enums";
import { mirrorElement } from "../src/core/interactions/line-ops";
import { DesignElement, TextElement } from "../src/core/dsl/types";
import { compose } from "../src/core/cli/fish-compose";
import { assetsCommand, compactCommand } from "../src/core/cli/fish-assets";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { writeDemoFixture } from "./helpers/demo-fixture";

describe("agent improvements: textShadow, flip H/V, and compose stdin", () => {
  it("normalizes textShadow in TextStyle", () => {
    const style = normalizeTextStyle({
      fontFamily: "Inter",
      fontSize: 32,
      color: "#FFFFFF",
      textShadow: "0 0 10px rgba(0,255,255,0.8)"
    }, {});
    expect(style.textShadow).toBe("0 0 10px rgba(0,255,255,0.8)");

    const styleSnake = normalizeTextStyle({
      fontFamily: "Inter",
      fontSize: 32,
      color: "#FFFFFF",
      text_shadow: "0 0 20px #FF00FF"
    }, {});
    expect(styleSnake.textShadow).toBeUndefined();
  });

  it("moves a CSS textShadow into the effect stack on load", () => {
    const doc = {
      version: "0.1",
      id: "doc_shadow_test",
      name: "Shadow Test",
      canvas: { unit: "px", width: 800, height: 600, background: { type: "solid", color: "#111111" } },
      elements: [
        {
          id: "txt_1",
          type: "text",
          content: "GLOWING TEXT",
          x: 50,
          y: 50,
          width: 300,
          height: 60,
          style: {
            fontFamily: "Inter",
            fontSize: 48,
            color: "#00FFFF",
            textShadow: "0 0 20px rgba(0,255,255,0.8), 0 0 40px rgba(0,255,255,0.4)"
          }
        }
      ]
    };

    const res = normalizeDesignDocument(doc);
    const txt = getActivePage(res.document).children[0] as TextElement;
    expect(txt.style.textShadow).toBeUndefined();
    expect(txt.effects?.map((e) => e.type)).toEqual(["drop-shadow", "drop-shadow"]);
    expect(txt.effects?.map((e) => (e as { blur?: number }).blur)).toEqual([40, 20]);
  });

  it("mirrorElement toggles flipX and flipY on non-line elements", () => {
    const rect: DesignElement = {
      id: "r1",
      type: "rect",
      x: 100,
      y: 100,
      width: 100,
      height: 100,
      rotation: 0
    };

    // Horizontal mirror across center toggles flipX
    const h0 = mirrorElement(rect, "h", 150);
    expect(h0.flipX).toBe(true);
    expect(h0.flipY).toBeUndefined();

    // Vertical mirror across center toggles flipY
    const v0 = mirrorElement(rect, "v", 150);
    expect(v0.flipY).toBe(true);
    expect(v0.flipX).toBeUndefined();

    // Repeated toggle flips back
    const h1 = mirrorElement(h0, "h", 150);
    expect(h1.flipX).toBe(false);
  });

  it("compose accepts stdin JSON via file read", async () => {
    const root = path.resolve(__dirname, "..");
    const templatePath = path.join(root, "dist/index.html");
    if (!fs.existsSync(templatePath)) return;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-compose-stdin-"));
    const jsonFile = path.join(tmpDir, "design.json");
    const tmpOut = path.join(tmpDir, "test-stdin-out.fish.html");

    try {
      const designJson = JSON.stringify({
        version: "0.1",
        canvas: { unit: "px", width: 400, height: 300 },
        elements: [
          {
            id: "t1",
            type: "text",
            content: "From Stdin",
            x: 10,
            y: 10,
            width: 100,
            height: 30,
            style: { fontSize: 16, color: "#fff", textShadow: "0 0 8px #f0f" }
          }
        ]
      });
      fs.writeFileSync(jsonFile, designJson, "utf8");

      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await compose(jsonFile, templatePath, { out: tmpOut });
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      expect(fs.existsSync(tmpOut)).toBe(true);
      const outContent = fs.readFileSync(tmpOut, "utf8");
      expect(outContent).toContain("From Stdin");
      expect(outContent).toContain("drop-shadow");
      expect(outContent).not.toContain("textShadow");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compose automatically embeds local files declared in assets manifest", async () => {
    const root = path.resolve(__dirname, "..");
    const templatePath = path.join(root, "dist/index.html");
    if (!fs.existsSync(templatePath)) return;

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-compose-local-assets-"));
    const tmpOut = path.join(tmpDir, "out.fish.html");
    const svgFile = path.join(tmpDir, "icon.svg");
    const jsonFile = path.join(tmpDir, "design.json");

    try {
      fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#f00"/></svg>', "utf8");
      fs.writeFileSync(
        jsonFile,
        JSON.stringify({
          version: "0.1",
          canvas: { unit: "px", width: 400, height: 300 },
          assets: [
            { id: "local_icon", file: "./icon.svg", name: "Local Icon" }
          ],
          elements: [
            { id: "box", type: "rect", x: 0, y: 0, width: 32, height: 32, fills: [{ type: "image", assetId: "local_icon" }] }
          ]
        }),
        "utf8"
      );

      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await compose(jsonFile, templatePath, { out: tmpOut });
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      expect(fs.existsSync(tmpOut)).toBe(true);
      const outContent = fs.readFileSync(tmpOut, "utf8");
      expect(outContent).toContain("data:image/svg+xml;base64,");
      expect(outContent).toContain('"local_icon"');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

});


/**
 * `textTransform` was registered in the property registry and taught in
 * dsl.md long before anything read it: the value round-tripped, saved, and
 * painted as typed. The manifest told every external author "Case transform
 * applied at render time", which was the one claim they had no way to check.
 */
describe("textTransform reaches the glyphs", () => {
  const DOC_VERSION = "0.1";

  it("applies each keyword the way CSS does", () => {
    expect(applyTextTransform("hello world", "uppercase")).toBe("HELLO WORLD");
    expect(applyTextTransform("HELLO World", "lowercase")).toBe("hello world");
    // Capitalize is per WORD in CSS, not first-letter of the string.
    expect(applyTextTransform("hello wide world", "capitalize")).toBe("Hello Wide World");
    expect(applyTextTransform("Hello", "capitalize")).toBe("Hello");
    expect(applyTextTransform("hello", undefined)).toBe("hello");
    expect(applyTextTransform("hello", "none")).toBe("hello");
  });

  it("leaves text outside ASCII alone, and never splits a surrogate pair", () => {
    // `toUpperCase` is locale-independent and correct for the Turkish dotless i;
    // what matters here is that a non-Latin string is not mangled by a regex
    // written for word characters.
    expect(applyTextTransform("café Straße", "uppercase")).toBe("CAFÉ STRASSE");
    expect(applyTextTransform("日本語 text", "lowercase")).toBe("日本語 text");
    expect(applyTextTransform("A😀B", "uppercase")).toBe("A😀B");
  });

  it("survives a load, so the field is not dropped on the way back in", () => {
    const { document } = normalizeDesignDocument({
      version: DOC_VERSION,
      canvas: { width: 200, height: 100 },
      elements: [
        {
          id: "t",
          type: "text",
          content: "shout",
          style: { fontFamily: "Inter", fontSize: 12, color: "#fff", textTransform: "uppercase" }
        }
      ]
    } as never);
    const el = getActivePage(document).children?.[0] as { style?: { textTransform?: string } };
    expect(el?.style?.textTransform).toBe("uppercase");
  });

  it("is on a text style as well as on a text element", () => {
    // A style bound by `textStyleId` carries the whole `TextStyle`, so the field
    // has to survive the style path too or the inspector would show it greyed.
    const style = normalizeTextStyle(
      { fontFamily: "Inter", fontSize: 12, color: "#fff", textTransform: "capitalize" },
      {}
    );
    expect(style.textTransform).toBe("capitalize");
  });

  // The vocabulary an external author reads is the schema, so it has to be the
  // one the engine applies — not a second list free to drift from it.
  it("is published with the vocabulary the engine accepts", () => {
    expect(schema.definitions.TextStyle.properties.textTransform.enum).toEqual([
      "none",
      "uppercase",
      "lowercase",
      "capitalize"
    ]);
  });
});

/**
 * `text-shadow` was a pre-release effect type for a paint `drop-shadow` already
 * covers. No published FISH ever wrote it, so it is refused rather than folded.
 */
describe("the retired text-shadow effect type", () => {
  const doc = (effects: unknown[]) =>
    normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 200, height: 100 },
      elements: [
        {
          id: "t",
          type: "text",
          content: "lifted",
          style: { fontFamily: "Inter", fontSize: 14, color: "#fff" },
          effects
        }
      ]
    } as never);

  it("is not read as a drop shadow", () => {
    const { document } = doc([{ type: "text-shadow", color: "#0008", offset: { x: 0, y: 4 }, blur: 8 }]);
    const el = getActivePage(document).children?.[0] as { effects?: Array<{ type: string }> };
    expect(el?.effects).toBeUndefined();
  });

  it("is no longer published as its own type", () => {
    const enumValues = schema.definitions.Effect.properties.type.enum;
    expect(enumValues).not.toContain("text-shadow");
    expect(EFFECT_TYPES).not.toContain("text-shadow");
  });

  it("moves a CSS textShadow string into the effect stack", () => {
    const { document } = normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 200, height: 100 },
      elements: [
        {
          id: "t",
          type: "text",
          content: "glow",
          style: { fontFamily: "Inter", fontSize: 14, color: "#fff", textShadow: "0 0 20px #00ffff" }
        }
      ]
    } as never);
    const el = getActivePage(document).children?.[0] as TextElement;
    expect(el.style.textShadow).toBeUndefined();
    expect(el.effects?.[0]?.type).toBe("drop-shadow");
    expect((el.effects?.[0] as { blur?: number })?.blur).toBe(20);
  });

  it("compactCommand and assetsCommand inspect and compact documents", async () => {
    const root = path.resolve(__dirname, "..");
    const shell = path.join(root, "dist/index.html");
    if (!fs.existsSync(shell)) return;
    const demoPath = writeDemoFixture(fs.readFileSync(shell, "utf-8"));

    const compactChunks: string[] = [];
    const compactLog = vi.spyOn(console, "log").mockImplementation((...a) => {
      compactChunks.push(a.map(String).join(" "));
    });
    try {
      expect(compactCommand(demoPath, {})).toBe(0);
    } finally {
      compactLog.mockRestore();
    }
    const parsedCompact = JSON.parse(compactChunks.join("\n"));
    expect(parsedCompact.version).toBe("0.1");
    expect((parsedCompact as Record<string, unknown>).elements).toBeUndefined();
    expect(Array.isArray(parsedCompact.pages)).toBe(true);

    const assetsChunks: string[] = [];
    const assetsLog = vi.spyOn(console, "log").mockImplementation((...a) => {
      assetsChunks.push(a.map(String).join(" "));
    });
    try {
      expect(await assetsCommand([demoPath], { json: true })).toBe(0);
    } finally {
      assetsLog.mockRestore();
    }
    const parsedAssets = JSON.parse(assetsChunks.join("\n"));
    expect(parsedAssets.count).toBeGreaterThanOrEqual(1);
    expect(parsedAssets.assets[0]).toHaveProperty("id");
  });
});

/**
 * Effect type spellings are canonical: the CSS-derived `backdrop-blur` is read
 * verbatim, and the retired spellings are not read at all.
 */
describe("effect type spellings", () => {
  const doc = (type: string) =>
    normalizeDesignDocument({
      version: "0.1",
      canvas: { width: 200, height: 100 },
      elements: [
        { id: "b", type: "rect", width: 10, height: 10, effects: [{ type, blur: 12, enabled: true }] }
      ]
    } as never);

  it("drops the retired effect type spellings", () => {
    for (const legacy of ["background-blur", "backgroundBlur", "text-shadow", "edge", "torn-edge"]) {
      const el = getActivePage(doc(legacy).document).children?.[0] as { effects?: Array<{ type: string }> };
      expect(el?.effects, `${legacy} was still absorbed`).toBeUndefined();
    }
  });

  it("accepts the canonical spelling verbatim", () => {
    const el = getActivePage(doc("backdrop-blur").document).children?.[0] as { effects?: Array<{ type: string }> };
    expect(el?.effects?.[0]?.type).toBe("backdrop-blur");
  });
});
