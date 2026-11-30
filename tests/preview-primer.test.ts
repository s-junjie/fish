import { afterEach, describe, expect, it } from "vitest";
import { awaitPreviewPrime, createEmptyDocument, registerPreviewPrimer } from "../src/core/data-bridge";

describe("priming the cover before a write", () => {
  afterEach(() => registerPreviewPrimer(null));

  it("waits for the registered primer instead of racing the serializer", async () => {
    let finished = false;
    registerPreviewPrimer(async () => {
      await new Promise((r) => setTimeout(r, 5));
      finished = true;
    });

    await awaitPreviewPrime(createEmptyDocument());

    expect(finished).toBe(true);
  });

  it("resolves at once when nothing registered a primer", async () => {
    await expect(awaitPreviewPrime(createEmptyDocument())).resolves.toBeUndefined();
  });

  it("swallows a primer that fails, so the save still happens", async () => {
    registerPreviewPrimer(async () => {
      throw new Error("no cover");
    });

    await expect(awaitPreviewPrime(createEmptyDocument())).resolves.toBeUndefined();
  });
});
