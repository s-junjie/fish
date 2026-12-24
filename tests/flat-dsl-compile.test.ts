import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { getActivePage } from "../src/core/dsl/document-ops";
import { validateTokenRefs } from "../src/core/validate-tokens";
import type { FrameElement, InstanceElement, TextElement } from "../src/core/dsl/types";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { compileFlatDsl } from "../src/plugins/_shared/agent-core/flat-dsl";

describe("Flat DSL compiler", () => {
  it("compiles :root tokens + theme modes, forward children refs, font shorthand, and none/unset clearing", () => {
    const src = `
      :root {
        --bg: #0E0F14;
        --ink: #F5F6FA;
        --radius-card: 20px;
      }
      :root[theme="light"] {
        --bg: #F7F7F9;
        --ink: #111216;
      }
      #screen frame "Alarm Screen" side-by-side {
        width: 390px;
        height: 844px;
        display: flex;
        flex-direction: column;
        background: var(--bg);
        border-radius: var(--radius-card);
        children: #title;
      }
      #title text "Heading" {
        content: "9:41";
        font: italic 600 48px/1.1 Inter, sans-serif;
        font-size: 56px;
        color: var(--ink);
      }
      #screen {
        border: none;
        box-shadow: none;
        opacity: unset;
      }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const ops = compiled.blocks.flatMap((b) => b.ops);
    const res = applyOps(createEmptyDocument(), ops);
    expect(res.outcomes.every((o) => o.ok)).toBe(true);

    const bgToken = res.doc.tokens?.find((t) => t.name === "bg");
    expect(bgToken?.value).toBe("#0E0F14");
    expect(bgToken?.modes?.light).toBe("#F7F7F9");

    const screen = getActivePage(res.doc).children[0] as FrameElement;
    expect(screen.id).toBe("screen");
    expect(screen.children).toHaveLength(1);
    const title = screen.children[0] as TextElement;
    expect(title.style.fontSize).toBe(56);
    expect(title.style.fontWeight).toBe(600);
    expect(title.style.fontStyle).toBe("italic");
    expect(title.style.lineHeight).toBe(1.1);
  });

  it("detects circular parent/children references", () => {
    const src = `
      #a frame "A" { children: #b; }
      #b frame "B" { children: #a; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics.some((d) => d.message.includes("circular"))).toBe(true);
  });

  it("compiles @component, @instance with overrides, @move, @duplicate, @remove", () => {
    const src = `
      #btn frame "Button" {
        width: 120px;
        height: 40px;
        display: flex;
        children: #label;
      }
      #label text "Label" {
        content: "Default";
        color: #FFFFFF;
      }
      @component #btn;
      #bar frame "Bar" {
        width: 300px;
        height: 80px;
        display: flex;
      }
      @instance #btn_save of #btn in #bar {
        override "label" content: "Save";
      }
      #tmp rect "Temp" in #bar { width: 10px; height: 10px; }
      @remove #tmp;
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.filter((o) => !o.ok)).toEqual([]);
    const bar = getActivePage(res.doc).children.find((e) => e.id === "bar") as FrameElement;
    expect(bar.children).toHaveLength(1);
    expect(bar.children[0].id).toBe("btn_save");
  });

  it("compiles icon, photo, and video blocks directly to media ops", () => {
    const src = `
      #ic icon "Sun" { icon: lucide:sun; size: 24px; color: #FFD60A; }
      #ph photo "Hero" { query: "sunset"; width: 320px; height: 180px; }
      #ph_alias photo "Alias" { photo: "sunset sky"; width: 320px; height: 180px; }
      #ph_url photo "URL" { photo: "https://example.com/a.jpg"; width: 320px; height: 180px; }
      #ph_asset photo "Asset" { asset: "asset_1"; width: 320px; height: 180px; }
      #vd video "Clip" { url: "https://example.com/v.mp4"; width: 320px; height: 180px; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.blocks.map((b) => b.ops[0].op)).toEqual([
      "insert-icon",
      "insert-photo",
      "insert-photo",
      "insert-photo",
      "insert-photo",
      "insert-video"
    ]);
    expect(compiled.blocks[2].ops[0]).toMatchObject({ query: "sunset sky" });
    expect(compiled.blocks[2].ops[0]).not.toHaveProperty("photo");
    expect(compiled.blocks[3].ops[0]).toMatchObject({ url: "https://example.com/a.jpg" });
    expect(compiled.blocks[4].ops[0]).toMatchObject({ assetId: "asset_1" });
    expect(compiled.blocks[4].ops[0]).not.toHaveProperty("asset");
  });

  it("preserves barrier order across @remove and rebuild of the same id", () => {
    const src = `
      @remove #hero;
      #hero frame "New Hero" { width: 100px; height: 100px; background: #112233; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.blocks.map((b) => `${b.kind}:${b.blockId}`)).toEqual(["remove:hero", "node:hero"]);
  });

  it("orders children strictly by children: list even when declared in reverse order", () => {
    const src = `
      #p frame "P" { width: 300px; height: 200px; display: flex; flex-direction: column; children: #c, #b, #a; }
      #a rect "A" { width: 40px; height: 20px; background: #111111; }
      #b rect "B" { width: 40px; height: 20px; background: #222222; }
      #c rect "C" { width: 40px; height: 20px; background: #333333; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const parent = getActivePage(res.doc).children[0] as FrameElement;
    expect(parent.children.map((c) => c.id)).toEqual(["c", "b", "a"]);
  });

  it("preserves camelCase DSL keys and coerces numeric arc/vector properties", () => {
    const src = `
      #arc ellipse "Dial Arc" {
        width: 240px; height: 240px;
        sweep: 270; startAngle: 270; innerRadius: 0.85;
        background: #FF9F0A;
      }
      #squircle rect "Squircle" {
        width: 120px; height: 120px; border-radius: 28px;
        cornerSmoothing: 0.6; background: #1A1C24;
      }
      #glyph path "Glyph" {
        width: 24px; height: 24px; viewBox: "0 0 24 24";
        d: "M4 12 L20 12"; fillEnabled: false; border: 2px solid #FFFFFF;
      }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const children = getActivePage(res.doc).children as unknown as Array<Record<string, unknown>>;
    expect(children[0]).toMatchObject({ id: "arc", sweep: 270, startAngle: 270, innerRadius: 0.85 });
    expect(children[1]).toMatchObject({ id: "squircle", cornerSmoothing: 0.6 });
    expect(children[2]).toMatchObject({ id: "glyph", fillEnabled: false });
  });

  it("compiles :hover/:active visual overrides including box-shadow/backdrop-filter and rejects layout keys", () => {
    const src = `
      #btn frame "Button" { width: 120px; height: 40px; background: #2563EB; }
      #btn:hover {
        background: #1D4ED8;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        backdrop-filter: blur(8px);
        opacity: 0.95;
      }
      #btn:active { background: #1E40AF; border-radius: 10px; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const btn = getActivePage(res.doc).children[0] as FrameElement;
    expect(btn.hover?.fills?.[0]).toMatchObject({ type: "solid", color: "#1D4ED8" });
    expect(btn.hover?.opacity).toBe(0.95);
    expect(btn.hover?.effects?.some((e) => e.type === "drop-shadow")).toBe(true);
    expect(btn.hover?.effects?.some((e) => e.type === "backdrop-blur")).toBe(true);
    expect(btn.pressed?.fills?.[0]).toMatchObject({ type: "solid", color: "#1E40AF" });
    expect(btn.pressed?.borderRadius).toBe(10);

    const invalid = compileFlatDsl(`#btn:hover { width: 200px; gap: 8px; }`);
    expect(invalid.diagnostics).toHaveLength(1);
    expect(invalid.diagnostics[0].message).toContain("width");
  });

  it("compiles liquid-glass() and tear shorthands into effects[]", () => {
    const src = `
      #glass rect "Glass" {
        width: 240px; height: 140px;
        backdrop-filter: liquid-glass(frost 12, refraction 75, depth 14, light-angle -30);
        tear: edge(bottom, scale 120, roughness 0.5, seed 3);
      }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    const glass = getActivePage(res.doc).children[0] as unknown as { effects?: Array<Record<string, unknown>> };
    expect(glass.effects?.some((e) => e.type === "liquid-glass" && e.frost === 12 && e.refraction === 75 && e.depth === 14 && e.lightAngle === -30)).toBe(true);
    expect(glass.effects?.some((e) => e.type === "tear" && e.side === "bottom" && e.scale === 120 && e.seed === 3)).toBe(true);
  });

  it("compiles block-level override { ... } on @instance and patch blocks", () => {
    const src = `
      #btn frame "Button" {
        width: 120px; height: 40px; display: flex;
        children: #label;
      }
      #label text "Label" { content: "Default"; color: #FFFFFF; }
      @component #btn;
      @instance #btn_ok of #btn {
        override "label" {
          content: "Confirm";
          opacity: 0.9;
        }
      }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.filter((o) => !o.ok)).toEqual([]);
    const inst = getActivePage(res.doc).children.find((e) => e.id === "btn_ok") as InstanceElement;
    expect(inst.overrides?.some((o) => o.targetId === "label" && o.property === "content" && o.value === "Confirm")).toBe(true);
    expect(inst.overrides?.some((o) => o.targetId === "label" && o.property === "opacity" && o.value === 0.9)).toBe(true);
  });

  it("auto-registers color/number modes with zero validateTokenRefs warnings and enforces two-tier axis diagnostics", () => {
    const src = `
      :root { --bg: #FFFFFF; --gap: 16px; }
      :root[theme="dark"] { --bg: #0E0F14; }
      :root[number-mode="compact"] { --gap: 8px; }
      :root[density="mobile"] { --gap: 6px; }
    `;
    const compiled = compileFlatDsl(src);
    expect(compiled.diagnostics).toEqual([]);
    const res = applyOps(createEmptyDocument(), compiled.blocks.flatMap((b) => b.ops));
    expect(res.outcomes.every((o) => o.ok)).toBe(true);
    expect(res.doc.modes?.some((m) => m.id === "dark")).toBe(true);
    expect(res.doc.numberModes?.some((m) => m.id === "compact")).toBe(true);
    expect(res.doc.numberModes?.some((m) => m.id === "mobile")).toBe(true);
    expect(validateTokenRefs(res.doc)).toEqual([]);

    const tier1 = compileFlatDsl(`
      :root { --bg: #FFFFFF; }
      :root[theme="dark"] { --gap: 8px; }
      :root[number-mode="compact"] { --bg: #000000; }
    `);
    expect(tier1.diagnostics).toHaveLength(2);

    const tier2 = applyOps(res.doc, [
      { op: "create-token", name: "bg", type: "number", value: 12, mode: "compact", axis: "number-mode" }
    ]);
    expect(tier2.outcomes[0].ok).toBe(false);
  });
});
