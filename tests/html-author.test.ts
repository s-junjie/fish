import { describe, expect, it } from "vitest";
import { compileHtmlToFish } from "../src/plugins/_shared/agent-core/html-author";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { geometryReport } from "../src/core/geometry-report";
import { laidOutDocument } from "../src/core/layout-report";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import type { DesignDocument, DesignElement, FrameElement, RectElement, TextElement } from "../src/core/dsl/types";

const baseDoc = (tokens?: DesignDocument["tokens"]): DesignDocument =>
  ({
    version: LATEST_DOCUMENT_VERSION,
    name: "HTML Author",
    canvas: { width: 1200, height: 800, background: { type: "solid", color: "#FFFFFF" } },
    ...(tokens ? { tokens } : {}),
    pages: [{ id: "p1", name: "Page 1", children: [] }]
  }) as unknown as DesignDocument;

describe("html-author compiler", () => {
  it("defaults block containers to flex-column and supports explicit flex/grid nesting", () => {
    const html = `
      <section id="root" style="width: 480px; padding: 24px; gap: 16px; background: #ffffff;">
        <header style="display: flex; justify-content: space-between; align-items: center;">
          <h2>Dashboard</h2>
          <button style="padding: 8px 16px; background: #2563eb; color: #ffffff; border-radius: 8px;">New</button>
        </header>
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
          <div style="padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px;">Card A</div>
          <div style="padding: 16px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px;">Card B</div>
        </div>
      </section>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    expect(res.nodes).toHaveLength(1);
    const root = res.nodes[0] as FrameElement & Record<string, unknown>;
    expect(root.id).toBe("root");
    expect(root.type).toBe("frame");
    expect(root.display).toBe("flex");
    expect((root as Record<string, unknown>)["flex-direction"]).toBe("column");

    const header = root.children[0] as FrameElement & Record<string, unknown>;
    expect(header.display).toBe("flex");
    expect((header as Record<string, unknown>)["justify-content"]).toBe("space-between");

    const grid = root.children[1] as FrameElement & Record<string, unknown>;
    expect(grid.display).toBe("grid");
    expect(grid["grid-template-columns"]).toEqual([{ fr: 1 }, { fr: 1 }]);
  });

  it("maps text, inline spans, gradients, shadows, borders, and var(--token) bindings", () => {
    const doc = baseDoc([
      { id: "tok_brand", name: "brand/primary", type: "color", value: "#2563EB" }
    ]);
    const html = `
      <style>
        :root { --surface: #0f172a; }
        .card {
          width: 320px;
          padding: 20px;
          background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
          border: 1px solid var(--brand-primary);
          border-radius: 16px;
          box-shadow: 0px 8px 24px rgba(0, 0, 0, 0.25);
        }
      </style>
      <div id="hero-card" class="card" data-fish-corner-smoothing="0.6">
        <p style="color: #f8fafc; font-size: 16px;">Hello <b>World</b> <span style="color: #38bdf8;">FISH</span></p>
      </div>
    `;
    const res = compileHtmlToFish(html, { doc });
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const card = res.nodes[0] as FrameElement;
    expect(card.cornerSmoothing).toBe(0.6);
    expect(card.fills?.[0]?.type).toBe("linear-gradient");
    expect(card.strokes?.[0]?.tokenId).toBe("tok_brand");
    expect(card.effects?.[0]?.type).toBe("drop-shadow");

    const text = card.children[0] as TextElement;
    expect(text.type).toBe("text");
    expect(text.content).toBe("Hello World FISH");
    expect(text.spans?.some((s) => s.text === "World" && s.style?.fontWeight === 700)).toBe(true);
    expect(text.spans?.some((s) => s.text === "FISH" && s.style?.color?.toLowerCase() === "#38bdf8")).toBe(true);
  });

  it("intercepts unsupported CSS properties and selectors with non-info repairs and line numbers", () => {
    const html = [
      `<style>`,
      `  .bad::before { content: "x"; }`,
      `</style>`,
      `<div style="float: left; clip-path: circle(50%); backdrop-filter: saturate(180%) blur(10px); grid-template-areas: 'a b';">`,
      `  <span>Text</span>`,
      `</div>`
    ].join("\n");

    const res = compileHtmlToFish(html);
    const lossy = res.repairs.filter((r) => r.severity !== "info");
    expect(lossy.length).toBeGreaterThanOrEqual(5);
    expect(lossy.some((r) => r.message.includes("line 2") && r.message.includes("::before"))).toBe(true);
    expect(lossy.some((r) => r.message.includes("line 4") && r.message.includes("float"))).toBe(true);
    expect(lossy.some((r) => r.message.includes("line 4") && r.message.includes("clip-path"))).toBe(true);
    expect(lossy.some((r) => r.message.includes("line 4") && r.message.includes("backdrop-filter"))).toBe(true);
    expect(lossy.some((r) => r.message.includes("line 4") && r.message.includes("grid-template-areas"))).toBe(true);
  });

  it("supports insert-html op followed by patch round-trip", () => {
    const doc = baseDoc();
    const inserted = applyOps(doc, [
      {
        op: "insert-html",
        html: `<div id="card_1" style="width: 300px; padding: 16px; background: #ffffff; border-radius: 12px;"><p id="title_1" style="color: #111827; font-size: 18px;">Title</p></div>`
      }
    ]);
    expect(inserted.outcomes[0].ok).toBe(true);

    const patched = applyOps(inserted.doc, [
      { op: "patch", targetId: "card_1", props: { background: "#f1f5f9", "border-radius": "20px" } },
      { op: "patch", targetId: "title_1", props: { content: "Updated Title" } }
    ]);
    expect(patched.outcomes.every((o) => o.ok)).toBe(true);

    const card = patched.doc.pages[0].children[0] as FrameElement;
    expect(card.borderRadius).toBe(20);
    expect((card.children[0] as TextElement).content).toBe("Updated Title");
  });

  it("reduces token/character footprint by >= 50% vs JSON DSL with zero geometry errors", () => {
    const html = `<div id="login" style="width:360px;padding:24px;gap:16px;background:#fff;border-radius:16px;border:1px solid #e2e8f0"><h2 style="color:#0f172a">Sign in</h2><div style="padding:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px"><span style="color:#64748b">Email</span></div><div style="padding:12px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px"><span style="color:#64748b">Password</span></div><button style="padding:12px;background:#2563eb;border-radius:8px;color:#fff;align-items:center">Continue</button></div>`;
    const compiled = compileHtmlToFish(html);
    expect(compiled.repairs.filter((r) => r.severity !== "info")).toEqual([]);

    const doc = {
      ...baseDoc(),
      pages: [{ id: "p1", name: "Page 1", canvas: { width: 1200, height: 800 }, children: compiled.nodes }]
    } as unknown as DesignDocument;
    const laidOut = laidOutDocument(doc, doc).document;
    const findings = geometryReport(laidOut);
    expect(findings).toEqual([]);

    const jsonStr = JSON.stringify(compiled.nodes);
    expect(html.length).toBeLessThan(jsonStr.length * 0.5);
  });

  it("derives supported CSS properties from property-registry (border-width, vertical-align, font-variant-numeric)", () => {
    const html = `<div style="width: 200px; border-width: 2px; border-color: #ef4444; border-style: dashed;"><span style="vertical-align: middle; font-variant-numeric: tabular-nums; color: #111;">42</span></div>`;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const box = res.nodes[0] as FrameElement;
    expect(box.strokes?.[0]?.width).toBe(2);
    expect(box.strokes?.[0]?.style).toBe("dashed");
    const txt = box.children[0] as TextElement;
    expect(txt.style?.verticalAlign).toBe("middle");
    expect(txt.style?.fontVariantNumeric).toBe("tabular-nums");
  });

  it("supports place-items, place-content, aspect-ratio, and absolute inset/right/bottom", () => {
    const html = `
      <div style="width: 400px; height: 300px; display: flex; place-items: center; place-content: space-between center;">
        <div style="width: 160px; aspect-ratio: 16 / 9; background: #000;"></div>
        <div style="position: absolute; right: 20px; bottom: 10px; width: 80px; height: 40px; background: #fff;"></div>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const root = res.nodes[0] as FrameElement & Record<string, unknown>;
    expect(root["align-items"]).toBe("center");
    expect(root["align-content"]).toBe("space-between");
    expect(root["justify-content"]).toBe("center");

    const ratioBox = root.children[0] as FrameElement;
    expect(ratioBox.height).toBe(90);
    expect(ratioBox.sizing?.height).toBe("fixed");
    expect(ratioBox.constraints?.preserveAspectRatio).toBe(true);

    const pinned = root.children[1] as FrameElement;
    expect(pinned.x).toBe(300);
    expect(pinned.y).toBe(250);
    expect(pinned.constraints).toEqual({ horizontal: "right", vertical: "bottom" });
  });

  it("stretches absolute child when both left+right and top+bottom are authored", () => {
    const html = `
      <div style="width: 400px; height: 300px;">
        <div style="position: absolute; left: 16px; right: 16px; top: 10px; bottom: 10px; background: #eee;"></div>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const child = (res.nodes[0] as FrameElement).children[0] as FrameElement;
    expect(child.x).toBe(16);
    expect(child.y).toBe(10);
    expect(child.width).toBe(368);
    expect(child.height).toBe(280);
    expect(child.constraints).toEqual({ horizontal: "stretch", vertical: "stretch" });
  });

  it("inherits container CSS text styles to child text elements while preserving heading defaults", () => {
    const html = `
      <div style="background: #0F172A; color: #FFFFFF; font-family: Inter; font-size: 14px; line-height: 1.5; letter-spacing: 0.5px; text-align: center;">
        <h2>Heading</h2>
        <p>Body copy</p>
        <div><p style="color: #94A3B8; font-size: 12px;">Caption</p></div>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const root = res.nodes[0] as FrameElement;
    const h2 = root.children[0] as TextElement;
    const p = root.children[1] as TextElement;
    const nestedP = (root.children[2] as FrameElement).children[0] as TextElement;

    expect(h2.fills?.[0]).toMatchObject({ type: "solid", color: "#FFFFFF" });
    expect(h2.style?.fontFamily).toBe("Inter");
    expect(h2.style?.fontSize).toBe(24);
    expect(h2.style?.fontWeight).toBe(700);
    expect(h2.style?.align).toBe("center");

    expect(p.fills?.[0]).toMatchObject({ type: "solid", color: "#FFFFFF" });
    expect(p.style?.fontFamily).toBe("Inter");
    expect(p.style?.fontSize).toBe(14);
    expect(p.style?.letterSpacing).toBe(0.5);

    expect(nestedP.fills?.[0]).toMatchObject({ type: "solid", color: "#94A3B8" });
    expect(nestedP.style?.fontFamily).toBe("Inter");
    expect(nestedP.style?.fontSize).toBe(12);
  });

  it("compiles data-fish-sizing and data-fish-tear into object sizing and tear effects", () => {
    const html = `
      <div style="width: 320px;">
        <div data-fish-sizing="fill hug" data-fish-tear="bottom zigzag" style="background: #ffffff;">Card 1</div>
        <div data-fish-sizing='{"width":"fill","height":"fixed"}' data-fish-tear='{"side":"top","profile":"torn"}' style="height: 80px; background: #ffffff;">Card 2</div>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const root = res.nodes[0] as FrameElement;
    const card1 = root.children[0] as FrameElement;
    const card2 = root.children[1] as FrameElement;

    expect(card1.sizing).toEqual({ width: "fill", height: "fit-content" });
    expect(card1.effects?.[0]).toMatchObject({ type: "tear", side: "bottom", profile: "zigzag" });

    expect(card2.sizing).toEqual({ width: "fill", height: "fixed" });
    expect(card2.effects?.[0]).toMatchObject({ type: "tear", side: "top", profile: "torn" });
  });

  it("merges margin-top/right/bottom/left and padding-top/right/bottom/left shorthands", () => {
    const html = `
      <div style="width: 300px; padding: 16px; padding-left: 24px;">
        <div style="margin-top: 12px; margin-bottom: 8px; height: 40px; background: #e2e8f0;"></div>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const root = res.nodes[0] as FrameElement & Record<string, unknown>;
    expect(root.padding).toEqual([16, 16, 16, 24]);
    const child = root.children[0] as FrameElement;
    expect(child.margin).toEqual([12, 0, 8, 0]);
  });

  it("supports hr, input, textarea, compound class selectors, descendant selectors, and svg currentColor", () => {
    const html = `
      <style>
        .card h2 { color: #f8fafc; }
        .btn.primary { background: #2563eb; color: #ffffff; }
      </style>
      <div class="card" style="width: 320px; background: #0f172a; color: #38bdf8; padding: 16px; gap: 12px;">
        <h2>Profile</h2>
        <hr />
        <input placeholder="Email address" style="padding: 8px 12px; border: 1px solid #334155; border-radius: 6px;" />
        <textarea style="padding: 8px 12px; border: 1px solid #334155;">Bio text</textarea>
        <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14" /></svg>
        <button class="btn primary" style="padding: 8px 16px;">Save</button>
      </div>
    `;
    const res = compileHtmlToFish(html);
    expect(res.repairs.filter((r) => r.severity !== "info")).toEqual([]);
    const card = res.nodes[0] as FrameElement;
    const h2 = card.children[0] as TextElement;
    const hr = card.children[1] as RectElement;
    const input = card.children[2] as FrameElement;
    const textarea = card.children[3] as FrameElement;
    const svg = card.children[4] as DesignElement & { strokes?: Array<{ color?: string; width?: number }> };
    const btn = card.children[5] as FrameElement;

    expect(h2.fills?.[0]).toMatchObject({ type: "solid", color: "#f8fafc" });
    expect(hr.type).toBe("rect");
    expect(hr.height).toBe(1);
    expect(input.type).toBe("frame");
    expect((input.children[0] as TextElement).content).toBe("Email address");
    expect(textarea.type).toBe("frame");
    expect((textarea.children[0] as TextElement).content).toBe("Bio text");
    expect(svg.type).toBe("path");
    expect(svg.strokes?.[0]?.color).toBe("#38bdf8");
    expect(svg.strokes?.[0]?.width).toBe(2);
    expect(btn.fills?.[0]).toMatchObject({ type: "solid", color: "#2563eb" });
    expect((btn.children[0] as TextElement).fills?.[0]).toMatchObject({ type: "solid", color: "#ffffff" });
  });
});
