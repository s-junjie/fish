import type { ComponentChildren } from "preact";
import { BaseStyle, ColorToken, DesignStyle, EffectStyle, LayoutGuideStyle, NumberTokenCategory, Paint, PaintStack, PaintStyle, StrokeStyle, TextStyleDefinition } from "../../core/dsl/types";
import type { TokenLookup } from "../../core/dsl/token-value";
import { colorTokenColor } from "../../core/interactions/token-ops";
import { PaintStackSwatch } from "../PaintStackSwatch";
import { CategoryIcon } from "../tokens/CategoryIcon";
import { topPaint } from "../../core/dsl/paint-stack";
import { gradientKindLongLabel, isGradientKind } from "../paint-kind";
import { t } from "../../i18n";
import { Type, Layers2, Columns, Rows, Grid } from "lucide-react";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";

function GlyphTile({ children, className }: { children: ComponentChildren; className: string }) {
  return (
    <div className={`${className} flex shrink-0 items-center justify-center rounded-ctl bg-rule text-ink-dim`}>
      {children}
    </div>
  );
}

export function renderStylePreview(
  style: DesignStyle,
  sizeClass = "w-3.5 h-3.5",
  imageUri?: (paint: Paint) => string | undefined,
  theme?: string
): ComponentChildren {
  if (style.styleType === "paint") {
    const paints = (style as PaintStyle).paints;
    return (
      <PaintStackSwatch
        paints={paints}
        className={sizeClass}
        imageUri={imageUri}
      />
    );
  }
  if (style.styleType === "stroke") {
    const strokeStyle = style as StrokeStyle;
    const top = strokeStyle.strokes?.[0];
    const color = top?.color || (top?.paint?.type === "solid" ? top.paint.color : undefined);
    return (
      <GlyphTile className={sizeClass}>
        <div
          className="w-2.5 h-2.5 rounded-swatch border"
          style={{ borderColor: color || "currentColor", borderWidth: "1.5px" }}
        />
      </GlyphTile>
    );
  }
  if (style.styleType === "layoutGuide") {
    const first = (style as LayoutGuideStyle).guides?.[0];
    const Glyph =
      first?.kind === "grid" ? Grid : first?.kind === "rows" ? Rows : Columns;
    return (
      <GlyphTile className={sizeClass}>
        <Glyph size={11} />
      </GlyphTile>
    );
  }
  return (
    <GlyphTile className={sizeClass}>
      {style.styleType === "text" ? <Type size={11} /> : <Layers2 size={11} />}
    </GlyphTile>
  );
}

export function getStyleSubtitle(style: DesignStyle): string {
  if (style.styleType === "text") {
    const s = (style as TextStyleDefinition).style;
    return `${s.fontFamily || DEFAULT_FONT_FAMILY} · ${s.fontSize || 14}px`;
  }
  if (style.styleType === "paint") {
    const p = topPaint((style as PaintStyle).paints);
    return p && isGradientKind(p.type) ? gradientKindLongLabel(p.type) : (style.description || "");
  }
  if (style.styleType === "stroke") {
    return style.description || t("styles.strokeCount", { n: (style as StrokeStyle).strokes.length });
  }
  if (style.styleType === "effect") {
    return t("styles.effectCount", { n: (style as EffectStyle).effects.length });
  }
  if (style.styleType === "layoutGuide") {
    return style.description || t("styles.guideCount", { n: (style as LayoutGuideStyle).guides.length });
  }
  return (style as BaseStyle).description || "";
}

export function renderColorTokenPreview(
  token: ColorToken,
  theme?: string,
  sizeClass = "w-3.5 h-3.5",
  tokens?: TokenLookup
) {
  const color = colorTokenColor(token, theme, tokens);
  const paints: PaintStack = [{ type: "solid", color }];
  return <PaintStackSwatch paints={paints} className={sizeClass} />;
}

export function renderNumberTokenPreview(category?: NumberTokenCategory) {
  return (
    <div className="w-6 h-6 rounded-swatch bg-inset border border-rule flex items-center justify-center text-ink-dim shrink-0">
      <CategoryIcon category={category} />
    </div>
  );
}
