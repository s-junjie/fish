import type { LetterSpacing, LineHeight, TextDecorationLine, TextStyleDeclaration } from "../../core/dsl/types";
import { DEFAULT_FONT_FAMILY } from "../../core/font-stack";
import { t } from "../../i18n";
import { ScrubInput } from "../ScrubInput";
import { SegmentedControl, ToggleGroup } from "../SegmentedControl";
import { Select } from "../Select";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_SPREAD_GAP_CLASS } from "../row-style";
import { Italic, Underline, Strikethrough, Minus } from "lucide-react";
import { FontFamilyPicker } from "./FontFamilyPicker";
import { LineHeightField } from "./LineHeightField";
import { LetterSpacingField } from "./LetterSpacingField";
import { MIXED_LABEL } from "./mixed";

export type TypographyNumberProp = "fontSize" | "lineHeight" | "letterSpacing";

export type TypographyMixed = Partial<
  Record<"fontFamily" | "fontWeight" | "fontSize" | "lineHeight" | "letterSpacing", boolean>
>;

export type TypographyTokens = Partial<
  Record<TypographyNumberProp, { name?: string; onDetach?: () => void }>
>;

const WEIGHT_OPTIONS: Array<[number, string]> = [
  [300, "weightLight"],
  [400, "weightRegular"],
  [500, "weightMedium"],
  [600, "weightSemiBold"],
  [700, "weightBold"],
  [800, "weightExtraBold"]
];

export function DecorationRow({
  values,
  onToggle
}: {
  values: string[];
  onToggle: (value: string, next: boolean) => void;
}) {
  return (
    <div className={ROW_SPREAD_GAP_CLASS}>
      <span className={`${SUB_LABEL_CLASS} shrink-0`}>{t("typography.decoration")}</span>
      <ToggleGroup<string>
        className="flex-1"
        values={values}
        onToggle={onToggle}
        items={[
          {
            value: "italic",
            icon: <Italic size={11} />,
            title: t("typography.styleItalic"),
            grow: true,
            attrs: { "data-typography-toggle": "italic" }
          },
          {
            value: "underline",
            icon: <Underline size={11} />,
            title: t("typography.decorationUnderline"),
            grow: true,
            attrs: { "data-typography-toggle": "underline" }
          },
          {
            value: "line-through",
            icon: <Strikethrough size={11} />,
            title: t("typography.decorationStrikethrough"),
            grow: true,
            attrs: { "data-typography-toggle": "line-through" }
          }
        ]}
      />
    </div>
  );
}

export function CaseRow({
  value,
  onChange
}: {
  value?: TextStyleDeclaration["textTransform"];
  onChange: (next: TextStyleDeclaration["textTransform"]) => void;
}) {
  return (
    <div className={ROW_SPREAD_GAP_CLASS}>
      <span className={`${SUB_LABEL_CLASS} shrink-0`}>{t("typography.case")}</span>
      <SegmentedControl<string>
        className="flex-1"
        value={value || "none"}
        onChange={(v) => onChange(v === "none" ? undefined : (v as TextStyleDeclaration["textTransform"]))}
        items={[
          { value: "none", icon: <Minus size={11} />, title: t("typography.caseNone"), grow: true },
          { value: "uppercase", label: "AA", title: t("typography.caseUpper"), grow: true },
          { value: "lowercase", label: "aa", title: t("typography.caseLower"), grow: true },
          { value: "capitalize", label: "Aa", title: t("typography.caseTitle"), grow: true }
        ]}
      />
    </div>
  );
}

interface TypographyFieldsProps {
  fontFamily?: string;
  fontWeight?: TextStyleDeclaration["fontWeight"];
  fontSize?: number;
  lineHeight?: LineHeight;
  letterSpacing?: LetterSpacing;
  textTransform?: TextStyleDeclaration["textTransform"];
  mixed?: TypographyMixed;
  tokens?: TypographyTokens;
  onOpenTokenPicker?: (prop: TypographyNumberProp, anchor: HTMLElement) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onChange: (patch: Partial<TextStyleDeclaration>, commit: boolean) => void;
  decoration?: { values: string[]; onToggle: (value: string, next: boolean) => void };
  showCase?: boolean;
}

export function TypographyFields({
  fontFamily,
  fontWeight = 400,
  fontSize,
  lineHeight,
  letterSpacing,
  textTransform,
  mixed = {},
  tokens = {},
  onOpenTokenPicker,
  onDragStart,
  onDragEnd,
  onChange,
  decoration,
  showCase = false
}: TypographyFieldsProps) {
  const picker = (prop: TypographyNumberProp) =>
    onOpenTokenPicker ? (anchor: HTMLElement) => onOpenTokenPicker(prop, anchor) : undefined;

  return (
    <>
      {}
      <div>
        <FontFamilyPicker
          value={fontFamily || DEFAULT_FONT_FAMILY}
          mixed={mixed.fontFamily}
          onChange={(family) => onChange({ fontFamily: family }, true)}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Select
          value={mixed.fontWeight ? "" : fontWeight}
          onChange={(val) => onChange({ fontWeight: Number(val) }, true)}
        >
          {mixed.fontWeight && (
            <option value="" disabled>
              {MIXED_LABEL}
            </option>
          )}
          {WEIGHT_OPTIONS.map(([weight, key]) => (
            <option key={weight} value={weight}>
              {t(`typography.${key}` as any)}
            </option>
          ))}
        </Select>

        <ScrubInput
          label={t("typography.size")}
          value={mixed.fontSize ? undefined : fontSize}
          mixed={mixed.fontSize}
          min={1}
          tokenName={tokens.fontSize?.name}
          onDetachToken={tokens.fontSize?.onDetach}
          onOpenTokenPicker={picker("fontSize")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(size) => onChange({ fontSize: size }, false)}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <LineHeightField
          value={mixed.lineHeight ? undefined : lineHeight}
          fontSize={fontSize || 16}
          mixed={mixed.lineHeight}
          tokenName={tokens.lineHeight?.name}
          onDetachToken={tokens.lineHeight?.onDetach}
          onOpenTokenPicker={picker("lineHeight")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(lh) => onChange({ lineHeight: lh }, false)}
        />
        <LetterSpacingField
          value={mixed.letterSpacing ? undefined : letterSpacing}
          mixed={mixed.letterSpacing}
          tokenName={tokens.letterSpacing?.name}
          onDetachToken={tokens.letterSpacing?.onDetach}
          onOpenTokenPicker={picker("letterSpacing")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(ls) => onChange({ letterSpacing: ls }, false)}
        />
      </div>

      {decoration && <DecorationRow values={decoration.values} onToggle={decoration.onToggle} />}

      {showCase && (
        <CaseRow
          value={textTransform}
          onChange={(next) => onChange({ textTransform: next }, true)}
        />
      )}
    </>
  );
}
