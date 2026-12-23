import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  capturePristine,
  capturedShell,
  clearFileHandle,
  serializeSelf,
  setActiveComments,
  setFileHandle,
  writeFileSafely
} from "../src/core/data-bridge";
import { saveDocAsNewFile } from "../src/core/persistence/writeback";
import { setFileStamp } from "../src/core/persistence/file-stamp";
import {
  DEV_SHELL_MISSING,
  forgetStandaloneShell,
  isDevPage
} from "../src/core/persistence/standalone-shell";
import { stubDocument } from "./helpers/fake-document";

const SHELL = `<!DOCTYPE html><html lang="en"><head>
  <meta charset="UTF-8">
  <meta name="fish:version" content="0.1.5">
  <script id="design-doc" type="application/json"></script>
</head><body><div id="app"></div>
<script id="fish-rt" type="fish/deflate-b86">payload</script></body></html>`;

const DOC = {
  docId: "doc_1",
  version: "0.1",
  id: "d1",
  name: "Dev Save",
  createdAt: "2020-01-01T00:00:00Z",
  updatedAt: "2020-01-01T00:00:00Z",
  canvas: { width: 100, height: 100 },
  elements: []
} as any;

/** The page Vite serves: a module script and no runtime block. */
function stubDevPage() {
  return stubDocument({
    querySelector: (selector: string) => (selector.includes("/@vite/client") ? {} : null),
    head: null
  });
}

function stubFetchedShell(res: { ok: boolean; status?: number; body?: string }) {
  const fetchStub = vi.fn(async () => ({
    ok: res.ok,
    status: res.status ?? 200,
    text: async () => res.body ?? ""
  }));
  const previous = (globalThis as any).fetch;
  (globalThis as any).fetch = fetchStub;
  return { fetchStub, restore: () => ((globalThis as any).fetch = previous) };
}

function writeHandle(existing = "") {
  const state = { written: "", writes: 0 };
  const handle = {
    name: "dev-copy.fish.html",
    getFile: async () => ({ text: async () => existing, lastModified: 1 }),
    createWritable: async () => ({
      write: async (data: string | Blob) => {
        state.written = typeof data === "string" ? data : await data.text();
        state.writes++;
      },
      truncate: async () => undefined,
      close: async () => undefined,
      abort: async () => undefined
    })
  };
  return { handle, state };
}

const cleanups: (() => void)[] = [];
const restore = (fn: () => void) => cleanups.push(fn);

beforeEach(() => {
  forgetStandaloneShell();
  setFileStamp(undefined);
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  clearFileHandle();
  setFileStamp(undefined);
  forgetStandaloneShell();
});

describe("what makes a page a dev page", () => {
  it("is the Vite client, not the port", () => {
    // `npm run dev` moves to 5174 when 5173 is busy; a port check would then
    // silently stop using the bundle and start writing runtime-less files.
    restore(stubDevPage());
    expect(isDevPage()).toBe(true);
  });

  it("is false for a saved file or a built shell", () => {
    restore(stubDocument({ querySelector: () => null }, 0, "<html></html>"));
    expect(isDevPage()).toBe(false);
  });
});

describe("a dev save never writes the dev page", () => {
  it("pours the document into the served bundle", async () => {
    restore(stubDevPage());
    const fetched = stubFetchedShell({ ok: true, body: SHELL });
    restore(fetched.restore);
    const { handle, state } = writeHandle();

    const outcome = await writeFileSafely(DOC, handle);

    expect(outcome.ok).toBe(true);
    expect(state.written).toContain('id="fish-rt"');
    expect(state.written).toContain('"name": "Dev Save"');
    expect(state.written).not.toContain("/@vite/client");
    expect(fetched.fetchStub).toHaveBeenCalledTimes(1);
  });

  it("refuses rather than saving a file that cannot open", async () => {
    restore(stubDevPage());
    const fetched = stubFetchedShell({ ok: false, status: 404 });
    restore(fetched.restore);
    const { handle, state } = writeHandle();

    const outcome = await writeFileSafely(DOC, handle);

    expect(outcome).toEqual({ ok: false, reason: DEV_SHELL_MISSING });
    expect(state.writes).toBe(0);
  });

  it("gives the same shell to a copy saved from dev", async () => {
    restore(stubDevPage());
    const fetched = stubFetchedShell({ ok: true, body: SHELL });
    restore(fetched.restore);
    const { handle, state } = writeHandle();
    const previousWindow = (globalThis as any).window;
    (globalThis as any).window = { location: {}, showSaveFilePicker: async () => handle };
    restore(() => ((globalThis as any).window = previousWindow));
    setFileHandle(handle);

    const res = await saveDocAsNewFile(DOC, "dev-copy.fish.html");

    expect(res.ok).toBe(true);
    expect(state.written).toContain('id="fish-rt"');
    expect(state.written).not.toContain("/src/main.tsx");
  });

  it("reads the bundle once, however many writes follow", async () => {
    restore(stubDevPage());
    const fetched = stubFetchedShell({ ok: true, body: SHELL });
    restore(fetched.restore);

    await writeFileSafely(DOC, writeHandle().handle);
    await writeFileSafely(DOC, writeHandle().handle);

    expect(fetched.fetchStub).toHaveBeenCalledTimes(1);
  });

  it("asks again after a failed fetch, so a build fixes the next save", async () => {
    restore(stubDevPage());
    const missing = stubFetchedShell({ ok: false, status: 404 });
    restore(missing.restore);
    const { handle, state } = writeHandle();
    expect(await writeFileSafely(DOC, handle)).toEqual({ ok: false, reason: DEV_SHELL_MISSING });

    // `npm run build` finishes while the tab stays open; ⌘S must work without a reload.
    const built = stubFetchedShell({ ok: true, body: SHELL });
    restore(built.restore);
    expect((await writeFileSafely(DOC, handle)).ok).toBe(true);
    expect(state.written).toContain('id="fish-rt"');
  });
});

describe("outside dev", () => {
  it("never asks the dev server and keeps the doctype", async () => {
    restore(stubDocument({ querySelector: () => null }, 0, "<html><head></head><body></body></html>"));
    const fetched = stubFetchedShell({ ok: true, body: SHELL });
    restore(fetched.restore);
    const { handle, state } = writeHandle();

    const outcome = await writeFileSafely(DOC, handle);

    expect(outcome.ok).toBe(true);
    expect(fetched.fetchStub).not.toHaveBeenCalled();
    // `outerHTML` of the root drops the doctype; a file without one is parsed in
    // quirks mode, where the same document lays out differently.
    expect(state.written.startsWith("<!DOCTYPE html>")).toBe(true);
  });
});

describe("capturePristine", () => {
  it("keeps the doctype the live document was parsed with", () => {
    restore(stubDocument({}, 0, "<html><head></head><body><div id=\"app\"></div></body></html>"));
    capturePristine();
    const html = serializeSelf(DOC);
    expect(html.startsWith("<!DOCTYPE html>\n<html>")).toBe(true);
  });

  it("holds no payload bytes from the page it was captured from", () => {
    const payload = '<html><head><meta charset="UTF-8">' +
      '<script id="design-doc" type="application/json">{"oldPayload":true}</script>' +
      '<script id="fish-assets" type="application/json">{"a1":"data:image/png;base64,AAAA"}</script>' +
      "</head><body></body></html>";
    restore(stubDocument({}, 0, payload));
    capturePristine();
    const shell = capturedShell();
    expect(shell).not.toContain("oldPayload");
    expect(shell).not.toContain("data:image/png;base64,AAAA");
    expect(shell).toContain('<meta charset="UTF-8">');
    expect(shell).toContain("<!--__FISH_PAYLOAD_SLOT__-->");
    const html = serializeSelf(DOC);
    expect(html).not.toContain("__FISH_PAYLOAD_SLOT__");
    expect(html).toContain('<script id="design-doc" type="application/json">');
  });

  it("splices the comments block the shell carried back into the file", () => {
    const threads =
      '{"version":"0.1","threads":[{"id":"t1","body":"keep me","createdAt":"2026-01-01T00:00:00Z","anchor":{"elementId":"e1"}}]}';
    const payload = '<html><head><meta charset="UTF-8">' +
      '<script id="design-doc" type="application/json">{"name":"x"}</script>' +
      `<script id="fish-comments" type="application/json">${threads}</script>` +
      "</head><body></body></html>";
    restore(
      stubDocument(
        { getElementById: (id: string) => (id === "fish-comments" ? { textContent: threads } : null) },
        0,
        payload
      )
    );
    setActiveComments(null);
    capturePristine();
    expect(capturedShell()).not.toContain("keep me");
    expect(serializeSelf(DOC)).toContain("keep me");
  });
});
