import { t } from "../../i18n";
import { FRAME_PRESETS, FRAME_PRESET_GROUPS, type FramePreset } from "../../core/frame-presets";
import { Section } from "./SectionHeader";

interface FramePresetListProps {
  onCreate: (preset: FramePreset) => void;
}

const PRESETS_BY_GROUP = FRAME_PRESET_GROUPS.map((group) => ({
  group,
  presets: FRAME_PRESETS.filter((p) => p.group === group)
})).filter((g) => g.presets.length);

export function FramePresetList({ onCreate }: FramePresetListProps) {
  return (
    <>
      {PRESETS_BY_GROUP.map(({ group, presets }) => (
        <Section key={group} id={`frame-presets-${group}`} title={t(`frame.presets.group.${group}`)}>
          <div className="-mx-1.5 space-y-0.5">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-frame-preset={preset.id}
                onClick={() => onCreate(preset)}
                className="group flex h-[26px] w-full items-center justify-between gap-2 rounded-ctl px-1.5 text-left transition-colors duration-micro ease-snap hover:bg-raised"
              >
                <span className="min-w-0 truncate text-row text-ink-dim group-hover:text-ink">
                  {t(preset.nameKey)}
                </span>
                <span className="shrink-0 text-meta tabular-nums text-ink-muted">
                  {preset.width} × {preset.height}
                </span>
              </button>
            ))}
          </div>
        </Section>
      ))}
    </>
  );
}
