import { describe, expect, it, vi } from "vitest";
import { toDocumentTextParts } from "../src/core/document-json";
import { normalizeDesignDocument } from "../src/core/dsl/normalize/document";
import { normalizeAssetRefs, normalizeHtmlSources } from "../src/core/dsl/normalize/document-core";
import { createHtmlElement, registerHtmlSource, HTML_REF_PREFIX } from "../src/core/interactions/html-embed-loader";
import type { DesignDocument } from "../src/core/dsl/types";

function docWithSource(text: string): { doc: DesignDocument; key: string } {
  const built = normalizeDesignDocument({
    version: "0.1",
    id: "doc_1",
    name: "Deck",
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { width: 1080, height: 1080, background: { type: "solid", color: "#FFFFFF" } },
        children: [
          createHtmlElement({ id: "html_1", x: 0, y: 0, width: 800, height: 600, srcdoc: "<p>placeholder</p>" })
        ]
      }
    ]
  }).document;
  const registered = registerHtmlSource(built, text);
  const page = registered.doc.pages[0];
  return {
    doc: {
      ...registered.doc,
      pages: [
        {
          ...page,
          children: page.children.map((el) =>
            el.type === "html" ? { ...el, srcdoc: registered.ref } : el
          )
        }
      ]
    },
    key: registered.ref.slice(HTML_REF_PREFIX.length)
  };
}

describe("a save that changed nothing about its html sources", () => {
  it("keeps a canonical row's identity so the text cache hits", () => {
    const { doc, key } = docWithSource("<html><body><p>héllo — 8.05 MB of markup</p></body></html>");
    const source = doc.htmlSources![key];
    const spy = vi.spyOn(JSON, "stringify");
    const serialized = () => spy.mock.calls.filter((call) => call[0] === source).length;

    toDocumentTextParts(doc, { pretty: true, assets: "external" });
    const first = serialized();
    toDocumentTextParts(doc, { pretty: true, assets: "external" });
    const second = serialized() - first;
    spy.mockRestore();

    expect(first).toBe(1);
    expect(second).toBe(0);
  });

  it("answers the same text whether or not the cache was warm", () => {
    const { doc } = docWithSource("<html><body><p>héllo</p></body></html>");
    const cold = toDocumentTextParts(doc, { pretty: true, assets: "external" }).jsonParts.join("");
    const warm = toDocumentTextParts(doc, { pretty: true, assets: "external" }).jsonParts.join("");
    expect(warm).toBe(cold);
  });
});

describe("html source is foreign to the document's tokens", () => {
  const canvas = { width: 1080, height: 1080, background: { type: "solid" as const, color: "#FFFFFF" } };

  function build(input: Record<string, unknown>) {
    return normalizeDesignDocument({
      version: "0.1",
      id: "doc_1",
      name: "Deck",
      canvas,
      ...input,
      pages: [{ id: "page_1", name: "Page 1", canvas, children: [] }]
    });
  }

  it("does not resolve var() inside a stored html source", () => {
    const text = '<style>:root{--surface:#fff}</style><div style="background:var(--surface)">hi</div>';
    const built = build({
      variables: { surface: "#EEEEEE" },
      htmlSources: { h1: { text } }
    });

    expect(built.document.htmlSources!.h1.text).toBe(text);
    expect(built.repairs.some((r) => r.message.includes("no custom property"))).toBe(false);
  });

  it("does not resolve var() inside an inline srcdoc", () => {
    const srcdoc = '<div style="background:var(--surface)">hi</div>';
    const built = normalizeDesignDocument({
      version: "0.1",
      id: "doc_1",
      name: "Deck",
      canvas,
      variables: { surface: "#EEEEEE" },
      pages: [
        {
          id: "page_1",
          name: "Page 1",
          canvas,
          children: [createHtmlElement({ id: "html_1", x: 0, y: 0, width: 800, height: 600, srcdoc })]
        }
      ]
    });

    const element = built.document.pages[0].children[0];
    expect(element.type === "html" && element.srcdoc).toBe(srcdoc);
    expect(built.repairs.some((r) => r.message.includes("no custom property"))).toBe(false);
  });

  it("stays silent about a var() its own source cannot define", () => {
    const text = '<div style="color:var(--muted)">hi</div>';
    const built = build({ htmlSources: { h1: { text } } });

    expect(built.repairs).toEqual([]);
  });
});

describe("which rows a normalize pass is allowed to keep", () => {
  it("keeps a canonical row and rewrites one carrying something else", () => {
    const row = { text: "<p>hi</p>" };
    const noisy = { text: "<p>yo</p>", extra: 1 };

    const normalized = normalizeHtmlSources({ a: row, b: noisy })!;

    expect(normalized.a).toBe(row);
    expect(normalized.b).not.toBe(noisy);
    expect(normalized.b).toEqual({ text: "<p>yo</p>" });
  });

  it("keeps a language row only while the language is the one it stores", () => {
    const row = { text: "<p>hi</p>", language: "html" };
    const empty = { text: "<p>hi</p>", language: "" };

    const normalized = normalizeHtmlSources({ a: row, b: empty })!;

    expect(normalized.a).toBe(row);
    expect(normalized.b).toEqual({ text: "<p>hi</p>" });
  });

  it("keeps a canonical asset ref and normalizes anything else", () => {
    const ref = { id: "asset_1", name: "Photo", uri: "data:image/png;base64,AA", width: 10, height: 10 };

    expect(normalizeAssetRefs([ref])[0]).toBe(ref);
    expect(normalizeAssetRefs([{ ...ref, src: "elsewhere" }])[0]).not.toBe(ref);
    expect(normalizeAssetRefs([{ id: "a", name: "n", uri: "u", width: "10px" }])[0]).toEqual({
      id: "a",
      name: "n",
      uri: "u",
      width: 10
    });
  });
});
