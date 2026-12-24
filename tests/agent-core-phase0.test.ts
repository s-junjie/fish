import { describe, it, expect, beforeEach } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import type { DesignDocument } from "../src/core/dsl/types";
import "../src/core/plugins/install-host-bridge";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { inspectElement } from "../src/plugins/_shared/agent-core/inspect";
import { queryNodes } from "../src/plugins/_shared/agent-core/query";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { buildSceneBrief } from "../src/plugins/_shared/agent-core/brief";
import { diffDocuments } from "../src/plugins/_shared/agent-core/diff";
import {
  activePluginId,
  agentPanelOpen,
  agentPendingHandoff,
  agentPlacement,
  closeAgentPanel,
  closePluginPanel,
  consumeAgentHandoff,
  openAgentPanel,
  openPluginPanel,
  toggleAgentPlacement
} from "../src/ui/plugins/plugin-runtime";

function sampleDoc(): DesignDocument {
  const doc = createEmptyDocument();
  doc.name = "Phase0";
  doc.tokens = [
    {
      id: "tok_brand",
      name: "brand",
      type: "color",
      value: "#E8A33D"
    }
  ];
  doc.pages[0].children = [
    {
      id: "card1",
      type: "frame",
      name: "Pricing Card",
      x: 0,
      y: 0,
      width: 320,
      height: 200,
      fills: [{ type: "solid", color: "#181818" }],
      children: [
        {
          id: "t1",
          type: "text",
          name: "Heading",
          x: 16,
          y: 16,
          width: 200,
          height: 24,
          content: "Pro Plan",
          style: { fontFamily: "Inter, sans-serif", fontSize: 18, fontWeight: 600 },
          fills: [{ type: "solid", color: "#ECF3F8" }]
        },
        {
          id: "t2",
          type: "text",
          name: "Price",
          x: 16,
          y: 48,
          width: 200,
          height: 24,
          content: "$29 / mo",
          style: { fontFamily: "Inter, sans-serif", fontSize: 14, fontWeight: 400 },
          fills: [{ type: "solid", color: "#E8A33D", tokenId: "tok_brand" }]
        }
      ]
    }
  ];
  return doc;
}

describe("Phase 0 shared agent-core", () => {
  it("queries nodes by type, name, fill, token, fontSize, and textContains", () => {
    const doc = sampleDoc();
    expect(queryNodes(doc, { type: "text" }).map((n) => n.id)).toEqual(["t1", "t2"]);
    expect(queryNodes(doc, { name: "/^pri/i" }).map((n) => n.id)).toEqual(["card1", "t2"]);
    expect(queryNodes(doc, { parentId: "card1", tokenId: "$brand" }).map((n) => n.id)).toEqual(["t2"]);
    expect(queryNodes(doc, { fontSize: { min: 16 } }).map((n) => n.id)).toEqual(["t1"]);
    expect(queryNodes(doc, { textContains: "pro" }).map((n) => n.id)).toEqual(["t1"]);
  });

  it("executes batch-patch via query and rolls back atomically on failure", () => {
    const doc = sampleDoc();
    const res = applyOps(doc, [
      {
        op: "batch-patch",
        query: { type: "text", parentId: "card1" },
        props: { color: "#FFFFFF" }
      }
    ]);
    expect(res.outcomes[0].ok).toBe(true);
    expect(queryNodes(res.doc, { fill: "#FFFFFF" }).map((n) => n.id)).toEqual(["t1", "t2"]);

    const bad = applyOps(doc, [
      {
        op: "batch-patch",
        query: { type: "text", parentId: "card1" },
        props: { notARealFishProp: 123 }
      }
    ]);
    expect(bad.outcomes[0].ok).toBe(false);
    expect(bad.doc).toBe(doc);
  });

  it("looks up schema properties, enums, and snippets without fish.schema.json", () => {
    const res = lookupSchema("blend");
    expect(res.enums.blendModes).toContain("multiply");
    expect(res.properties.some((p) => p.key === "blendMode")).toBe(true);
    const batchRes = lookupSchema("batch-patch");
    expect(batchRes.snippets["batch-patch"]).toContain("#title, #subtitle");
  });

  it("builds compact scene brief and computes document diff", () => {
    const doc = sampleDoc();
    const brief = buildSceneBrief(doc, { selectedIds: new Set(["t1"]) });
    expect(brief.outline).toHaveLength(1);
    expect(brief.selection.map((s) => s.id)).toEqual(["t1"]);

    const patched = applyOps(doc, [{ op: "patch", targetId: "t1", props: { content: "Team Plan" } }]).doc;
    const diff = diffDocuments(doc, patched);
    expect(diff.elements.modified.map((m) => m.id)).toEqual(["t1"]);
  });

  it("inspects components defined on another page and queries children inside component instances", () => {
    const doc = createEmptyDocument();
    doc.pages = [
      {
        id: "page_main",
        name: "Light",
        canvas: { width: 1200, height: 800, background: { type: "solid", color: "#ffffff" }, unit: "px" },
        children: [
          {
            id: "inst_chip",
            type: "instance",
            name: "Filter Chip Instance",
            x: 20,
            y: 20,
            width: 80,
            height: 36,
            componentId: "cmp_chip"
          } as never
        ]
      },
      {
        id: "page_components",
        name: "Components",
        canvas: { width: 1200, height: 800, background: { type: "solid", color: "#ffffff" }, unit: "px" },
        children: [
          {
            id: "cmp_chip",
            type: "component",
            name: "Chip",
            x: 40,
            y: 40,
            width: 80,
            height: 36,
            children: [
              { id: "chip_label", type: "text", name: "Label", x: 10, y: 8, width: 40, height: 20, content: "All" }
            ]
          } as never
        ]
      }
    ];
    doc.activePageId = "page_main";

    const masterInspected = inspectElement(doc, "cmp_chip");
    expect(masterInspected).not.toBeNull();
    expect(masterInspected?.page).toBe("Components");
    expect(masterInspected?.box.rendered).toBe(false);

    const hits = queryNodes(doc, { parentId: "inst_chip" });
    expect(hits.map((h) => h.id)).toEqual(["inst_chip_chip_label"]);
  });
});

describe("Phase 0 dual-slot plugin runtime", () => {
  beforeEach(() => {
    closePluginPanel();
    closeAgentPanel();
  });

  it("keeps floating plugin slot and agent slot independent", () => {
    openPluginPanel("fish.icons");
    openAgentPanel({ id: 7, kind: "prompt", prompt: "Make it amber", targetIds: ["t1"] });

    expect(activePluginId.value).toBe("fish.icons");
    expect(agentPanelOpen.value).toBe(true);
    expect(agentPlacement.value).toBe("floating");
    expect(agentPendingHandoff.value?.prompt).toBe("Make it amber");

    toggleAgentPlacement();
    expect(agentPlacement.value).toBe("dock-right");
    expect(activePluginId.value).toBe("fish.icons");

    toggleAgentPlacement();
    expect(agentPlacement.value).toBe("floating");

    consumeAgentHandoff(7);
    expect(agentPendingHandoff.value).toBeNull();

    closePluginPanel();
    expect(activePluginId.value).toBeNull();
    expect(agentPanelOpen.value).toBe(true);
  });

  it("routes fish.agent opened via ResourcesPopover to the agent slot", () => {
    openPluginPanel("fish.agent");
    expect(activePluginId.value).toBeNull();
    expect(agentPanelOpen.value).toBe(true);
  });
});
