import { describe, expect, it } from "vitest";
import { scanRepository } from "../scripts/lib/effect-scan.mjs";

const PLUGIN_HOST_SHIM = "src/plugins/_host/index.ts";

const ALLOW_LAYOUT_EFFECT: Record<string, { max: number; why: string }> = {
  "src/ui/canvas/CanvasArea.tsx": { max: 2, why: "SVG chrome stroke width and zoom LOD, synchronous with the frame" },
  "src/ui/canvas/EditableTextContent.tsx": { max: 2, why: "text caret and selection DOM sync before paint" },
  "src/ui/canvas/comment-portal.tsx": { max: 1, why: "comment layer anchor measured before first paint" },
  "src/ui/canvas/CommentsOverlay.tsx": { max: 1, why: "comment pin positions measured before first paint" },
  "src/ui/context-menu/ContextMenu.tsx": { max: 1, why: "menu flip and clamp measured before first paint" },
  "src/ui/EffectRows.tsx": { max: 1, why: "effect list row heights measured before first paint" },
  "src/ui/hooks/useAnchoredPosition.ts": { max: 1, why: "popover anchor measured before first paint" },
  "src/ui/inspector/InteractionsSection.tsx": { max: 2, why: "interaction row measurement before first paint" },
};

const scanned = scanRepository(process.cwd()) as {
  effect: Record<string, number>;
  layout: Record<string, number>;
  imports: Record<string, string[]>;
};

describe("zero useEffect", () => {
  it("contains zero useEffect, useSignalEffect, or effect() calls", () => {
    expect(scanned.effect).toEqual({});
  });

  it("imports no reactive escape hatch, ever", () => {
    const offenders = Object.entries(scanned.imports)
      .flatMap(([file, names]) =>
        names.filter((name) => name !== "useEffect" && name !== "useLayoutEffect").map((name) => `${file}: ${name}`)
      );
    expect(offenders).toEqual([]);
  });

  it("never imports useEffect outside the plugin host shim", () => {
    const offenders = Object.entries(scanned.imports)
      .filter(([file, names]) => file !== PLUGIN_HOST_SHIM && names.includes("useEffect"))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("keeps every useLayoutEffect inside a measured white-list budget", () => {
    const offenders = Object.entries(scanned.layout)
      .filter(([file, count]) => {
        const entry = ALLOW_LAYOUT_EFFECT[file];
        return !entry || count > entry.max;
      })
      .map(([file, count]) => `${file}: ${count}`);
    expect(offenders).toEqual([]);
  });

  it("keeps the layout white-list honest", () => {
    const stale = Object.entries(ALLOW_LAYOUT_EFFECT)
      .filter(([file, entry]) => (scanned.layout[file] ?? 0) !== entry.max)
      .map(([file]) => file);
    expect(stale).toEqual([]);
  });
});
