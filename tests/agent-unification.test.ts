import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import type { FishCommentsDocument } from "../src/core/comments/types";
import type { PluginHostContext } from "../src/core/plugins/plugin-contract";
import { filterFindingsAgainstBaseline, runCheckWith } from "../src/core/check-report-core";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { parseReportRequest } from "../src/core/export-request";
import { apply, applyAsync } from "../src/core/cli/fish-apply";
import { assetsCommand } from "../src/core/cli/fish-assets";
import { brief } from "../src/core/cli/fish-brief";
import { check } from "../src/core/cli/fish-check";
import { queryCommand } from "../src/core/cli/fish-query";
import { schemaCommand } from "../src/core/cli/fish-schema";
import { PUBLISHED_OPS } from "../src/plugins/_shared/agent-core/ops/op-registry";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { resolveDeclarativeAssetOps } from "../src/plugins/_shared/agent-core/asset-ops";
import { AGENT_SYSTEM_PROMPT } from "../src/plugins/agent/engine/prompts";
import { AGENT_TOOLS, executeAgentTool } from "../src/plugins/agent/engine/tools";
import { NODE_BLOCK_TYPES } from "../src/plugins/_shared/agent-core/flat-dsl/types";
import { FLAT_DSL_AT_RULES } from "../src/plugins/_shared/agent-core/flat-dsl/grammar";
import { sandboxValidateCandidate } from "../src/plugins/agent/engine/sandbox-commit";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];
const realFetch = globalThis.fetch;

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.fetch = realFetch;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function writeTempDoc(doc: unknown, name = "design.json"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-unify-"));
  dirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return file;
}

function captureLogs(): { logs: string[]; errors: string[] } {
  const logs: string[] = [];
  const errors: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...args) => logs.push(args.join(" ")));
  vi.spyOn(console, "error").mockImplementation((...args) => errors.push(args.join(" ")));
  return { logs, errors };
}

function sampleDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.tokens = [{ id: "tok_brand", name: "accent", type: "color", value: "#E8A33D" }];
  doc.pages = [
    {
      id: "page_1",
      name: "Home",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#111111" } },
      children: [
        {
          id: "card_1",
          type: "frame",
          name: "Hero Card",
          x: 20,
          y: 20,
          width: 300,
          height: 160,
          fills: [{ type: "solid", color: "#181818" }],
          children: [
            {
              id: "title_1",
              type: "text",
              name: "Title",
              x: 16,
              y: 16,
              width: 240,
              height: 28,
              content: "Welcome to FISH",
              style: { fontFamily: "Inter, sans-serif", fontSize: 20, fontWeight: 600 },
              fills: [{ type: "solid", color: "#E8A33D", tokenId: "tok_brand" }]
            }
          ]
        }
      ]
    },
    {
      id: "page_kit",
      name: "Components",
      canvas: { width: 800, height: 600, unit: "px", background: { type: "solid", color: "#111111" } },
      children: [
        {
          id: "btn_master",
          type: "component",
          name: "Primary Button",
          x: 20,
          y: 20,
          width: 120,
          height: 40,
          fills: [{ type: "solid", color: "#E8A33D", tokenId: "tok_brand" }],
          children: []
        }
      ]
    }
  ];
  doc.activePageId = "page_1";
  return doc;
}

describe("internal agent and external kit unification", () => {
  it("unifies internal agent authoring on Flat DSL and documents all published ops in external workflow.md", () => {
    const workflow = fs.readFileSync(path.join(ROOT, "agent-kit/references/workflow.md"), "utf8");
    expect(AGENT_TOOLS.find((t) => t.name === "apply_ops")).toBeUndefined();
    expect(AGENT_SYSTEM_PROMPT).toContain("edit_canvas");
    expect(AGENT_SYSTEM_PROMPT).not.toContain("apply_ops");
    expect(AGENT_SYSTEM_PROMPT).not.toContain("insert-html");

    for (const op of PUBLISHED_OPS) {
      expect(workflow, `workflow.md missing op ${op}`).toContain(`\`${op}\``);
    }
  });

  it("unifies asset, font, and adjust diagnostics inside runCheckWith and filters against baseline", () => {
    const base = sampleDoc();
    base.pages[0].children.push({
      id: "broken_img",
      type: "rect",
      name: "Broken",
      x: 400,
      y: 20,
      width: 100,
      height: 100,
      fills: [{ type: "image", assetId: "asset_missing", fit: "cover" }]
    });

    const beforeCheck = runCheckWith(base, { geometry: true }, normalizeDesignDocument);
    expect(beforeCheck.assetFindings.some((f) => f.level === "error" && f.message.includes("asset_missing"))).toBe(true);
    expect(beforeCheck.report.ok).toBe(false);

    const after = structuredClone(base);
    after.pages[0].children.push({
      id: "new_bad_inst",
      type: "instance",
      name: "Bad Inst",
      componentId: "card_1",
      x: 520,
      y: 20,
      width: 100,
      height: 40
    });
    const afterCheck = runCheckWith(after, { geometry: true }, normalizeDesignDocument);
    const diffed = filterFindingsAgainstBaseline(beforeCheck.report, afterCheck.report);
    expect(diffed.findings.some((f) => f.elementId === "broken_img")).toBe(false);
    expect(diffed.findings.some((f) => f.elementId === "new_bad_inst" && f.level === "error")).toBe(true);
    expect(diffed.ok).toBe(false);
  });

  it("keeps fish apply atomic: does not write to disk on failed op, lossy repair, or --check error", () => {
    const file = writeTempDoc(sampleDoc());
    const original = fs.readFileSync(file, "utf8");
    const cap1 = captureLogs();

    const failCode = apply(
      JSON.stringify([
        { op: "patch", targetId: "title_1", props: { content: "Changed" } },
        { op: "patch", targetId: "does_not_exist", props: { opacity: 0.5 } }
      ]),
      file,
      { json: true }
    );
    expect(failCode).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    const report1 = JSON.parse(cap1.logs.find((l) => l.trimStart().startsWith("{")) ?? "{}");
    expect(report1.written).toBe(false);

    const cap2 = captureLogs();
    const checkFailCode = apply(
      JSON.stringify([
        {
          op: "insert",
          element: {
            id: "dangling_rect",
            type: "rect",
            x: 10,
            y: 220,
            width: 80,
            height: 80,
            fills: [{ type: "image", assetId: "missing_asset_xyz", fit: "cover" }]
          }
        }
      ]),
      file,
      { json: true, check: true }
    );
    expect(checkFailCode).toBe(1);
    expect(fs.readFileSync(file, "utf8")).toBe(original);
    const report2 = JSON.parse(cap2.logs.find((l) => l.trimStart().startsWith("{")) ?? "{}");
    expect(report2.written).toBe(false);
    expect(report2.check.errorCount).toBeGreaterThan(0);

    const cap3 = captureLogs();
    const okCode = apply(
      JSON.stringify([{ op: "patch", targetId: "title_1", props: { content: "Updated Title" } }]),
      file,
      { json: true, check: true }
    );
    expect(okCode).toBe(0);
    const report3 = JSON.parse(cap3.logs.find((l) => l.trimStart().startsWith("{")) ?? "{}");
    expect(report3.written).toBe(true);
    expect(report3.check.ok).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toContain("Updated Title");
  });

  it("supports shared declarative insert-icon in external fish applyAsync", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.iconify.design/lucide.json")) {
        return new Response(
          JSON.stringify({ prefix: "lucide", icons: { sun: { body: '<circle cx="12" cy="12" r="4"/>' } } }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const file = writeTempDoc(sampleDoc());
    const cap = captureLogs();
    const code = await applyAsync(
      JSON.stringify([{ op: "insert-icon", parentId: "card_1", id: "sun_icon", icon: "lucide:sun", size: 24, color: "$accent" }]),
      file,
      { json: true, check: true }
    );
    expect(code).toBe(0);
    const report = JSON.parse(cap.logs.find((l) => l.trimStart().startsWith("{")) ?? "{}");
    expect(report.assetsResolved.icons).toBe(1);
    const written = JSON.parse(fs.readFileSync(file, "utf8")) as DesignDocument;
    const card = written.pages[0].children[0] as { children?: Array<{ id: string; type: string }> };
    expect(card.children?.some((c) => c.id === "sun_icon" && c.type === "path")).toBe(true);
  });

  it("supports fish query, fish brief --outline, fish schema --topic, synonym --find, and fish check --baseline", () => {
    const baseDoc = sampleDoc();
    baseDoc.pages[0].children.push({
      id: "preexisting_broken",
      type: "rect",
      x: 500,
      y: 20,
      width: 50,
      height: 50,
      fills: [{ type: "image", assetId: "old_missing", fit: "cover" }]
    });
    const baseFile = writeTempDoc(baseDoc, "base.json");

    const capQ = captureLogs();
    expect(queryCommand(baseFile, { json: true, type: "text", token: "$accent", text: "FISH" })).toBe(0);
    const qOut = JSON.parse(capQ.logs.join("\n"));
    expect(qOut.count).toBe(1);
    expect(qOut.nodes[0].id).toBe("title_1");

    const capB = captureLogs();
    expect(brief(baseFile, { json: true, outline: true, depth: 2 })).toBe(0);
    const bOut = JSON.parse(capB.logs.join("\n"));
    expect(bOut.outline.some((n: { id: string }) => n.id === "card_1")).toBe(true);

    const capT = captureLogs();
    expect(schemaCommand("", { json: true, topic: "paint" })).toBe(0);
    const tOut = JSON.parse(capT.logs.join("\n"));
    expect(tOut.ok).toBe(true);
    expect(tOut.content).toContain("## Paints, Strokes & Fills");

    const capS = captureLogs();
    expect(schemaCommand("", { json: true, topic: "syntax" })).toBe(0);
    const sOut = JSON.parse(capS.logs.join("\n"));
    expect(sOut.ok).toBe(true);
    expect(sOut.content).toContain("## Flat DSL");
    expect(sOut.grammar.nodeTypes).toEqual([...NODE_BLOCK_TYPES]);
    expect(sOut.grammar.atRules).toEqual([...FLAT_DSL_AT_RULES]);

    const capF = captureLogs();
    expect(schemaCommand("", { json: true, find: "auto-layout" })).toBe(0);
    const fOut = JSON.parse(capF.logs.join("\n"));
    expect(fOut.matches.some((m: { key: string }) => m.key === "gap" || m.key === "display")).toBe(true);

    const capC1 = captureLogs();
    expect(
      check(baseFile, {
        json: true,
        strict: false,
        geometry: true,
        strictAssets: false,
        audit: false,
        baseline: baseFile
      })
    ).toBe(0);
    const c1 = JSON.parse(capC1.logs.join("\n"));
    expect(c1.ok).toBe(true);
    expect(c1.baselineFiltered).toBeGreaterThan(0);
  });

  it("includes multipage summary in SceneBrief and exposes active manage_comments tool internally", async () => {
    const doc = sampleDoc();
    const commentsDoc: FishCommentsDocument = {
      version: "0.1",
      threads: [
        {
          id: "cmt_1",
          pageId: "page_1",
          status: "open",
          target: { elementId: "title_1", canvasPoint: { x: 40, y: 40 } },
          messages: [
            {
              id: "m_1",
              author: { id: "u_1", role: "user", name: "Designer" },
              content: "Make this title larger",
              createdAt: "2026-01-01T00:00:00.000Z"
            }
          ],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z"
        }
      ]
    };

    const scene = buildSceneBrief(doc, { comments: commentsDoc });
    expect(scene.pages).toEqual([
      { id: "page_1", name: "Home", elementCount: 2, active: true },
      { id: "page_kit", name: "Components", elementCount: 1 }
    ]);
    expect(scene.openComments[0].messages).toBe(1);

    const replies: Array<{ id: string; text: string }> = [];
    const resolves: Array<{ id: string; text?: string }> = [];
    const host: PluginHostContext = {
      ui: { Button: (() => null) as never, SegmentedControl: (() => null) as never, checkerboardStyle: {}, injectStyles: () => {} },
      docRef: { current: doc },
      primarySelected: null,
      commitSnapshot: () => {},
      select: () => {},
      focusElements: () => {},
      notify: () => {},
      locale: "en",
      dropTopLeft: () => ({ x: 0, y: 0 }),
      comments: {
        getDocument: () => commentsDoc,
        reply: (id, text) => replies.push({ id, text }),
        resolve: (id, text) => resolves.push({ id, text })
      }
    };

    const execCtx = {
      host,
      selectedIds: new Set<string>(),
      getDoc: () => doc,
      setDoc: () => {},
      tx: { preview: () => {}, commit: () => {}, cancel: () => {} },
      markDirty: () => {}
    };

    const listed = await executeAgentTool("manage_comments", { action: "pending" }, execCtx);
    expect(listed.ok).toBe(true);
    expect(JSON.parse(listed.output).count).toBe(1);

    const ctx = await executeAgentTool("manage_comments", { action: "context", threadId: "cmt_1" }, execCtx);
    expect(ctx.ok).toBe(true);
    expect(JSON.parse(ctx.output).target.id).toBe("title_1");

    const rep = await executeAgentTool("manage_comments", { action: "reply", threadId: "cmt_1", text: "On it" }, execCtx);
    expect(rep.ok).toBe(true);
    expect(replies).toEqual([{ id: "cmt_1", text: "On it" }]);

    const res = await executeAgentTool("manage_comments", { action: "resolve", threadId: "cmt_1", text: "Done" }, execCtx);
    expect(res.ok).toBe(true);
    expect(resolves).toEqual([{ id: "cmt_1", text: "Done" }]);
  });

  it("validates insert-html candidate via sandboxValidateCandidate and parses batch auditPages query", () => {
    const before = sampleDoc();
    const badAfter = structuredClone(before);
    badAfter.pages[0].children.push({
      id: "html_bad",
      type: "rect",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      fills: [{ type: "image", assetId: "nonexistent", fit: "cover" }]
    });
    const res = sandboxValidateCandidate(before, badAfter, new Set(["html_bad"]));
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.elementId === "html_bad")).toBe(true);

    const req = parseReportRequest("?view=canvas&report=1&audit=1&pages=page_1,page_2");
    expect(req?.audit).toBe(true);
    expect(req?.auditPages).toEqual(["page_1", "page_2"]);
  });

  it("resolves insert-photo and data-fish-photo from Wikimedia, Pixabay, and auto fallback", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("api.openverse.org")) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url.includes("commons.wikimedia.org")) {
        if (url.includes("pixabay-only-subject")) {
          return new Response(JSON.stringify({ query: { pages: [] } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            query: {
              pages: [
                {
                  pageid: 42,
                  index: 1,
                  title: "File:Eiffel Tower.jpg",
                  imageinfo: [
                    {
                      thumburl: "https://upload.wikimedia.org/eiffel-500.jpg",
                      responsiveUrls: { "2": "https://upload.wikimedia.org/eiffel-1000.jpg" },
                      descriptionurl: "https://commons.wikimedia.org/wiki/File:Eiffel_Tower.jpg",
                      width: 1000,
                      height: 750,
                      mime: "image/jpeg",
                      extmetadata: {
                        Artist: { value: "Jane Doe" },
                        LicenseShortName: { value: "CC BY-SA 4.0" }
                      }
                    }
                  ]
                }
              ]
            }
          }),
          { status: 200 }
        );
      }
      if (url.includes("pixabay.com/api")) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                id: 99,
                tags: "golden coffee",
                largeImageURL: "https://cdn.pixabay.com/coffee-1280.jpg",
                imageWidth: 1280,
                imageHeight: 853,
                user: "Barista",
                pageURL: "https://pixabay.com/photos/coffee-99/"
              }
            ]
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const wmRes = await resolveDeclarativeAssetOps(sampleDoc(), [
      { op: "insert-photo", id: "p_wm", query: "eiffel tower", source: "wikimedia" },
      { op: "insert-photo", id: "p_auto_wm", query: "paris architecture" },
      { op: "insert-html", html: '<div data-fish-photo="wikimedia:eiffel tower" style="width:200px;height:120px;"></div>' }
    ]);
    expect(wmRes.resolvedPhotos).toBe(3);
    expect(wmRes.doc.assets?.some((a) => a.uri === "https://upload.wikimedia.org/eiffel-1000.jpg")).toBe(true);

    const pbAutoRes = await resolveDeclarativeAssetOps(
      sampleDoc(),
      [
        { op: "insert-photo", id: "p_pb_explicit", query: "golden coffee", source: "pixabay" },
        { op: "insert-photo", id: "p_pb_first", query: "paris sunset" }
      ],
      { pixabayApiKey: "test-pb-key" }
    );
    expect(pbAutoRes.resolvedPhotos).toBe(2);
    expect(pbAutoRes.doc.assets?.every((a) => a.uri === "https://cdn.pixabay.com/coffee-1280.jpg")).toBe(true);

    const pbMissing = await resolveDeclarativeAssetOps(
      sampleDoc(),
      [{ op: "insert-photo", id: "p_pb_nokey", query: "coffee nokey", source: "pixabay" }],
      { pixabayApiKey: "" }
    );
    expect(pbMissing.resolvedPhotos).toBe(0);
    expect(pbMissing.unresolved).toEqual(["photo:pixabay:coffee nokey (missing PIXABAY_API_KEY)"]);

    const cap = captureLogs();
    const cliCode = await assetsCommand(["search", "eiffel", "tower"], { json: true, source: "wikimedia" });
    expect(cliCode).toBe(0);
    const cliOut = JSON.parse(cap.logs.join("\n"));
    expect(cliOut.source).toBe("wikimedia");
    expect(cliOut.results[0].src).toBe("https://upload.wikimedia.org/eiffel-1000.jpg");
  });
});
