import { describe, expect, it, vi } from "vitest";
import { createEmptyDocument } from "../src/core/data-bridge";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { documentToPlainObject } from "../src/core/document-json";
import { OVERRIDABLE_PROPERTIES, OVERRIDABLE_PROPERTY_SPELLINGS } from "../src/core/dsl/constants";
import type { OverridableProperty } from "../src/core/dsl/types";
import { validateDocument } from "../src/core/validate";
import { geometryReport } from "../src/core/geometry-report";
import { buildCheckReport, measureGeometryChecks } from "../src/core/check-report-core";
import { laidOutAllPages } from "../src/core/layout-report";
import { setTextMeasurer } from "../src/core/geometry/text-measure";
import { reportRepairs } from "../src/core/cli/doc-source";
import type { DesignDocument } from "../src/core/dsl/types";

function overrideDoc(property: string, value: unknown = "x") {
  const base = createEmptyDocument();
  return {
    ...base,
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { ...base.canvas },
        children: [
          {
            id: "master",
            type: "component",
            name: "Master",
            x: 0,
            y: 0,
            width: 100,
            height: 100,
            children: [{ id: "slot", type: "frame", name: "Slot", width: 24, height: 24, children: [] }]
          },
          {
            id: "inst",
            type: "instance",
            name: "Inst",
            componentId: "master",
            x: 120,
            y: 0,
            width: 100,
            height: 100,
            overrides: [{ targetId: "slot", property, value }]
          }
        ]
      }
    ]
  } as unknown as DesignDocument;
}

describe("override property spelling round-trip", () => {
  it("preserves every overridable property through serialize and normalize", () => {
    for (const prop of OVERRIDABLE_PROPERTIES) {
      const value = prop === "interactions" ? [] : prop === "opacity" ? 0.5 : "x";
      const first = normalizeDesignDocument(overrideDoc(prop, value) as never);
      expect(first.repairs, prop).toEqual([]);
      const plain = documentToPlainObject(first.document, undefined) as {
        pages: Array<{ children: Array<{ overrides?: Array<{ property: string }> }> }>;
      };
      const written = plain.pages[0].children[1].overrides?.[0]?.property;
      expect(written, prop).toBe(OVERRIDABLE_PROPERTY_SPELLINGS[prop as OverridableProperty]);
      const second = normalizeDesignDocument(plain as never);
      expect(second.repairs, prop).toEqual([]);
      const kept = (second.document as unknown as { pages: Array<{ children: Array<{ overrides?: Array<{ property: string }> }> }> })
        .pages[0].children[1].overrides?.[0]?.property;
      expect(kept, prop).toBe(prop);
    }
  });

  it("accepts legacy kebab spellings including component-id and border-radius", () => {
    const cases: Array<[string, OverridableProperty]> = [
      ["component-id", "componentId"],
      ["border-radius", "borderRadius"],
      ["corner-smoothing", "cornerSmoothing"],
      ["fill-enabled", "fillEnabled"],
      ["asset-id", "assetId"],
      ["token-bindings", "tokenBindings"],
      ["theme-mode", "themeMode"],
      ["number-mode", "numberMode"],
      ["mix-blend-mode", "blendMode"],
      ["visibility", "visible"]
    ];
    for (const [raw, expected] of cases) {
      const res = normalizeDesignDocument(overrideDoc(raw));
      expect(res.repairs, raw).toEqual([]);
      const kept = (res.document as unknown as { pages: Array<{ children: Array<{ overrides?: Array<{ property: string }> }> }> })
        .pages[0].children[1].overrides?.[0]?.property;
      expect(kept, raw).toBe(expected);
    }
  });
});

function twoPageOverflowDoc(activePageId: string): DesignDocument {
  const base = createEmptyDocument();
  const rect = (id: string) => ({ id, type: "rect", width: 100, height: 20, children: [] });
  const normalized = normalizeDesignDocument({
    ...base,
    activePageId,
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { ...base.canvas },
        children: [
          {
            id: "p1box",
            name: "P1 Box",
            type: "frame",
            x: 0,
            y: 0,
            width: 200,
            height: 40,
            display: "flex",
            "flex-direction": "column",
            children: [rect("r1"), rect("r2"), rect("r3")]
          }
        ]
      },
      { id: "page_2", name: "Page 2", canvas: { ...base.canvas }, children: [] }
    ]
  } as never).document as DesignDocument;
  return laidOutAllPages(normalized, normalized).document;
}

describe("geometry check scoping and dedupe", () => {
  it("reports auto-layout overflow once for the active page only", () => {
    const onPage1 = measureGeometryChecks(twoPageOverflowDoc("page_1"));
    expect(onPage1.overflows.filter((f) => f.message.startsWith("Auto-layout"))).toHaveLength(1);
    const onPage2 = measureGeometryChecks(twoPageOverflowDoc("page_2"));
    expect(onPage2.overflows.filter((f) => f.message.startsWith("Auto-layout"))).toHaveLength(0);
  });

  it("deduplicates identical findings in a check report", () => {
    const report = buildCheckReport(
      [
        { source: "geometry", level: "warning", elementId: "box", message: "same" },
        { source: "validate", level: "warning", elementId: "box", message: "same" }
      ],
      [],
      false
    );
    expect(report.findings).toHaveLength(1);
    expect(report.counts.warning).toBe(1);
  });
});

describe("empty master diagnostics", () => {
  it("emits one master-level warning instead of per-instance override warnings", () => {
    const base = createEmptyDocument();
    const doc = normalizeDesignDocument({
      ...base,
      pages: [
        {
          id: "page_1",
          name: "Page 1",
          canvas: { ...base.canvas },
          children: [
            { id: "empty_master", type: "component", name: "Empty Master", x: 0, y: 0, width: 100, height: 100, children: [] },
            {
              id: "i1",
              type: "instance",
              name: "I1",
              componentId: "empty_master",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              overrides: [{ targetId: "label", property: "content", value: "One" }]
            },
            {
              id: "i2",
              type: "instance",
              name: "I2",
              componentId: "empty_master",
              x: 0,
              y: 120,
              width: 100,
              height: 100,
              overrides: [{ targetId: "label", property: "content", value: "Two" }]
            }
          ]
        }
      ]
    } as never).document as DesignDocument;
    const findings = validateDocument(doc);
    const masterWarnings = findings.filter((d) => d.message.includes("has no child nodes"));
    expect(masterWarnings).toHaveLength(1);
    expect(masterWarnings[0].elementId).toBe("empty_master");
    expect(masterWarnings[0].message).toContain("2 instance(s)");
    expect(findings.some((d) => d.message.includes("can never apply"))).toBe(false);
  });
});

function instanceDoc(): DesignDocument {
  const base = createEmptyDocument();
  const doc = {
    ...base,
    pages: [
      {
        id: "page_1",
        name: "Page 1",
        canvas: { ...base.canvas },
        children: [
          {
            id: "inst1",
            name: "Tile Instance",
            type: "instance",
            componentId: "tile",
            x: 20,
            y: 20,
            width: 146,
            height: 98
          }
        ]
      },
      {
        id: "page_c",
        name: "Components",
        canvas: { ...base.canvas },
        children: [
          {
            id: "tile",
            name: "Tile",
            type: "component",
            x: 20,
            y: 20,
            width: 146,
            height: 98,
            display: "flex",
            "flex-direction": "column",
            padding: "13px 15px",
            children: [
              {
                id: "val",
                name: "Value",
                type: "text",
                content: "14 km/h long text clipping test",
                x: 0,
                y: 0,
                fontFamily: "Avenir Next, sans-serif",
                fontSize: 26,
                sizing: { width: "max-content", height: "fit-content" }
              }
            ]
          }
        ]
      }
    ],
    activePageId: "page_1"
  };
  return normalizeDesignDocument(doc as never).document as DesignDocument;
}

describe("component instance checks on consuming pages", () => {
  it("reports overflow inside a master when checking the page that renders the instance", () => {
    const found = geometryReport(instanceDoc()).filter((f) => f.kind === "overflow");
    expect(found).toHaveLength(1);
    expect(found[0].elementId).toBe("inst1_val");
    expect(found[0].message).toContain("overflows");
  });

  it("reports overlapping text inside a master on the instance page", () => {
    const base = createEmptyDocument();
    const doc = normalizeDesignDocument({
      ...base,
      pages: [
        {
          id: "page_1",
          name: "Page 1",
          canvas: { ...base.canvas },
          children: [
            { id: "inst1", name: "Label Pair", type: "instance", componentId: "pair", x: 20, y: 20, width: 120, height: 40 }
          ]
        },
        {
          id: "page_c",
          name: "Components",
          canvas: { ...base.canvas },
          children: [
            {
              id: "pair",
              name: "Pair",
              type: "component",
              x: 0,
              y: 0,
              width: 120,
              height: 40,
              children: [
                { id: "t1", name: "T1", type: "text", content: "ROUND BUTTON", x: 0, y: 0, width: 90, height: 20, sizing: { width: "fixed", height: "fixed" } },
                { id: "t2", name: "T2", type: "text", content: "CONDITION PILL", x: 10, y: 4, width: 90, height: 20, sizing: { width: "fixed", height: "fixed" } }
              ]
            }
          ]
        }
      ],
      activePageId: "page_1"
    } as never).document as DesignDocument;
    const warnings = validateDocument(doc).filter((d) => d.message.includes("visually overlap"));
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].elementId).toBe("inst1_t2");
  });
});

describe("text measurement and repair output", () => {
  it("uses an injected text measurer in validation instead of the 0.6em estimate", () => {
    const base = createEmptyDocument();
    const doc = normalizeDesignDocument({
      ...base,
      pages: [
        {
          id: "page_1",
          name: "Page 1",
          canvas: { ...base.canvas },
          children: [
            {
              id: "label",
              name: "Label",
              type: "text",
              content: "Sunny intervals",
              x: 0,
              y: 0,
              width: 140,
              height: 20,
              style: { fontFamily: "Inter, sans-serif", fontSize: 19 },
              sizing: { width: "fixed", height: "fixed" }
            }
          ]
        }
      ]
    } as never).document as DesignDocument;
    setTextMeasurer((_content, spec) => ({ width: 100, height: spec.lineHeight * 2, lines: 2 }));
    try {
      const findings = validateDocument(doc);
      const height = findings.find((d) => d.message.includes("Text block measures"));
      expect(height).toBeTruthy();
      expect(height!.message).not.toContain("Estimated");
    } finally {
      setTextMeasurer(null);
    }
  });

  it("aggregates repeated info repairs into one line", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const count = reportRepairs(
        [
          { kind: "sizing", path: "/pages/0/children/0/width", severity: "info", message: 'outer "width" "fill" moved into sizing.width = "fill"' },
          { kind: "sizing", path: "/pages/0/children/1/width", severity: "info", message: 'outer "width" "fill" moved into sizing.width = "fill"' },
          { kind: "sizing", path: "/pages/0/children/2/width", severity: "info", message: 'outer "width" "fill" moved into sizing.width = "fill"' }
        ],
        "design.json"
      );
      expect(count).toBe(0);
      const lines = spy.mock.calls.map((args) => String(args[0]));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("(3 repairs)");
    } finally {
      spy.mockRestore();
    }
  });
});
