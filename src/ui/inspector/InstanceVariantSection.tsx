import { t } from "../../i18n";
import { Select } from "../Select";
import { Switch } from "../Switch";
import { ROW_SPREAD_GAP_CLASS } from "../row-style";

export interface VariantPropertyRow {
  property: string;
  value: string;
  options: string[];
  holes?: string[];
}

const BOOLEAN_PAIRS: ReadonlyArray<readonly [truthy: string, falsy: string]> = [
  ["true", "false"],
  ["yes", "no"],
  ["on", "off"]
];

export function parseBooleanPair(options: string[]): { truthy: string; falsy: string } | null {
  if (options.length !== 2) return null;
  const byCase = new Map(options.map((option) => [option.toLowerCase(), option]));
  for (const [truthy, falsy] of BOOLEAN_PAIRS) {
    const on = byCase.get(truthy);
    const off = byCase.get(falsy);
    if (on !== undefined && off !== undefined) return { truthy: on, falsy: off };
  }
  return null;
}

export function InstanceVariantSection({
  variantRows,
  onSetVariant
}: {
  variantRows: VariantPropertyRow[];
  onSetVariant: (property: string, value: string) => void;
}) {
  if (variantRows.length === 0) return null;

  return (
    <div className="space-y-1.5 pt-1" data-instance-variant-properties="true">
      {variantRows.map((row) => {
        const pair = parseBooleanPair(row.options);
        const holes = row.holes ?? [];
        return (
          <div
            key={row.property}
            className={ROW_SPREAD_GAP_CLASS}
            data-instance-variant={row.property}
          >
            <span className="text-meta text-ink-dim w-24 truncate" title={row.property}>
              {row.property}
            </span>
            <div className="flex-1 min-w-0 flex justify-end">
              {pair ? (
                <Switch
                  checked={row.value === pair.truthy}
                  onChange={(on) => onSetVariant(row.property, on ? pair.truthy : pair.falsy)}
                  title={row.property}
                  data-variant-switch={row.property}
                />
              ) : (
                <Select
                  value={row.value}
                  onChange={(v) => onSetVariant(row.property, v)}
                  className="w-full"
                >
                  {}
                  {row.options.map((v) => (
                    <option key={v} value={v}>
                      {holes.includes(v) ? t("component.variantOptionMissing", { value: v }) : v}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
