import { describe, it, expect, beforeAll } from "vitest";
import { zstdCompressSync, constants as zc } from "node:zlib";
import { randomBytes } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { encode, decode, ILLEGAL, FORBIDDEN, LOADER_DECODER } from "../scripts/lib/b122.mjs";
import { zstdDecompress } from "../scripts/lib/zstd-decompress.js";
import { elements } from "./helpers/shell-walker";
import { demoFixtureHtml } from "./helpers/demo-fixture";

const REPO = join(__dirname, "..");
const SHELL = join(REPO, "dist/index.html");
const PAYLOAD_TYPE = "fish/zstd-b122";

describe("b122", () => {
  it("excludes script-breaking and line-normalization characters", () => {
    expect(ILLEGAL).toEqual([0, 10, 13, 45, 60]);
    const encoded = encode(randomBytes(20000));
    for (const ch of ["\0", "\n", "\r", "-", "<"]) {
      expect(encoded).not.toContain(ch);
    }
    expect(encoded.toLowerCase().length).toBe(encoded.length);
  });

  it("beats b86 wire cost at ~14.5% UTF-8 overhead", () => {
    const sample = randomBytes(70000);
    const encoded = encode(sample);
    const utf8Bytes = Buffer.byteLength(encoded, "utf-8");
    const b86Bytes = Math.ceil(sample.length / 4) * 5;
    expect(utf8Bytes).toBeLessThan(b86Bytes);
    expect(utf8Bytes / sample.length).toBeLessThan(1.16);
  });

  it("round trips every tail length, including the empty input", () => {
    for (let length = 0; length <= 64; length++) {
      for (let attempt = 0; attempt < 12; attempt++) {
        const source = randomBytes(length);
        const decoded = decode(encode(source));
        expect(Buffer.from(decoded).equals(source)).toBe(true);
      }
    }
  });

  it("carries hostile bytes without ever spelling a dangerous sequence", () => {
    const hostile = Buffer.from("</script><!-- -->]]>${}<script>\0\r\n\"'\\-{}".repeat(64));
    const text = encode(hostile);
    for (const needle of [...FORBIDDEN, "<script"]) expect(text).not.toContain(needle);
    expect(Buffer.from(decode(text)).equals(hostile)).toBe(true);
    for (let attempt = 0; attempt < 5000; attempt++) {
      const payload = encode(randomBytes(1 + (attempt % 96)));
      for (const needle of FORBIDDEN) expect(payload).not.toContain(needle);
    }
  });

  it("refuses forbidden chars, bad escapes, and non-zero padding", () => {
    expect(() => decode("<")).toThrow(/forbidden/);
    expect(() => decode("-")).toThrow(/forbidden/);
    expect(() => decode("\0")).toThrow(/forbidden/);
    expect(() => decode("\u0485")).toThrow(/bad escape/);
    expect(() => decode("\u00c0")).toThrow(/bad character/);
    expect(() => decode("AA")).toThrow();
  });

  it("matches the decoder copy inlined into the loader, byte for byte", () => {
    const inlined = new Function(`${LOADER_DECODER}\nreturn fishB122Decode`)();
    for (let length = 0; length <= 80; length++) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const source = randomBytes(length);
        const text = encode(source);
        expect(Buffer.from(Buffer.from(inlined(text))).equals(Buffer.from(decode(text)))).toBe(true);
        expect(Buffer.from(Buffer.from(inlined(text))).equals(source)).toBe(true);
      }
    }
  });
});

describe("the shell's own zstdDecompress", () => {
  it("reproduces zlib zstd output across levels and block shapes", () => {
    const samples: Record<string, Buffer> = {
      empty: Buffer.alloc(0),
      single: Buffer.from([255]),
      zeros: Buffer.alloc(300000),
      runs: Buffer.from("ab".repeat(150000)),
      counting: Buffer.from(Array.from({ length: 60000 }, (_, i) => i & 255)),
      text: Buffer.from("the quick brown fox jumps over the lazy dog. ".repeat(4000)),
      stored: randomBytes(65535),
      bigRandom: randomBytes(180000)
    };
    for (const level of [1, 6, 15, 19, 22]) {
      for (const [name, sample] of Object.entries(samples)) {
        const packed = zstdCompressSync(sample, {
          params: { [zc.ZSTD_c_compressionLevel]: level, [zc.ZSTD_c_checksumFlag]: 1 }
        });
        expect(Buffer.from(zstdDecompress(new Uint8Array(packed))).equals(sample), `${name} @ level ${level}`).toBe(true);
      }
    }
  });

  it("fails loudly on non-zstd, truncated or corrupt streams", () => {
    expect(() => zstdDecompress(new Uint8Array([1, 2, 3, 4]))).toThrow();
    const packed = zstdCompressSync(randomBytes(40000));
    expect(() => zstdDecompress(new Uint8Array(packed.subarray(0, 6)))).toThrow();
    expect(() => zstdDecompress(new Uint8Array(0))).toThrow();
  });
});

describe.skipIf(!statSync(SHELL, { throwIfNoEntry: false }))("the built shell", () => {
  let shell!: string;
  let withDoc!: string;
  beforeAll(() => {
    shell = readFileSync(SHELL, "utf-8");
    withDoc = demoFixtureHtml(shell);
  });

  it("carries the runtime and stylesheet as payload blocks, not as plaintext", () => {
    expect(shell).not.toContain('<script type="module"');
    expect(shell).not.toContain('<style rel="stylesheet"');
    const payloads = elements(shell, "script").filter((el) => el.attrs.includes(PAYLOAD_TYPE));
    expect(payloads.map((el) => el.id)).toEqual(["fish-rt-css", "fish-rt"]);
  });

  it("rebuilds both payloads through the loader's own path", () => {
    const decodeInlined = new Function(`${LOADER_DECODER}\nreturn fishB122Decode`)();
    for (const el of elements(shell, "script").filter((e) => e.attrs.includes(PAYLOAD_TYPE))) {
      const text = new TextDecoder().decode(zstdDecompress(decodeInlined(el.text)));
      expect(text.length).toBe(Number(/data-chars="(\d+)"/.exec(el.attrs)?.[1]));
      expect(text).toMatch(el.id === "fish-rt-css" ? /--tw-|box-sizing/ : /createRoot|__FISH_BRIDGE__/);
    }
  });

  it("injects the decoded stylesheet and runtime when it runs", () => {
    const payloads = elements(shell, "script").filter((el) => el.attrs.includes(PAYLOAD_TYPE));
    const loaderSource = elements(shell, "script").find((el) => el.attrs === "")!.text;
    const injected: { tag: string; text: string }[] = [];
    const host = { textContent: "" };
    const nodes = payloads.map((el) => ({
      id: el.id,
      textContent: el.text,
      attrs: Object.fromEntries([...el.attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])),
      getAttribute: (key: string) => ({ "data-chars": el.attrs.match(/data-chars="(\d+)"/)?.[1] })[key] ?? null
    }));
    const fakeDocument = {
      getElementById: () => host,
      querySelectorAll: (selector: string) =>
        selector.includes("fish-transient") ? [] : selector.includes(PAYLOAD_TYPE) ? nodes : [],
      createElement: (tag: string) => ({
        tag,
        textContent: "",
        attrs: {} as Record<string, string>,
        setAttribute(this: any, key: string, value: string) {
          this.attrs[key] = value;
        }
      }),
      head: { appendChild: (el: any) => injected.push({ tag: el.tag, text: el.textContent }) },
      body: { appendChild: (el: any) => injected.push({ tag: el.tag, text: el.textContent }) }
    };
    new Function("document", "console", loaderSource)(fakeDocument, { error: () => {} });
    expect(host.textContent, "the loader reported a failure").toBe("");
    expect(injected.map((el) => el.tag)).toEqual(["style", "script"]);
    expect(loaderSource).toContain("fish-rt-css");
    expect(injected[0].text).toMatch(/box-sizing/);
    expect(injected[1].text).toMatch(/__FISH_BRIDGE__/);
  });

  it("refuses a payload whose character count does not match", () => {
    const payloads = elements(shell, "script").filter((el) => el.attrs.includes(PAYLOAD_TYPE));
    const loaderSource = elements(shell, "script").find((el) => el.attrs === "")!.text;
    const host = { textContent: "" };
    const nodes = payloads.map((el) => ({
      id: el.id,
      textContent: el.text,
      getAttribute: (key: string) => (key === "data-chars" ? "1" : null)
    }));
    new Function("document", "console", loaderSource)({
      getElementById: () => host,
      querySelectorAll: (s: string) =>
        s.includes("fish-transient") || s.includes("data-fish-preview") ? [] : nodes,
      createElement: (tag: string) => ({ tag, textContent: "", setAttribute: () => {} }),
      head: { appendChild: () => {} },
      body: { appendChild: () => {} }
    }, { error: () => {} });
    expect(host.textContent).toContain("could not be unpacked");
  });

  it("leaves the document, the assets and every non-linked style in plaintext", () => {
    for (const needle of ['<script id="design-doc"', "background-color: #121212"]) {
      expect(shell).toContain(needle);
      expect(withDoc).toContain(needle);
    }
    expect(withDoc).toContain('<script id="fish-assets"');
    expect(shell).not.toContain('<script id="fish-assets"');
    const doc = elements(withDoc, "script").find((el) => el.id === "design-doc");
    expect(() => JSON.parse(doc!.text)).not.toThrow();
    expect(doc!.text.length).toBeGreaterThan(100_000);
  });

  it("cannot be terminated early by its own contents", () => {
    for (const file of [shell, withDoc]) {
      for (const tag of ["script", "style"]) {
        expect((file.match(new RegExp(`</${tag}`, "gi")) ?? []).length).toBe(elements(file, tag).length);
      }
      for (const el of elements(file, "script").filter((e) => e.attrs.includes(PAYLOAD_TYPE))) {
        for (const needle of FORBIDDEN) expect(el.text).not.toContain(needle);
      }
    }
  });

  it("reaches the built shell and a document spliced into it", () => {
    const blank = readFileSync(join(REPO, "dist/index.html"), "utf-8");
    expect(blank).not.toContain('<script type="module"');
    expect(blank).toContain(`type="${PAYLOAD_TYPE}"`);

    expect(withDoc).not.toContain('<script type="module"');
    expect(withDoc).toContain(`type="${PAYLOAD_TYPE}"`);
  });
});

describe("the compressor's markup walker", () => {
  const trap = [
    `<script id="design-doc" type="application/json">{"name":"real"}</script>`,
    `<script id="fish-assets" type="application/json">{"real":"asset"}</script>`,
    `<script type="module">let s=\`<script id="fish-assets" type="application/json">\n\${JSON.stringify(i,null,2)}\n  <\/script>\`;</script>`,
    `<style>body{background:#121212}</style>`
  ].join("\n");

  it("sees three scripts, not the four a byte-level count would find", () => {
    expect((trap.match(/<script/g) ?? []).length).toBe(4);
    const scripts = elements(trap, "script");
    expect(scripts.map((el) => el.id)).toEqual(["design-doc", "fish-assets", ""]);
    expect(scripts[2].text).toContain('<script id="fish-assets"');
    expect(scripts[2].text).toContain("${JSON.stringify(i,null,2)}");
    expect(elements(trap, "style")).toHaveLength(1);
  });

  it("reads the real block body whole, where a regex would stop at the decoy", () => {
    const decoyFirst = [trap.split("\n")[2], trap.split("\n")[0], trap.split("\n")[1]].join("\n");
    const naive = /<script\s+id=["']fish-assets["'][^>]*>([\s\S]*?)<\/script>/i.exec(decoyFirst)![1];
    expect(() => JSON.parse(naive)).toThrow();
    const real = elements(decoyFirst, "script").find((el) => el.id === "fish-assets")!;
    expect(JSON.parse(real.text)).toEqual({ real: "asset" });
  });

  it("leaves the built document with no decoy left to find", () => {
    if (!statSync(SHELL, { throwIfNoEntry: false })) return;
    const built = demoFixtureHtml(readFileSync(SHELL, "utf-8"));
    expect((built.match(/id="fish-assets"/g) ?? []).length).toBe(1);
    expect((built.match(/id="design-doc"/g) ?? []).length).toBe(1);
  });
});