import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useHtmlEmbedSnapshotListener } from "../src/ui/hooks/useHtmlEmbedSnapshotListener";
import type { DesignDocument } from "../src/core/dsl/types";

const origWindow = (globalThis as any).window;
const bus = new EventTarget();

beforeAll(() => {
  (globalThis as any).window = bus;
});

afterAll(() => {
  if (origWindow !== undefined) (globalThis as any).window = origWindow;
  else delete (globalThis as any).window;
});

function docWith(posterUri: string): DesignDocument {
  return {
    version: "0.1",
    id: "doc_poster",
    docId: "doc_poster",
    name: "Poster",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas: { width: 100, height: 100, unit: "px" },
    pages: [
      {
        id: "p1",
        name: "P1",
        canvas: { width: 100, height: 100 },
        children: [
          {
            id: "html_1",
            type: "html",
            name: "Deck",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            srcdoc: "<p>embed</p>",
            posterAssetId: "asset_poster"
          }
        ]
      }
    ],
    activePageId: "p1",
    assets: [{ id: "asset_poster", name: "Deck Poster", uri: posterUri, width: 100, height: 100 }]
  } as DesignDocument;
}

interface Commit {
  next: DesignDocument;
  options?: { skipHistory?: boolean };
}

function listen(doc: DesignDocument): Commit[] {
  const commits: Commit[] = [];
  useHtmlEmbedSnapshotListener({ current: doc }, (next, options) => commits.push({ next, options }));
  return commits;
}

function deliver(id: string, dataUrl: string): void {
  const event = new Event("message") as Event & { data: unknown };
  event.data = { type: "fish:snapshot-ready", id, dataUrl };
  bus.dispatchEvent(event);
}

describe("a snapshot arriving for an html embed", () => {
  it("is ignored when the layer already shows that exact bitmap", () => {
    const doc = docWith("data:image/webp;base64,AAAA");
    const commits = listen(doc);

    deliver("html_1", "data:image/webp;base64,AAAA");

    expect(commits).toHaveLength(0);
  });

  it("replaces a stale cover without recording a history step", () => {
    const doc = docWith("data:image/webp;base64,AAAA");
    const commits = listen(doc);

    deliver("html_1", "data:image/webp;base64,BBBB");

    expect(commits).toHaveLength(1);
    expect(commits[0].options).toEqual({ skipHistory: true });
    const assets = commits[0].next.assets ?? [];
    expect(assets.find((a) => a.id === "asset_poster")?.uri).toBe("data:image/webp;base64,BBBB");
    expect(assets).not.toBe(doc.assets);
  });

  it("writes a cover for a layer nested inside a frame", () => {
    const bare = docWith("data:image/webp;base64,AAAA");
    const page = bare.pages[0];
    const nested = {
      ...bare,
      pages: [
        {
          ...page,
          children: [
            {
              id: "frame_1",
              type: "frame",
              name: "Slide",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              children: page.children
            }
          ]
        }
      ],
      assets: []
    } as unknown as DesignDocument;
    const commits = listen(nested);

    deliver("html_1", "data:image/webp;base64,EEEE");

    expect(commits).toHaveLength(1);
    const frame = commits[0].next.pages[0].children[0] as unknown as { children: Array<{ posterAssetId?: string }> };
    expect(frame.children[0].posterAssetId).toBeTruthy();
    expect(commits[0].next.assets?.[0]?.uri).toBe("data:image/webp;base64,EEEE");
  });

  it("stays silent for an id no layer on the active page carries", () => {
    const commits = listen(docWith("data:image/webp;base64,AAAA"));

    deliver("html_missing", "data:image/webp;base64,CCCC");

    expect(commits).toHaveLength(0);
  });

  it("mints a cover for a layer that has none", () => {
    const bare = docWith("data:image/webp;base64,AAAA");
    const page = bare.pages[0];
    const doc = {
      ...bare,
      pages: [
        {
          ...page,
          children: page.children.map((el) => {
            const { posterAssetId: _drop, ...rest } = el as { posterAssetId?: string };
            return rest as (typeof page.children)[number];
          })
        }
      ],
      assets: []
    } as DesignDocument;
    const commits = listen(doc);

    deliver("html_1", "data:image/webp;base64,DDDD");

    expect(commits).toHaveLength(1);
    const assets = commits[0].next.assets ?? [];
    expect(assets).toHaveLength(1);
    expect(assets[0].uri).toBe("data:image/webp;base64,DDDD");
    const html = commits[0].next.pages[0].children[0] as { posterAssetId?: string };
    expect(html.posterAssetId).toBe(assets[0].id);
  });
});
