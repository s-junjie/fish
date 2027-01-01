import { describe, expect, it } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { CodeElement, FrameElement } from "../src/core/dsl/types";
import {
  CODE_TO_EDITABLE_GAP,
  computeEditableFramePlacement,
  pinSnapshotViewport
} from "../src/core/code/convert-to-editable";
import { buildCodeSrcdoc } from "../src/core/code/runtime-shim";
import { codeElementSnapshotSig, deleteCodeDomSnapshot, setCodeDomSnapshot } from "../src/core/code/dom-snapshot-registry";
import { captureCodeElementHtml } from "../src/ui/code/convert-code-to-editable";
import { upsertCodeModule } from "../src/core/interactions/code-loader";

describe("code component to editable frame", () => {
  it("places the new frame beside a top-level code component without replacing it", () => {
    const doc = createEmptyDocument();
    const el: CodeElement = {
      id: "code_top",
      type: "code",
      codeId: "mod_1",
      x: 120,
      y: 80,
      width: 340,
      height: 220
    };
    doc.pages[0].children = [el];

    const placement = computeEditableFramePlacement(doc, el);
    expect(placement).toEqual({
      x: 120 + 340 + CODE_TO_EDITABLE_GAP,
      y: 80,
      layoutWidth: 340,
      layoutHeight: 220,
      skipTokens: true,
      focus: true,
      containerId: null
    });
  });

  it("places the new frame beside the top-level ancestor when nested inside a frame", () => {
    const doc = createEmptyDocument();
    const el: CodeElement = {
      id: "code_nested",
      type: "code",
      codeId: "mod_2",
      x: 24,
      y: 36,
      width: 280,
      height: 160
    };
    const parent: FrameElement = {
      id: "frame_parent",
      type: "frame",
      name: "Container",
      x: 200,
      y: 100,
      width: 500,
      height: 400,
      children: [el]
    };
    doc.pages[0].children = [parent];

    const placement = computeEditableFramePlacement(doc, el);
    expect(placement).toEqual({
      x: 200 + 500 + CODE_TO_EDITABLE_GAP,
      y: 100,
      layoutWidth: 280,
      layoutHeight: 160,
      skipTokens: true,
      focus: true,
      containerId: null
    });
  });

  it("supports on-demand DOM capture and canvas raster replacement in runtime shim", () => {
    const srcdoc = buildCodeSrcdoc({
      elementId: "code_rt",
      module: {
        id: "m_rt",
        lang: "html",
        source: "<canvas id='c'></canvas>"
      },
      initialState: {
        id: "code_rt",
        props: {},
        tokens: {},
        theme: "dark",
        numberMode: "default",
        size: { width: 300, height: 200 }
      },
      cssVars: {}
    });
    expect(srcdoc).toContain("fish:code-capture-dom");
    expect(srcdoc).toContain("msg.requestId=requestId");
    expect(srcdoc).toContain("cloneCanvases");
    expect(srcdoc).toContain("toDataURL(\"image/png\")");
  });

  it("captures cached DOM snapshot matching the element signature and falls back to HTML source", async () => {
    const base = createEmptyDocument();
    const modTsx = {
      id: "mod_tsx",
      name: "Live Card",
      lang: "tsx" as const,
      source: "export default function Card() { return <div>Hello</div>; }",
      compiledJs: "window.__FISH_MOUNT__(function(){})",
      compiledCss: ""
    };
    const modHtml = {
      id: "mod_html",
      name: "HTML Widget",
      lang: "html" as const,
      source: "<div>Raw HTML</div>"
    };
    const doc = upsertCodeModule(upsertCodeModule(base, modTsx), modHtml);
    const elTsx: CodeElement = {
      id: "code_snap_test",
      type: "code",
      name: "Card Instance",
      codeId: modTsx.id,
      x: 0,
      y: 0,
      width: 320,
      height: 180
    };
    const sig = codeElementSnapshotSig(elTsx, modTsx, doc.activeTheme, doc.activeNumberMode);
    setCodeDomSnapshot(elTsx.id, "<!doctype html><html><body><div>Captured</div></body></html>", sig);

    try {
      const captured = await captureCodeElementHtml(elTsx, doc);
      expect(captured?.name).toBe("Card Instance");
      expect(captured?.html).toContain("<div>Captured</div>");
      expect(captured?.html).toContain("data-fish-pin-size");
      expect(captured?.html).toContain("width:320px!important;height:180px!important");
    } finally {
      deleteCodeDomSnapshot(elTsx.id);
    }

    const elHtml: CodeElement = {
      id: "code_html_fallback",
      type: "code",
      codeId: modHtml.id,
      x: 0,
      y: 0,
      width: 300,
      height: 150
    };
    const fallback = await captureCodeElementHtml(elHtml, doc);
    expect(fallback?.name).toBe("HTML Widget");
    expect(fallback?.html).toContain("<div>Raw HTML</div>");
    expect(fallback?.html).toContain("width:300px!important;height:150px!important");
  });

  it("pins html/body viewport dimensions and resolves vw/vh units to element size", () => {
    const raw = `<!doctype html><html><head><style>.app{min-height:100vh;width:50vw}</style></head><body><div class="app" style="height:100vh">100vh</div></body></html>`;
    const pinned = pinSnapshotViewport(raw, 280, 520);
    expect(pinned).toContain("data-fish-pin-size");
    expect(pinned).toContain("width:280px!important;height:520px!important");
    expect(pinned).toContain("min-height:520px;width:140px");
    expect(pinned).toContain('style="height:520px"');
    expect(pinned).toContain(">100vh</div>");

    const repinned = pinSnapshotViewport(pinned, 320, 640);
    expect((repinned.match(/data-fish-pin-size/g) ?? []).length).toBe(1);
    expect(repinned).toContain("width:320px!important;height:640px!important");
  });
});
