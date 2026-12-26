import { describe, expect, it, vi } from "vitest";
import { LATEST_DOCUMENT_VERSION } from "../src/core/dsl/version";
import type { ComponentElement, DesignDocument, InstanceElement } from "../src/core/dsl/types";
import { runOps } from "../src/plugins/_shared/agent-core/ops/core-ops";
import { createFigmaStyles } from "../src/plugins/importer/figma/figma-styles";
import { createFigmaTokens } from "../src/plugins/importer/figma/figma-tokens";
import { mapFigmaNode, type NodeWalkState } from "../src/plugins/importer/figma/figma-node";
import { applyInstanceVariants } from "../src/core/prototype/variant-change";
import { runInteractions } from "../src/core/prototype/engine";
import { validateDocument } from "../src/core/validate";
import { validateTokenRefs } from "../src/core/validate-tokens";
import { danglingAssetRefs } from "../src/core/dsl/asset-usage";
import { getLoadFailure, loadInitialDocument } from "../src/core/data-bridge";
import { readOnlyCopyName, saveAsCopyName } from "../src/core/persistence/writeback";
import { createAssetStore } from "../src/core/persistence/assets";
import type { KVBackend } from "../src/core/persistence/backend";

function baseDoc(elements: DesignDocument["canvas"] extends never ? never : any[] = []): DesignDocument {
  const canvas = { width: 800, height: 600, unit: "px" as const, background: { type: "solid" as const, color: "#ffffff" } };
  return {
    id: "doc_1",
    docId: "doc_1",
    version: LATEST_DOCUMENT_VERSION,
    name: "Test",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    canvas,
    pages: [{ id: "p1", name: "Page 1", canvas, children: elements }],
    activePageId: "p1"
  };
}

describe("core-ops boundary cases", () => {
  it("rejects patch and replace when targetId is missing", () => {
    const doc = baseDoc([{ id: "r1", type: "rect", x: 0, y: 0, width: 10, height: 10 }]);
    const patchRes = runOps(doc, [{ op: "patch", props: { x: 20 } }]);
    expect(patchRes.outcomes[0].ok).toBe(false);
    expect(patchRes.changed).toBe(false);

    const replaceRes = runOps(doc, [{ op: "replace", element: { type: "rect", x: 0, y: 0, width: 5, height: 5 } }]);
    expect(replaceRes.outcomes[0].ok).toBe(false);
    expect(replaceRes.changed).toBe(false);
  });

  it("reports changed=true on mixed remove when stored elements are deleted alongside unreachable derived ids", () => {
    const comp: ComponentElement = {
      id: "comp_1",
      type: "component",
      x: 0,
      y: 0,
      width: 100,
      height: 50,
      children: [{ id: "c_child", type: "rect", x: 0, y: 0, width: 20, height: 20 }]
    };
    const inst: InstanceElement = {
      id: "inst_1",
      type: "instance",
      componentId: "comp_1",
      x: 150,
      y: 0,
      width: 100,
      height: 50
    };
    const doc = baseDoc([comp, inst, { id: "r1", type: "rect", x: 0, y: 100, width: 10, height: 10 }]);

    const onlyUnreachable = runOps(doc, [{ op: "remove", targetIds: ["inst_1_c_child"] }]);
    expect(onlyUnreachable.outcomes[0].ok).toBe(false);
    expect(onlyUnreachable.changed).toBe(false);

    const mixed = runOps(doc, [{ op: "remove", targetIds: ["r1", "inst_1_c_child"] }]);
    expect(mixed.outcomes[0].ok).toBe(false);
    expect(mixed.changed).toBe(true);
    expect(mixed.doc.pages![0].children.some((e) => e.id === "r1")).toBe(false);
  });
});

describe("figma-styles and figma-node boundaries", () => {
  it("reads Record<string, FigmaStyle> payloads and maps effect radius variable to blur", () => {
    const tokens = createFigmaTokens(
      [{ id: "v_blur", name: "blur/lg", resolvedType: "FLOAT", variableCollectionId: "col1", valuesByMode: { m1: 16 } }],
      [{ id: "col1", name: "C", modes: [{ modeId: "m1", name: "Default" }] }]
    );
    const styles = createFigmaStyles(
      {
        "S:eff": {
          id: "S:eff",
          name: "shadow/card",
          styleType: "EFFECT",
          effects: [
            {
              type: "DROP_SHADOW",
              visible: true,
              radius: 16,
              offset: { x: 0, y: 4 },
              color: { r: 0, g: 0, b: 0, a: 0.2 },
              boundVariables: { radius: { id: "v_blur" } }
            }
          ]
        }
      },
      tokens
    );
    const styleId = styles.link("S:eff");
    expect(styleId).toBeTruthy();
    expect(styles.styles).toHaveLength(1);
    const effect = (styles.styles[0] as any).effects[0];
    expect(effect.tokenBindings).toEqual({ blur: tokens.token("v_blur") });
  });

  it("deduplicates colliding element IDs during node mapping", () => {
    const state: NodeWalkState = {
      measured: new Map(),
      gaps: [],
      imageRefs: [],
      elementCount: 0,
      maxElements: 100,
      usedIds: new Set()
    };
    const n1 = mapFigmaNode(
      { id: "1:2", name: "Box A", type: "RECTANGLE", absoluteBoundingBox: { x: 0, y: 0, width: 10, height: 10 } },
      0,
      0,
      state
    );
    const n2 = mapFigmaNode(
      { id: "1_2", name: "Box B", type: "RECTANGLE", absoluteBoundingBox: { x: 20, y: 0, width: 10, height: 10 } },
      0,
      0,
      state
    );
    expect(n1?.id).toBe("1_2");
    expect(n2?.id).toBe("1_2_2");
  });
});

describe("prototype variant override remapping and interaction fallback", () => {
  it("remaps root and nested-instance slash override paths across variant switch", () => {
    const compSet = {
      id: "set_1",
      type: "componentSet" as const,
      name: "Card",
      x: 0,
      y: 0,
      width: 400,
      height: 100,
      variantProperties: ["State"],
      children: [
        {
          id: "m_a",
          type: "component" as const,
          setId: "set_1",
          name: "State=Off",
          variantProperties: { State: "Off" },
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          children: [{ id: "sub_a", type: "instance" as const, componentId: "icon_1", name: "Icon", x: 0, y: 0, width: 16, height: 16 }]
        },
        {
          id: "m_b",
          type: "component" as const,
          setId: "set_1",
          name: "State=On",
          variantProperties: { State: "On" },
          x: 120,
          y: 0,
          width: 100,
          height: 50,
          children: [{ id: "sub_b", type: "instance" as const, componentId: "icon_1", name: "Icon", x: 0, y: 0, width: 16, height: 16 }]
        }
      ]
    };
    const inst: InstanceElement = {
      id: "card_inst",
      type: "instance",
      componentId: "m_a",
      x: 0,
      y: 120,
      width: 100,
      height: 50,
      overrides: [
        { targetId: "m_a", property: "visible", value: false },
        { targetId: "sub_a/glyph", property: "visible", value: false }
      ]
    };
    const doc = baseDoc([compSet, inst]);
    const [updatedInst] = applyInstanceVariants([inst], { card_inst: "m_b" }, doc) as [InstanceElement];
    expect(updatedInst.overrides).toEqual([
      { targetId: "m_b", property: "visible", value: false },
      { targetId: "sub_b/glyph", property: "visible", value: false }
    ]);
  });

  it("falls back to later interactions when a terminal action fails at runtime", () => {
    const calls: string[] = [];
    const ok = runInteractions(
      [
        { trigger: "click", action: "navigate", frame: "missing_frame" },
        { trigger: "click", action: "url", url: "https://example.com" }
      ],
      "click",
      {
        navigate: (frame) => {
          calls.push(`nav:${frame}`);
          return false;
        },
        openUrl: (url) => {
          calls.push(`url:${url}`);
          return true;
        }
      }
    );
    expect(ok).toBe(true);
    expect(calls).toEqual(["nav:missing_frame", "url:https://example.com"]);
  });
});

describe("validation and dangling refs", () => {
  it("ignores contrast checks over covering liquid-glass siblings and detects state/override refs + page.canvas cycles", () => {
    const doc = baseDoc([
      {
        id: "glass",
        type: "rect",
        x: 0,
        y: 0,
        width: 120,
        height: 40,
        fills: [{ type: "solid", color: "#ffffff" }],
        effects: [{ type: "liquid-glass", depth: 10, frost: 8, enabled: true }]
      },
      { id: "t1", type: "text", x: 10, y: 10, width: 80, height: 20, content: "Hi", fills: [{ type: "solid", color: "#ffffff" }] }
    ]);
    const contrastWarnings = validateDocument(doc).filter((d) => d.message.toLowerCase().includes("contrast"));
    expect(contrastWarnings).toHaveLength(0);

    const tokenDoc = baseDoc([
      {
        id: "box",
        type: "rect",
        x: 0,
        y: 0,
        width: 50,
        height: 50,
        hover: { fills: [{ type: "solid", color: "#000000", tokenId: "tok_missing_hover" }] },
        pressed: { fillStyleId: "style_missing_pressed" }
      },
      {
        id: "inst",
        type: "instance",
        componentId: "comp_x",
        x: 60,
        y: 0,
        width: 50,
        height: 50,
        overrides: [{ targetId: "child", property: "tokenBindings", value: { opacity: "tok_missing_ov" } }]
      }
    ]);
    const tokenDiags = validateTokenRefs(tokenDoc).map((d) => d.message).join("\n");
    expect(tokenDiags).toContain("tok_missing_hover");
    expect(tokenDiags).toContain("style_missing_pressed");
    expect(tokenDiags).toContain("tok_missing_ov");

    const assetDoc = baseDoc([]);
    (assetDoc.pages![0].canvas as any).background = { type: "image", assetId: "missing_bg_asset" };
    const cyclic: any = { id: "c1", type: "rect", x: 0, y: 0, width: 10, height: 10 };
    cyclic.self = cyclic;
    assetDoc.pages![0].children.push(cyclic);
    const dangling = danglingAssetRefs(assetDoc);
    expect(dangling.some((d) => d.assetId === "missing_bg_asset" && d.elementId === "p1")).toBe(true);
  });
});

describe("persistence and data-bridge resets", () => {
  it("resets loadFailure when loadInitialDocument succeeds after a prior parse failure", () => {
    let text = "{invalid json";
    vi.stubGlobal("document", {
      getElementById: (id: string) => (id === "design-doc" ? { textContent: text } : null)
    });
    try {
      loadInitialDocument();
      expect(getLoadFailure()).toBeTruthy();

      text = JSON.stringify(baseDoc([]));
      loadInitialDocument();
      expect(getLoadFailure()).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("appends copy suffix to non-html filenames and compares credit in AssetStore", async () => {
    expect(saveAsCopyName("design.json")).toBe("design.json-copy.fish.html");
    expect(saveAsCopyName("design")).toBe("design-copy.fish.html");
    expect(readOnlyCopyName("design.json")).toBe("design.json-read-only.fish.html");

    const storeMap = new Map<string, any>();
    const backend: KVBackend = {
      async put(_store, value: any) { storeMap.set(value.key, value); },
      async get(_store, key) { return storeMap.get(key); },
      async getAll() { return [...storeMap.values()]; },
      async delete(_store, key) { storeMap.delete(key); },
      async clearStore() { storeMap.clear(); }
    };
    const assets = createAssetStore(backend);
    const h1 = await assets.put({
      id: "a1",
      name: "photo",
      uri: "data:image/png;base64,AA==",
      width: 10,
      height: 10,
      credit: { name: "Alice", url: "https://example.com/a" }
    });
    const h2 = await assets.put({
      id: "a1",
      name: "photo",
      uri: "data:image/png;base64,AA==",
      width: 10,
      height: 10,
      credit: { name: "Bob", url: "https://example.com/b" }
    });
    expect(h2).toBe(h1);
    expect(storeMap.get(h1)?.ref.credit?.name).toBe("Bob");
  });
});
