import { describe, expect, it } from "vitest";
import { readHtmlSlices, type ReadableHtml } from "../src/core/persistence/slice-read";
import { DOC_BLOCK_RE, payloadHashFromHtml } from "../src/core/persistence/container";
import { COMMENTS_BLOCK_RE } from "../src/core/comments/comments-bridge";
import { computePayloadHash } from "../src/core/persistence/recovery";

const ASSETS = "A".repeat(6 * 1024 * 1024);
const PAYLOAD = `{\n  "version": "0.1",\n  "name": "大文档 — deck",\n  "pages": [{}, {}]\n}`;

function container(): string {
  return [
    "<!DOCTYPE html>\n<html>\n<head>",
    '<meta name="fish:fileId" content="file_slice">',
    '<script id="design-doc" type="application/json">',
    PAYLOAD,
    "</script>",
    '<script id="fish-comments" type="application/json">',
    '{"version":"0.1","threads":[{"id":"cmt_1","messages":[]}]}',
    "</script>",
    '<script id="fish-assets" type="application/json">',
    JSON.stringify({ a1: `data:image/webp;base64,${ASSETS}` }),
    "</script>",
    "</head>\n<body></body>\n</html>"
  ].join("\n");
}

function sliced(file: Blob) {
  const reads: number[] = [];
  const view: ReadableHtml = {
    size: file.size,
    slice: (start, end) => {
      const chunk = file.slice(start, end);
      reads.push(chunk.size);
      return chunk;
    },
    text: async () => {
      throw new Error("the whole file was decoded");
    }
  };
  return { view, reads };
}

describe("reading a container by slices", () => {
  it("extracts the payload, the comments and the file id without the whole text", async () => {
    const file = new Blob([container()], { type: "text/html" });
    const { view, reads } = sliced(file);
    const slices = await readHtmlSlices(view);

    expect(slices).toBeDefined();
    expect(slices!.fileId).toBe("file_slice");
    expect(slices!.payloadText).toBe(`\n${PAYLOAD}\n`);
    expect(slices!.commentsText).toContain("cmt_1");
    expect(reads.length).toBeGreaterThan(1);
    expect(Math.max(...reads)).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it("produces the same payload hash the whole-file path does", async () => {
    const html = container();
    const slices = await readHtmlSlices(new Blob([html]));
    const text = DOC_BLOCK_RE.exec(html)?.[1];

    expect(slices!.payloadText).toBe(text);
    expect(computePayloadHash(slices!.payloadText)).toBe(payloadHashFromHtml(html));
  });

  it("matches the comments block the regex path finds", async () => {
    const html = container();
    const slices = await readHtmlSlices(new Blob([html]));
    expect(slices!.commentsText).toBe(COMMENTS_BLOCK_RE.exec(html)?.[1]);
  });

  it("reports a container with no design-doc block", async () => {
    const slices = await readHtmlSlices(new Blob(["<html><body>plain</body></html>"]));
    expect(slices).toBeUndefined();
  });

  it("falls back to the whole text for a handle that cannot be sliced", async () => {
    const slices = await readHtmlSlices({ text: async () => container() });
    expect(slices!.fileId).toBe("file_slice");
    expect(slices!.payloadText).toBe(`\n${PAYLOAD}\n`);
    expect(slices!.commentsText).toContain("cmt_1");
  });

  it("carries a block that straddles a chunk boundary", async () => {
    const filler = "x".repeat(2 * 1024 * 1024 - 40);
    const html = [
      "<head>",
      '<meta name="fish:fileId" content="file_edge">',
      `<meta name="filler" content="${filler}">`,
      '<script id="design-doc" type="application/json">',
      '{"a":1}',
      "</script>",
      '<script id="fish-comments" type="application/json">{"version":"0.1","threads":[]}</script>',
      "</head>"
    ].join("\n");
    const slices = await readHtmlSlices({ size: html.length, slice: (s, e) => new Blob([html.slice(s, e)]), text: async () => html });

    expect(slices!.fileId).toBe("file_edge");
    expect(slices!.payloadText).toBe("\n{\"a\":1}\n");
    expect(slices!.commentsText).toBe('{"version":"0.1","threads":[]}');
  });

  it("ignores a document block that never closes", async () => {
    const html = '<head><script id="design-doc" type="application/json">{"a":1}';
    const slices = await readHtmlSlices({ size: html.length, slice: (s, e) => new Blob([html.slice(s, e)]), text: async () => html });
    expect(slices).toBeUndefined();
  });
});
