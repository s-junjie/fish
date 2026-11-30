import { afterEach, describe, expect, it } from "vitest";
import { capturePristine, capturedShell, setPristineHtml } from "../src/core/persistence/container";

const realDocument = (globalThis as any).document;

afterEach(() => {
  (globalThis as any).document = realDocument;
  setPristineHtml("");
});

function stubShell(payload: string, stamps: number) {
  const payloadNode = { textContent: payload };
  const removed: boolean[] = [];
  const stampNodes = Array.from({ length: stamps }, (_, index) => ({
    remove: () => {
      removed[index] = true;
    }
  }));
  let payloadAtClone: string | null = null;
  const clone = {
    outerHTML: "<html><head></head><body>shell</body></html>",
    querySelector: () => null,
    querySelectorAll: (selector: string) => (selector.includes("fish:fileId") ? stampNodes : [])
  };
  (globalThis as any).document = {
    getElementById: (id: string) => (id === "design-doc" ? payloadNode : null),
    documentElement: {
      cloneNode: () => {
        payloadAtClone = payloadNode.textContent;
        return clone;
      }
    }
  };
  return { payloadNode, removed, atClone: () => payloadAtClone };
}

describe("capturing the shell a save writes into", () => {
  it("clones with the payload emptied, then puts the text back", () => {
    const text = "x".repeat(4096);
    const shell = stubShell(text, 0);

    capturePristine();

    expect(shell.atClone()).toBe("");
    expect(shell.payloadNode.textContent).toBe(text);
    expect(capturedShell()).toContain("shell");
  });

  it("drops every file-id stamp, so a re-save carries exactly one", () => {
    const shell = stubShell("", 3);

    capturePristine();

    expect(shell.removed).toEqual([true, true, true]);
  });
});
