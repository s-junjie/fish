import { SpacingBand, SpacingKind } from "../../core/geometry/spacing-bands";
import { t } from "../../i18n";
import { CANVAS_CORAL, CANVAS_MARGIN, CANVAS_ON_SELECT, withAlpha } from "./canvas-colors";
import { CANVAS_CHROME_TEXT } from "./canvas-text";


const MIN_THICKNESS = 2.5;

export function SpacingBandView({ band, zoom, kind }: { band: SpacingBand; zoom: number; kind?: SpacingKind }) {
  const floor = MIN_THICKNESS / zoom;
  const w = Math.max(band.width, floor);
  const h = Math.max(band.height, floor);
  const x = band.cx - w / 2;
  const y = band.cy - h / 2;

  const label = band.label;
  const displayLabel =
    kind === "padding"
      ? `${t("stack.padding")} ${label}`
      : kind === "gap"
        ? `${t("stack.gap")} ${label}`
        : label;
  const labelH = 13 / zoom;
  const labelW = (displayLabel.length * 6 + 9) / zoom;
  const strokeW = 1 / zoom;
  const isMargin = band.tone === "margin";
  const accent = isMargin ? CANVAS_MARGIN : CANVAS_CORAL;

  return (
    <g pointerEvents="none">
      <rect
        data-spacing-band={band.tone}
        data-spacing-label-value={label}
        x={x}
        y={y}
        width={w}
        height={h}
        fill={withAlpha(accent, isMargin ? 0.2 : 0.18)}
        stroke={withAlpha(accent, isMargin ? 0.85 : 0.65)}
        strokeWidth={strokeW}
        strokeDasharray={isMargin ? `${4 / zoom} ${3 / zoom}` : undefined}
      />
      <g transform={`translate(${band.cx}, ${band.cy})`}>
        <rect
          x={-labelW / 2}
          y={-labelH / 2}
          width={labelW}
          height={labelH}
          rx={labelH / 2}
          ry={labelH / 2}
          fill={accent}
          stroke={CANVAS_ON_SELECT}
          strokeWidth={strokeW}
        />
        <text
          data-spacing-label={band.tone}
          x={0}
          y={0}
          textAnchor="middle"
          dominantBaseline="middle"
          fontSize={9 / zoom}
          fontFamily={CANVAS_CHROME_TEXT}
          fontWeight={600}
          fill={CANVAS_ON_SELECT}
        >
          {displayLabel}
        </text>
      </g>
    </g>
  );
}