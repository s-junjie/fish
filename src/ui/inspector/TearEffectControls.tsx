import type { ComponentChildren } from "preact";
import type { EdgeInsets, EdgeProfile, EdgeSide, TearEffect, TearForm } from "../../core/dsl/types";
import { EDGE_PROFILES, EDGE_SIDES, TEAR_FORMS } from "../../core/dsl/schema-enums";
import { tearWithProfile } from "../../core/dsl/normalize/tear";
import { holeInsetsOf } from "../../core/geometry/edge-hole";
import { SegmentedControl } from "../SegmentedControl";
import { Select } from "../Select";
import { ScrubInput } from "../ScrubInput";
import {
  Dices,
  Link2,
  Unlink,
  ArrowUp,
  ArrowRight,
  ArrowDown,
  ArrowLeft,
  ArrowUpFromLine,
  ArrowRightFromLine,
  ArrowDownFromLine,
  ArrowLeftFromLine
} from "lucide-react";
import { t } from "../../i18n";

const FORMS = TEAR_FORMS;

const SIDE_ICON: Record<EdgeSide, ComponentChildren> = {
  top: <ArrowDownFromLine size={13} strokeWidth={1.75} />,
  right: <ArrowLeftFromLine size={13} strokeWidth={1.75} />,
  bottom: <ArrowUpFromLine size={13} strokeWidth={1.75} />,
  left: <ArrowRightFromLine size={13} strokeWidth={1.75} />
};

const INSET_ICON: Record<EdgeSide, ComponentChildren> = {
  top: <ArrowDown size={11} strokeWidth={1.75} />,
  right: <ArrowLeft size={11} strokeWidth={1.75} />,
  bottom: <ArrowUp size={11} strokeWidth={1.75} />,
  left: <ArrowRight size={11} strokeWidth={1.75} />
};

function tearWithForm(ef: TearEffect, form: TearForm): TearEffect {
  const { form: _form, ...rest } = ef;
  if (form === "edge") return { ...rest, side: ef.side ?? "right" };
  return { ...rest, form };
}

const EDGE_ENDS: Record<EdgeSide, [EdgeSide, EdgeSide]> = {
  top: ["left", "right"],
  bottom: ["left", "right"],
  right: ["top", "bottom"],
  left: ["top", "bottom"]
};

function atToPct(at: number, side: EdgeSide): number {
  const along = side === "right" || side === "bottom" ? 1 - at : at;
  return Math.round(along * 100);
}

function pctToAt(pct: number, side: EdgeSide): number {
  const frac = Math.min(100, Math.max(0, Math.round(pct))) / 100;
  return side === "right" || side === "bottom" ? 1 - frac : frac;
}

function SplitToggle({ pressed, title, onToggle }: { pressed: boolean; title: string; onToggle: () => void }) {
  const Icon = pressed ? Unlink : Link2;
  return (
    <button
      type="button"
      aria-pressed={pressed}
      title={title}
      aria-label={title}
      onClick={onToggle}
      className={`shrink-0 h-[25px] w-[25px] flex items-center justify-center rounded-swatch transition-colors ${
        pressed ? "bg-brand-wash text-brand-strong" : "bg-field ring-1 ring-inset ring-rule text-ink-dim"
      }`}
    >
      <Icon size={13} strokeWidth={1.75} />
    </button>
  );
}

export interface EdgeEffectControlsProps {
  effect: TearEffect;
  box?: { w: number; h: number };
  onChange: (next: TearEffect, commit?: boolean) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

export function TearEffectControls({ effect, box, onChange, onDragStart, onDragEnd }: EdgeEffectControlsProps) {
  const form = effect.form ?? "edge";
  const loop = form !== "edge";
  const insets: EdgeInsets = box ? holeInsetsOf(effect, box.w, box.h) : [0, 0, 0, 0];
  const splitInset = Array.isArray(effect.inset);
  const side = effect.side ?? "right";

  const setInsetSlot = (slot: number, v: number) => {
    const next = insets.slice() as EdgeInsets;
    next[slot] = Math.max(0, Math.round(v));
    onChange({ ...effect, inset: next });
  };

  const toggleInsetSplit = () =>
    onChange({ ...effect, inset: splitInset ? Math.min(...insets) : ([...insets] as EdgeInsets) }, true);

  const atPair = Array.isArray(effect.at) ? effect.at : null;
  const atOne = typeof effect.at === "number" ? effect.at : undefined;
  const defaultAt = side === "right" || side === "bottom" ? 1 : 0;
  const [endA, endB] = EDGE_ENDS[side];

  return (
    <div className="space-y-2.5" data-tear-controls="1">
      <SegmentedControl<TearForm>
        className="w-full"
        value={form}
        rowProps={{ "data-tear-form": "1" }}
        items={FORMS.map((f) => ({
          value: f,
          label: t(`tear.form.${f}`),
          title: t(`tear.formHint.${f}`),
          grow: true
        }))}
        onChange={(next) => onChange(tearWithForm(effect, next), true)}
      />

      <Select
        className="w-full"
        value={effect.profile}
        title={t("tear.profileHint")}
        onChange={(profile) => onChange(tearWithProfile(effect, profile as EdgeProfile), true)}
      >
        {EDGE_PROFILES.map((profile) => (
          <option key={profile} value={profile}>
            {t(`tear.profile.${profile}`)}
          </option>
        ))}
      </Select>

      {!loop && (
        <SegmentedControl<EdgeSide>
          className="w-full"
          value={side}
          items={EDGE_SIDES.map((s) => ({
            value: s,
            icon: SIDE_ICON[s],
            title: t(`tear.sideShort.${s}`),
            grow: true
          }))}
          onChange={(next) => onChange({ ...effect, side: next }, true)}
        />
      )}

      <div className="space-y-1">
        {loop && (
          <div className="flex items-center gap-1">
            <div className="flex-1 min-w-0">
              {splitInset ? (
                <div className="grid grid-cols-4 gap-1">
                  {EDGE_SIDES.map((s, slot) => (
                    <ScrubInput
                      key={s}
                      label={INSET_ICON[s]}
                      title={t(`tear.insetSide.${s}`)}
                      value={Math.round(insets[slot])}
                      min={0}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                      onChange={(v) => setInsetSlot(slot, v)}
                    />
                  ))}
                </div>
              ) : (
                <ScrubInput
                  label={t("tear.inset")}
                  title={t("tear.insetHint")}
                  value={Math.round(insets[0])}
                  min={0}
                  max={100}
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onChange={(v) => onChange({ ...effect, inset: Math.max(0, Math.round(v)) })}
                />
              )}
            </div>
            <SplitToggle
              pressed={splitInset}
              title={splitInset ? t("tear.insetSingle") : t("tear.insetSplit")}
              onToggle={toggleInsetSplit}
            />
          </div>
        )}
        {!loop && (
          <>
            <div className="flex items-center gap-1">
              <div className="flex-1 min-w-0">
                {atPair ? (
                  <div className="grid grid-cols-2 gap-1">
                    <ScrubInput
                      label={t(`tear.sideShort.${endA}`)}
                      title={t("tear.endHint")}
                      value={atToPct(atPair[0], side)}
                      min={0}
                      max={100}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                      onChange={(v) => onChange({ ...effect, at: [pctToAt(v, side), atPair[1]] } as TearEffect)}
                    />
                    <ScrubInput
                      label={t(`tear.sideShort.${endB}`)}
                      title={t("tear.endHint")}
                      value={atToPct(atPair[1], side)}
                      min={0}
                      max={100}
                      onDragStart={onDragStart}
                      onDragEnd={onDragEnd}
                      onChange={(v) => onChange({ ...effect, at: [atPair[0], pctToAt(v, side)] } as TearEffect)}
                    />
                  </div>
                ) : (
                  <ScrubInput
                    label={t("tear.position")}
                    title={t("tear.atHint")}
                    value={atToPct(atOne ?? defaultAt, side)}
                    min={0}
                    max={100}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(v) => {
                      const at = pctToAt(v, side);
                      onChange({ ...effect, ...(at === defaultAt ? { at: undefined } : { at }) } as TearEffect);
                    }}
                  />
                )}
              </div>
              <SplitToggle
                pressed={!!atPair}
                title={atPair ? t("tear.positionSingle") : t("tear.positionEnds")}
                onToggle={() => {
                  if (atPair) {
                    const one = atPair[0];
                    onChange({ ...effect, ...(one === defaultAt ? { at: undefined } : { at: one }) } as TearEffect, true);
                    return;
                  }
                  const one = atOne ?? defaultAt;
                  onChange({ ...effect, at: [one, one] } as TearEffect, true);
                }}
              />
            </div>
          </>
        )}
        <ScrubInput
          label={t("tear.scale")}
          title={t("tear.scaleHint")}
          value={effect.scale}
          min={0}
          max={900}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(scale) => onChange({ ...effect, scale: Math.round(scale) } as TearEffect)}
        />
        {effect.profile === "torn" && (
          <>
            <ScrubInput
              label={t("tear.roughness")}
              title={t("tear.roughnessHint")}
              value={Math.round(effect.roughness * 100)}
              min={0}
              max={100}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onChange({ ...effect, roughness: Math.round(v) / 100 } as TearEffect)}
            />
            <ScrubInput
              label={t("tear.fiber")}
              title={t("tear.fiberHint")}
              value={Math.round(effect.fiber * 100)}
              min={0}
              max={100}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onChange({ ...effect, fiber: Math.round(v) / 100 } as TearEffect)}
            />
          </>
        )}
      </div>

      <div className="flex items-center gap-1">
        <div className="flex-1 min-w-0">
          <ScrubInput
            label={t("tear.seed")}
            title={t("tear.seedHint")}
            value={effect.seed}
            min={0}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(seed) => onChange({ ...effect, seed: Math.max(0, Math.round(seed)) } as TearEffect)}
          />
        </div>
        <button
          type="button"
          className="shrink-0 h-[25px] w-[25px] flex items-center justify-center rounded-swatch bg-field ring-1 ring-inset ring-rule text-ink-dim"
          title={t("tear.reroll")}
          onClick={() =>
            onChange({ ...effect, seed: Math.floor(Math.random() * 0x7fffffff) }, true)
          }
        >
          <Dices size={13} strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}
