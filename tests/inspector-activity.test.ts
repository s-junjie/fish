import { describe, expect, it, vi } from "vitest";
import { installInspectorActivityWatcher } from "../src/ui/hooks/inspector-activity";

describe("installInspectorActivityWatcher", () => {
  it("installs document capture listeners only once across repeated calls", () => {
    const addEventListener = vi.fn();
    const prevDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = { addEventListener };
    try {
      installInspectorActivityWatcher();
      installInspectorActivityWatcher();
      installInspectorActivityWatcher();
      expect(addEventListener).toHaveBeenCalledTimes(4);
      expect(addEventListener.mock.calls.map(([name, , capture]) => [name, capture])).toEqual([
        ["focusin", true],
        ["input", true],
        ["pointerdown", true],
        ["pointermove", true]
      ]);
    } finally {
      if (prevDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = prevDocument;
      }
    }
  });
});
