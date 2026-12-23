import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assetsCommand, creditFrom, type AssetsCommandOpts } from "../src/core/cli/fish-assets";

const ROOT = path.resolve(__dirname, "..");
const TEMPLATE = path.join(ROOT, "dist/index.html");
const built = fs.existsSync(TEMPLATE);

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#f00"/></svg>';

describe("an attribution is two halves", () => {
  it("takes a name and a page together", () => {
    expect(creditFrom("Annie Spratt · Unsplash", "https://unsplash.com/photos/x")).toEqual({
      credit: { name: "Annie Spratt · Unsplash", url: "https://unsplash.com/photos/x" }
    });
  });

  it("refuses half of one", () => {
    expect(creditFrom("Annie").error).toMatch(/go together/);
    expect(creditFrom(undefined, "https://unsplash.com/photos/x").error).toMatch(/go together/);
  });

  it("requires a page that can be opened", () => {
    expect(creditFrom("Annie", "unsplash.com/photos/x").error).toMatch(/http/);
  });

  it("is absent when nothing was given", () => {
    expect(creditFrom()).toEqual({});
  });
});

const whenBuilt = built ? describe : describe.skip;

whenBuilt("a URL from a source the kit does not ship", () => {
  let server: http.Server;
  let origin = "";

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/icon.svg") {
        res.writeHead(200, { "content-type": "image/svg+xml" });
        res.end(SVG);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<html><body>a photo page</body></html>");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    if (!server || !server.listening) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function doc(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fish-url-asset-"));
    const file = path.join(dir, "d.fish.html");
    fs.copyFileSync(TEMPLATE, file);
    return file;
  }

  async function runAssets(args: string[], opts: AssetsCommandOpts): Promise<{ status: number; out: string; err: string }> {
    const outChunks: string[] = [];
    const errChunks: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...a) => {
      outChunks.push(a.map(String).join(" "));
    });
    const errSpy = vi.spyOn(console, "error").mockImplementation((...a) => {
      errChunks.push(a.map(String).join(" "));
    });
    try {
      const status = await assetsCommand(args, opts);
      return { status, out: outChunks.join("\n"), err: errChunks.join("\n") };
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  }

  it("fetches it once, embeds the bytes and keeps the credit", async () => {
    const result = await runAssets(["import", `${origin}/icon.svg`, doc()], {
      json: true,
      name: "Mark",
      creditName: "Jane Doe · Unsplash",
      creditUrl: "https://unsplash.com/photos/x"
    });
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    const json = JSON.parse(result.out) as { asset: { name: string; uri: string; credit?: unknown } };
    expect(json.asset.name).toBe("Mark");
    expect(json.asset.uri.startsWith("data:image/svg+xml")).toBe(true);
    expect(json.asset.credit).toEqual({ name: "Jane Doe · Unsplash", url: "https://unsplash.com/photos/x" });
  });

  it("says so when the URL is a page, not a file", async () => {
    const result = await runAssets(["import", `${origin}/photos/x`, doc()], { json: false });
    expect(result.status).toBe(1);
    expect(result.err).toContain("not an image");
    expect(result.err).toContain("text/html");
  });

  it("refuses half an attribution before it fetches anything", async () => {
    const result = await runAssets(["import", `${origin}/icon.svg`, doc()], {
      json: false,
      creditName: "Jane Doe"
    });
    expect(result.status).toBe(2);
    expect(result.err).toContain("go together");
  });
});
