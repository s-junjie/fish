import { describe, expect, it } from "vitest";
import {
  BUILTIN_SHADER_MAP,
  DEFAULT_SHADER_ID,
  SHADER_PRESETS,
  SHADER_SOURCE_MAX_BYTES,
  getShaderDef,
  isBuiltinShaderId
} from "../src/core/shader/presets";
import { buildFragmentSource } from "../src/core/shader/prelude";
import {
  hashShaderSource,
  parseShaderColorRgba,
  resolveShaderParams,
  resolveShaderUniforms,
  shaderCacheKey
} from "../src/core/shader/params";
import { shaderFallbackColor } from "../src/core/shader/fallback";
import { normalizeDesignDocument } from "../src/core/dsl/normalize";
import { validateDocument } from "../src/core/validate";
import { interpolatePaints } from "../src/core/presentation/interpolate-appearance";
import { serializeDocumentToSvgString } from "../src/core/export-svg-serialize";
import { applyOps } from "../src/plugins/_shared/agent-core/ops/apply-ops";
import { lookupSchema } from "../src/plugins/_shared/agent-core/schema-lookup";
import { inspectElement } from "../src/plugins/_shared/agent-core/inspect";
import type { DesignDocument, ShaderDef, ShaderPaint } from "../src/core/dsl/types";

describe("shader core", () => {
  it("exposes 6 valid builtin presets with shade() entry points", () => {
    expect(SHADER_PRESETS).toHaveLength(6);
    expect(isBuiltinShaderId(DEFAULT_SHADER_ID)).toBe(true);
    expect(isBuiltinShaderId("custom-wave")).toBe(false);
    for (const def of SHADER_PRESETS) {
      expect(BUILTIN_SHADER_MAP.get(def.id)).toBe(def);
      expect(def.source).toContain("vec4 shade(");
      const built = buildFragmentSource(def);
      expect(built.source.startsWith("#version 300 es")).toBe(true);
      expect(built.source).toContain("void main()");
      expect(built.userLineOffset).toBeGreaterThan(10);
    }
  });

  it("parses hex, rgb, rgba, and fallback colors", () => {
    expect(parseShaderColorRgba("#FF0000")).toEqual([1, 0, 0, 1]);
    expect(parseShaderColorRgba("#0f0")).toEqual([0, 1, 0, 1]);
    const half = parseShaderColorRgba("#0000FF80");
    expect(half[2]).toBeCloseTo(1, 3);
    expect(half[3]).toBeCloseTo(128 / 255, 3);
    const rgba = parseShaderColorRgba("rgba(255, 128, 0, 0.5)");
    expect(rgba[0]).toBeCloseTo(1, 3);
    expect(rgba[1]).toBeCloseTo(128 / 255, 3);
    expect(rgba[3]).toBeCloseTo(0.5, 3);
  });

  it("resolves and clamps params and builds deterministic cache keys", () => {
    const def = getShaderDef("fish:mesh-gradient")!;
    const params = resolveShaderParams(def, {
      warp: 99,
      colorA: "#112233",
      unknownKey: 42
    });
    expect(params.warp).toBeLessThanOrEqual(2);
    expect(params.colorA).toBe("#112233");
    expect("unknownKey" in params).toBe(false);

    const uniforms = resolveShaderUniforms(def, params);
    expect(uniforms.get("warp")?.kind).toBe("number");
    expect(uniforms.get("colorA")?.kind).toBe("color");

    const paint: ShaderPaint = {
      type: "shader",
      shader: "fish:mesh-gradient",
      params: { colorA: "#112233", warp: 0.5 },
      seed: 7,
      time: 1.25
    };
    const k1 = shaderCacheKey(paint, def, 256, 128, 1.25);
    const k2 = shaderCacheKey(paint, def, 256, 128, 1.25);
    const k3 = shaderCacheKey(paint, def, 256, 128, 2.0);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(shaderFallbackColor(paint)).toBe("#112233");
  });

  it("hashes custom shader sources deterministically", () => {
    const h1 = hashShaderSource("vec4 shade(vec2 uv) { return vec4(uv, 0.0, 1.0); }");
    const h2 = hashShaderSource("vec4 shade(vec2 uv) { return vec4(uv, 0.0, 1.0); }");
    const h3 = hashShaderSource("vec4 shade(vec2 uv) { return vec4(1.0); }");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe("shader DSL normalize, validate, interpolate & SVG export", () => {
  const customDef: ShaderDef = {
    id: "custom-uv",
    name: "Custom UV",
    kind: "fill",
    lang: "glsl",
    source: "vec4 shade(vec2 uv) { return vec4(uv, 0.5, 1.0); }",
    inputs: [
      { name: "tint", label: "Tint", kind: "color", default: "#22C55E" },
      { name: "amount", label: "Amount", kind: "number", default: 0.5, min: 0, max: 1 }
    ]
  };

  it("preserves doc.shaders and shader fills across normalize without mutating GLSL", () => {
    const raw = {
      version: "0.1",
      name: "Shader Test",
      variables: { "--bg": "#000000" },
      shaders: [customDef],
      pages: [
        {
          id: "p1",
          name: "Page 1",
          children: [
            {
              id: "r1",
              type: "rect",
              x: 0,
              y: 0,
              width: 200,
              height: 120,
              fills: [
                {
                  type: "shader",
                  shader: "custom-uv",
                  params: { tint: "#3B82F6", amount: 0.75 },
                  seed: 3,
                  time: 1.5,
                  speed: 0.5
                }
              ]
            }
          ]
        }
      ],
      activePageId: "p1"
    };
    const { document: doc } = normalizeDesignDocument(raw);
    expect(doc.shaders).toHaveLength(1);
    expect(doc.shaders![0].source).toBe(customDef.source);
    const rect = doc.pages[0].children[0] as { fills?: ShaderPaint[] };
    expect(rect.fills?.[0].type).toBe("shader");
    expect(rect.fills?.[0].shader).toBe("custom-uv");
    expect(rect.fills?.[0].seed).toBe(3);
    expect(rect.fills?.[0].speed).toBe(0.5);
  });

  it("reports validation warnings for invalid custom shaders and unknown shader ids", () => {
    const doc: DesignDocument = {
      version: "0.1",
      id: "doc-bad",
      name: "Bad Shaders",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
      shaders: [
        { id: "missing-entry", name: "No Entry", kind: "fill", lang: "glsl", source: "void foo() {}" },
        { id: "too-big", name: "Huge", kind: "fill", lang: "glsl", source: `vec4 shade(vec2 uv) { /* ${"x".repeat(SHADER_SOURCE_MAX_BYTES)} */ return vec4(1.0); }` }
      ],
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
          children: [
            {
              id: "r1",
              type: "rect",
              x: 0,
              y: 0,
              width: 100,
              height: 100,
              fills: [{ type: "shader", shader: "non-existent" }]
            }
          ]
        }
      ],
      activePageId: "p1"
    };
    const issues = validateDocument(doc);
    expect(issues.some((i) => i.message.includes("vec4 shade("))).toBe(true);
    expect(issues.some((i) => i.message.includes("byte limit"))).toBe(true);
    expect(issues.some((i) => i.message.includes('unknown shader "non-existent"'))).toBe(true);
  });

  it("interpolates matching shader fills during Smart Animate", () => {
    const a: ShaderPaint = {
      type: "shader",
      shader: "fish:mesh-gradient",
      params: { warp: 0, colorA: "#000000" },
      time: 0
    };
    const b: ShaderPaint = {
      type: "shader",
      shader: "fish:mesh-gradient",
      params: { warp: 1, colorA: "#FFFFFF" },
      time: 2
    };
    const mid = interpolatePaints([a], [b], 0.5)![0] as ShaderPaint;
    expect(mid.type).toBe("shader");
    expect(mid.shader).toBe("fish:mesh-gradient");
    expect(mid.params?.warp).toBeCloseTo(0.5, 4);
    expect(mid.time).toBeCloseTo(1, 4);
  });

  it("serializes SVG with baked shader image or fallback color", () => {
    const doc: DesignDocument = {
      version: "0.1",
      id: "doc-svg",
      name: "SVG Export",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
      shaders: [customDef],
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
          children: [
            {
              id: "r1",
              type: "rect",
              x: 0,
              y: 0,
              width: 100,
              height: 80,
              fills: [{ type: "shader", shader: "custom-uv" }]
            }
          ]
        }
      ],
      activePageId: "p1"
    };
    const fallbackSvg = serializeDocumentToSvgString(doc);
    expect(fallbackSvg).toContain('fill="#22C55E"');

    const bakedSvg = serializeDocumentToSvgString(doc, undefined, {
      bakedShaders: new Map([["r1:0", "data:image/png;base64,AAAA"]])
    });
    expect(bakedSvg).toContain('href="data:image/png;base64,AAAA"');
    expect(bakedSvg).toContain("clipPath");
  });

  it("supports upsert-shader op, schema_lookup shader guidance, and clean inspect_node paint summaries", () => {
    const doc: DesignDocument = {
      version: "0.1",
      id: "doc-agent",
      name: "Agent Shader",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
      pages: [
        {
          id: "p1",
          name: "Page 1",
          canvas: { unit: "px", background: { type: "solid", color: "#000000" } },
          children: [
            {
              id: "r1",
              type: "rect",
              x: 0,
              y: 0,
              width: 200,
              height: 120,
              fills: [{ type: "shader", shader: "fish:mesh-gradient", speed: 1 }]
            }
          ]
        }
      ],
      activePageId: "p1"
    };

    const rejected = applyOps(doc, [
      { op: "upsert-shader", id: "fish:mesh-gradient", source: "vec4 shade(vec2 uv) { return vec4(1.0); }" }
    ]);
    expect(rejected.outcomes[0].ok).toBe(false);

    const created = applyOps(doc, [
      {
        op: "upsert-shader",
        id: "custom-sun",
        name: "Sunlight",
        source: "vec4 shade(vec2 uv) { return vec4(u_core.rgb, 1.0); }",
        inputs: [{ name: "core", label: "Core", kind: "color", default: "#FFF7D6" }]
      }
    ]);
    expect(created.outcomes[0].ok).toBe(true);
    expect(created.doc.shaders).toHaveLength(1);
    expect(created.doc.shaders?.[0].id).toBe("custom-sun");

    const lookup = lookupSchema("shader glsl");
    expect(lookup.snippets.shader).toContain("@shader");
    expect(lookup.ops?.some((o) => o.name === "upsert-shader")).toBe(true);

    const inspected = inspectElement(doc, "r1");
    expect(inspected?.paints).toContain("fill   shader (fish:mesh-gradient, speed 1)");
  });
});
