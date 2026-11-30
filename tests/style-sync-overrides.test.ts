import { describe, expect, it } from "vitest";
import { syncDualStorage } from "../src/core/interactions/style-sync";
import { styleMap, tokenMap } from "../src/core/interactions/style-tables";
import { resolveInstanceChildren } from "../src/core/interactions/instance-resolve";
import type {
  ComponentElement,
  DesignStyle,
  DesignToken,
  InstanceElement,
  RectElement
} from "../src/core/dsl/types";

describe("style/token sync and instance override fixes", () => {
  const accentToken: DesignToken = {
    id: "tok_accent",
    name: "accent",
    type: "color",
    value: "#111111",
    modes: { dark: "#eeeeee" }
  };
  const blurToken: DesignToken = {
    id: "tok_blur",
    name: "blur",
    type: "number",
    value: 4,
    modes: { dark: 16 }
  };

  it("updates both stroke.color and stroke.paint.color for elements, state patches, and overrides", () => {
    const el: RectElement = {
      id: "r1",
      type: "rect",
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      strokes: [
        {
          color: "#111111",
          width: 2,
          tokenId: "tok_accent",
          paint: { type: "solid", color: "#111111", tokenId: "tok_accent" }
        }
      ],
      hover: {
        strokes: [
          {
            color: "#111111",
            width: 2,
            tokenId: "tok_accent",
            paint: { type: "solid", color: "#111111", tokenId: "tok_accent" }
          }
        ],
        effects: [
          {
            type: "drop-shadow",
            color: "#111111",
            offset: { x: 0, y: 2 },
            blur: 4,
            tokenId: "tok_accent",
            tokenBindings: { blur: "tok_blur" }
          }
        ]
      },
      pressed: {
        effects: [
          {
            type: "layer-blur",
            blur: 4,
            tokenBindings: { blur: "tok_blur" }
          }
        ]
      }
    };

    const synced = syncDualStorage(
      el,
      { tokens: [accentToken, blurToken], styles: [] },
      "dark",
      "dark"
    ) as RectElement;

    expect(synced.strokes?.[0].color).toBe("#eeeeee");
    expect((synced.strokes?.[0].paint as { color?: string })?.color).toBe("#eeeeee");
    expect(synced.hover?.strokes?.[0].color).toBe("#eeeeee");
    expect((synced.hover?.strokes?.[0].paint as { color?: string })?.color).toBe("#eeeeee");
    expect((synced.hover?.effects?.[0] as { color?: string; blur?: number })?.color).toBe("#eeeeee");
    expect((synced.hover?.effects?.[0] as { blur?: number })?.blur).toBe(16);
    expect((synced.pressed?.effects?.[0] as { blur?: number })?.blur).toBe(16);
  });

  it("does not overwrite fillStyleId updates with stale fills overrides on instances", () => {
    const style: DesignStyle = {
      id: "st_fill",
      name: "Brand",
      styleType: "paint",
      paints: [{ type: "solid", color: "#00ff00", tokenId: "tok_accent" }]
    };
    const inst: InstanceElement = {
      id: "inst_1",
      type: "instance",
      componentId: "comp_1",
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      overrides: [
        { targetId: "child_1", property: "fillStyleId", value: "st_fill" },
        {
          targetId: "child_1",
          property: "fills",
          value: [{ type: "solid", color: "#111111", tokenId: "tok_accent" }]
        },
        {
          targetId: "child_1",
          property: "strokes",
          value: [
            {
              color: "#111111",
              width: 1,
              tokenId: "tok_accent",
              paint: { type: "solid", color: "#111111", tokenId: "tok_accent" }
            }
          ]
        }
      ]
    };

    const synced = syncDualStorage(
      inst,
      { tokens: [accentToken], styles: [style] },
      "dark"
    ) as InstanceElement;

    const fillsOv = synced.overrides?.find((o) => o.property === "fills");
    expect(fillsOv?.value).toEqual([{ type: "solid", color: "#eeeeee", tokenId: "tok_accent" }]);

    const strokesOv = synced.overrides?.find((o) => o.property === "strokes");
    expect((strokesOv?.value as Array<{ color: string; paint: { color: string } }>)[0].color).toBe("#eeeeee");
    expect((strokesOv?.value as Array<{ color: string; paint: { color: string } }>)[0].paint.color).toBe("#eeeeee");
  });

  it("clamps finite opacity overrides to [0, 1] and ignores non-finite values", () => {
    const master: ComponentElement = {
      id: "comp_1",
      type: "component",
      name: "Card",
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      children: [{ id: "box", type: "rect", x: 0, y: 0, width: 50, height: 50, opacity: 0.5 }]
    };
    const resolveOpacity = (opacityOverride: unknown) => {
      const inst: InstanceElement = {
        id: "inst_1",
        type: "instance",
        componentId: "comp_1",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        overrides: [{ targetId: "box", property: "opacity", value: opacityOverride }]
      };
      return resolveInstanceChildren(inst, master)[0]?.opacity;
    };

    expect(resolveOpacity(2.5)).toBe(1);
    expect(resolveOpacity(-0.4)).toBe(0);
    expect(resolveOpacity(NaN)).toBe(0.5);
    expect(resolveOpacity(Infinity)).toBe(0.5);
  });

  it("preserves element reference identity when syncDualStorage makes no changes", () => {
    const fillStyle: DesignStyle = {
      id: "st_fill",
      name: "Brand",
      styleType: "paint",
      paints: [{ type: "solid", color: "#111111", tokenId: "tok_accent" }]
    };
    const strokeStyle: DesignStyle = {
      id: "st_stroke",
      name: "Border",
      styleType: "stroke",
      strokes: [{ color: "#111111", width: 2, tokenId: "tok_accent", paint: { type: "solid", color: "#111111", tokenId: "tok_accent" } }]
    };
    const effectStyle: DesignStyle = {
      id: "st_fx",
      name: "Glow",
      styleType: "effect",
      effects: [{ type: "layer-blur", blur: 4, tokenBindings: { blur: "tok_blur" } }]
    };
    const tables = { tokens: [accentToken, blurToken], styles: [fillStyle, strokeStyle, effectStyle] };
    const rect: RectElement = {
      id: "r1",
      type: "rect",
      x: 0,
      y: 0,
      width: 40,
      height: 40,
      fillStyleId: "st_fill",
      strokeStyleId: "st_stroke",
      effectStyleId: "st_fx",
      tokenBindings: { borderRadius: "tok_blur" },
      borderRadius: 4,
      hover: { fillStyleId: "st_fill" }
    };
    const first = syncDualStorage(rect, tables, "dark", "dark");
    const second = syncDualStorage(first, tables, "dark", "dark");
    expect(second).toBe(first);
  });

  it("caches tokenMap and styleMap even when duplicate IDs are present", () => {
    const tokens: DesignToken[] = [accentToken, { ...accentToken, value: "#222222" }];
    const styles: DesignStyle[] = [
      { id: "s1", name: "A", styleType: "paint", paints: [] },
      { id: "s1", name: "B", styleType: "paint", paints: [] }
    ];
    expect(tokenMap(tokens)).toBe(tokenMap(tokens));
    expect(styleMap(styles)).toBe(styleMap(styles));
  });
});
