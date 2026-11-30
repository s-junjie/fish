import { parseColorAlpha } from "../core/geometry/color-utils";
import { t } from "../i18n";
import { Button } from "./Button";
import { ScrubInput, TEXT_FIELD_CLASS } from "./ScrubInput";
import { HexInput } from "./HexInput";
import { Select } from "./Select";
import { Pipette } from "lucide-react";
import { ColorNotation, COLOR_NOTATIONS, applyChannel, notationChannels, notationLabel } from "./color-model";
import { ROW_DENSE_CLASS, ROW_TIGHT_CLASS } from "./row-style";

export function ColorValueFields({
  notation,
  onNotationChange,
  color,
  onHexChange,
  onAlphaChange,
  onGestureStart,
  onGestureEnd,
  onPickFromScreen,
  hexInputAttrs
}: {
  notation: ColorNotation;
  onNotationChange: (next: ColorNotation) => void;
  color: string;
  onHexChange: (hex6: string, alphaPct?: number, discrete?: boolean) => void;
  onAlphaChange: (pct: number) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  onPickFromScreen?: () => void;
  hexInputAttrs?: Record<string, string>;
}) {
  const parsed = parseColorAlpha(color);
  const channels = notationChannels(notation, parsed.hex6);

  return (
    <div className="space-y-1.5">
      <div className={ROW_TIGHT_CLASS}>
        {}
        <Select
          className="flex-1 min-w-0"
          data-color-notation="1"
          value={notation}
          onChange={(next) => onNotationChange(next as ColorNotation)}
          title={t("colorNotation.label")}
        >
          {COLOR_NOTATIONS.map((n) => (
            <option key={n} value={n} data-notation={n}>
              {notationLabel(n)}
            </option>
          ))}
        </Select>
        <div className="w-[68px] shrink-0">
          <ScrubInput
            label="%"
            value={Math.round(parsed.alphaPct)}
            min={0}
            max={100}
            onChange={onAlphaChange}
            onDragStart={onGestureStart}
            onDragEnd={onGestureEnd}
          />
        </div>
        {onPickFromScreen && (
          <Button size="icon" type="button" onClick={onPickFromScreen} title={t("paint.eyedropper")}>
            <Pipette size={12} />
          </Button>
        )}
      </div>

      {notation === "hex" ? (
        <HexInput
          {...hexInputAttrs}
          value={parsed.hex6}
          onChange={onHexChange}
          className={`${TEXT_FIELD_CLASS} uppercase tabular-nums text-left`}
        />
      ) : (
        <div className={ROW_DENSE_CLASS}>
          {channels.map((channel, i) => (
            <ScrubInput
              key={channel.key}
              label={channel.key}
              value={channel.value}
              min={channel.min}
              max={channel.max}
              onChange={(next) => onHexChange(applyChannel(notation, parsed.hex6, i, next), undefined, false)}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              className="flex-1 min-w-0"
            />
          ))}
        </div>
      )}
    </div>
  );
}