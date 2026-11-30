import { describe, expect, it } from "vitest";
import { HtmlEmbedElement } from "../src/core/dsl/types";
import { NodeRenderContext } from "../src/ui/canvas/NodeRenderContext";
import { SvgHtmlEmbedNode } from "../src/ui/canvas/SvgHtmlEmbedNode";

function makeContext(overrides: Partial<NodeRenderContext> = {}): NodeRenderContext {
  return {
    selectedIds: new Set<string>(),
    setSelectedIds: () => {},
    docRef: {
      current: {
        version: "0.1",
        name: "test",
        canvas: { width: 1000, height: 1000 },
        pages: [],
        activePageId: "",
        htmlSources: { h1: { text: bigDocument } }
      } as any
    },
    zoom: 1,
    rasterScale: 1,
    activeTool: "select",
    worldBounds: new Map(),
    dragOverFrameId: null,
    editingCanvasTextId: null,
    canvasTextDraft: "",
    setCanvasTextDraft: () => {},
    canvasTextInputRef: { current: null },
    onElementMouseDown: () => {},
    onStartCanvasTextEdit: () => {},
    onCommitCanvasText: () => {},
    onCancelCanvasText: () => {},
    frameTitles: true,
    ...overrides
  };
}

const bigDocument = `<!doctype html><html><body>${"<p>filler</p>".repeat(120000)}<canvas></canvas></body></html>`;

const embed: HtmlEmbedElement = {
  id: "html_resting",
  type: "html",
  name: "Deck",
  x: 0,
  y: 0,
  width: 600,
  height: 400,
  srcdoc: "fish-html:h1"
};

const render = (ctx: NodeRenderContext, el: HtmlEmbedElement = embed) =>
  SvgHtmlEmbedNode({
    el,
    shapeLocalD: "M0,0 H600 V400 H0 Z",
    ctx,
    onDoubleClick: () => {}
  });

const iframesIn = (vnode: any): any[] => {
  const out: any[] = [];
  const walk = (node: any) => {
    if (node == null || typeof node !== "object") return;
    if (node.type === "iframe") out.push(node);
    const children = node.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) walk(child);
  };
  walk(vnode);
  return out;
};

describe("a resting html embed never builds its srcdoc", () => {
  it("mounts no frame while the layer sits behind its poster", () => {
    const resting = render(makeContext());
    render(makeContext({ zoom: 0.5 }));
    expect(iframesIn(resting)).toHaveLength(0);
  });

  it("builds the injected document once and reuses it across mounts", () => {
    const live = makeContext({ selectedIds: new Set<string>(["html_resting"]) });

    const first = iframesIn(render(live))[0];
    expect(String(first.props.srcdoc)).toContain('data-fish-helper="snapshot"');

    const again = iframesIn(render({ ...live, zoom: 0.9 }))[0];
    expect(again.props.srcdoc).toBe(first.props.srcdoc);
  });

  it("mounts a covered layer with the document itself, never a rebuilt copy", () => {
    const covered: HtmlEmbedElement = { ...embed, posterAssetId: "asset_poster" };
    const ctx = makeContext({
      selectedIds: new Set<string>(["html_resting"]),
      docRef: {
        current: {
          htmlSources: { h1: { text: bigDocument } },
          assets: [{ id: "asset_poster", name: "Poster", uri: "data:image/png;base64,AA", width: 10, height: 10 }]
        } as any
      }
    });

    const frame = iframesIn(render(ctx, covered))[0];

    expect(frame.props.srcdoc).toBe(String(ctx.docRef.current.htmlSources!.h1.text));
    expect(String(frame.props.srcdoc)).not.toContain('data-fish-helper="snapshot"');
  });

  it("mounts nothing for a reference that resolves to no document", () => {
    const vnode = render(
      makeContext({
        selectedIds: new Set<string>(["html_resting"]),
        docRef: { current: { htmlSources: {} } as any }
      })
    );
    expect(iframesIn(vnode)).toHaveLength(0);
  });
});
