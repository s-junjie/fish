import { describe, expect, it } from "vitest";
import { readAssetSlices } from "../src/core/persistence/asset-slices";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function payload(bytes: number, seed = 1): string {
  let out = "";
  let state = seed;
  for (let i = 0; i < bytes; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    out += ALPHABET[state % 64];
  }
  return out;
}

function file(text: string) {
  const blob = new Blob([text], { type: "text/html" });
  return { size: blob.size, slice: (s?: number, e?: number) => blob.slice(s, e), text: () => blob.text() };
}

function container(entries: Record<string, string>, attr = 'id="fish-assets"'): string {
  const body = Object.entries(entries)
    .map(([id, uri]) => `  "${id}": ${JSON.stringify(uri)}`)
    .join(",\n");
  return `<!doctype html><html><head><title>中文标题 · fish</title></head><body>
  <script ${attr} type="application/json">
{
${body}
}
  </script>
  <script id="fish-comments" type="application/json">{"threads":[]}</script>
</body></html>`;
}

describe("asset byte slices", () => {
  it("points at the base64 bytes of every asset, exactly", async () => {
    const big = payload(2_500_000);
    const small = payload(64, 7);
    const text = container({
      asset_big: `data:image/webp;base64,${big}`,
      asset_small: `data:image/png;base64,${small}`
    });

    const handle = file(text);
    const index = await readAssetSlices(handle);
    expect(index).not.toBeNull();
    expect([...index!.assets.keys()].sort()).toEqual(["asset_big", "asset_small"]);

    const bigSlice = index!.assets.get("asset_big")!;
    expect(bigSlice.prefix).toBe("data:image/webp;base64,");
    expect(bigSlice.end - bigSlice.start).toBe(big.length);
    expect(await handle.slice(bigSlice.start, bigSlice.end).text()).toBe(big);

    const smallSlice = index!.assets.get("asset_small")!;
    expect(await handle.slice(smallSlice.start, smallSlice.end).text()).toBe(small);
  });

  it("keeps byte offsets honest past multi-byte text", async () => {
    const data = payload(1024);
    const title = "标题·" .repeat(5000);
    const text = `<!doctype html><html><head><title>${title}</title></head><body>
  <script id="fish-assets" type="application/json">{"a1":"data:image/webp;base64,${data}"}</script>
</body></html>`;

    const handle = file(text);
    const index = await readAssetSlices(handle);
    const slice = index!.assets.get("a1")!;
    expect(await handle.slice(slice.start, slice.end).text()).toBe(data);
  });

  it("steps over a value that is not a data uri", async () => {
    const data = payload(32);
    const text = container({ a: "blob:http://localhost/deadbeef", b: `data:image/webp;base64,${data}` });

    const index = await readAssetSlices(file(text));
    expect([...index!.assets.keys()]).toEqual(["b"]);
    expect(await file(text).slice(index!.assets.get("b")!.start, index!.assets.get("b")!.end).text()).toBe(data);
  });

  it("reads a single-quoted attribute", async () => {
    const data = payload(48);
    const text = container({ only: `data:image/jpeg;base64,${data}` }, "id='fish-assets'");
    const index = await readAssetSlices(file(text));
    expect(index!.assets.get("only")!.prefix).toBe("data:image/jpeg;base64,");
  });

  it("reports nothing when the file carries no assets block", async () => {
    expect(await readAssetSlices(file("<html><body>plain</body></html>"))).toBeNull();
  });

  it("survives an empty object", async () => {
    const text = container({});
    const index = await readAssetSlices(file(text));
    expect(index!.assets.size).toBe(0);
  });

  it("reads an asset whose colon lands on the 2MB chunk boundary", async () => {
    const CHUNK = 2 * 1024 * 1024;
    const data = payload(64, 13);
    const head = `<!doctype html><html><body><script id="fish-assets" type="application/json">\n{\n  "pad": "`;
    const tail = `",\n  "after": "data:image/png;base64,${data}"\n}\n</script></body></html>`;
    const keyPart = `",\n  "edge":`;
    const padLen = CHUNK - Buffer.byteLength(head, "utf8") - Buffer.byteLength(keyPart, "utf8");
    const text = head + "x".repeat(padLen) + keyPart + ` "data:image/png;base64,${data}"` + tail.slice(tail.indexOf(",\n  \"after\""));

    const handle = file(text);
    const index = await readAssetSlices(handle);
    expect(index).not.toBeNull();
    expect(index!.assets.has("edge")).toBe(true);
    expect(index!.assets.has("after")).toBe(true);
    const edge = index!.assets.get("edge")!;
    expect(await handle.slice(edge.start, edge.end).text()).toBe(data);
  });

  it("handles escaped quotes inside values and across a 2MB chunk boundary", async () => {
    const CHUNK = 2 * 1024 * 1024;
    const data = payload(48, 19);
    const before = `<!doctype html><html><body><script id="fish-assets" type="application/json">\n{\n  "escaped": "hello \\"world\\" `;
    const padLen = CHUNK - Buffer.byteLength(before, "utf8") - 1;
    const html =
      before +
      "a".repeat(padLen) +
      '\\"tail",\n' +
      `  "k\\"1": "data:image/webp;base64,${data}"\n}\n</script></body></html>`;

    expect(Buffer.from(html, "utf8")[CHUNK - 1]).toBe(0x5c);
    expect(Buffer.from(html, "utf8")[CHUNK]).toBe(0x22);

    const handle = file(html);
    const index = await readAssetSlices(handle);
    expect(index).not.toBeNull();
    expect([...index!.assets.keys()]).toEqual(['k"1']);
    const slice = index!.assets.get('k"1')!;
    expect(await handle.slice(slice.start, slice.end).text()).toBe(data);
  });
});
