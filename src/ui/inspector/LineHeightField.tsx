import { useRef } from "preact/hooks";
import type { LineHeight } from "../../core/dsl/types";
import { resolveDynamicLineHeight } from "../../core/compile";
import { evaluateMathExpression } from "../math-expression";
import { ScrubInput } from "../ScrubInput";
import { t } from "../../i18n";

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface LineHeightFieldProps {
  value?: LineHeight;
  fontSize: number;
  mixed?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onChange: (value: LineHeight | undefined) => void;
  tokenName?: string;
  onDetachToken?: () => void;
  onOpenTokenPicker?: (anchor: HTMLElement) => void;
}

export function LineHeightField({
  value,
  fontSize,
  mixed,
  onDragStart,
  onDragEnd,
  onChange,
  tokenName,
  onDetachToken,
  onOpenTokenPicker
}: LineHeightFieldProps) {
  const percent = typeof value === "number";
  const shown = value === undefined ? undefined : percent ? round2((value as number) * 100) : Number.parseFloat(value as string);
  const typedUnit = useRef<string | null>(null);

  return (
    <ScrubInput
      label="LH"
      value={shown}
      mixed={mixed}
      placeholder={t("typography.lineHeightAuto")}
      defaultVal={Math.round(resolveDynamicLineHeight(fontSize))}
      min={0}
      unit={percent ? "%" : ""}
      tokenName={tokenName}
      onDetachToken={onDetachToken}
      onOpenTokenPicker={onOpenTokenPicker}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      parse={(raw, currentUnit) => {
        const s = raw.trim();
        const suffixed = s.endsWith("%") ? "%" : s.toLowerCase().endsWith("px") ? "px" : null;
        const body = suffixed ? s.slice(0, s.length - suffixed.length) : s;
        const num = evaluateMathExpression(body);
        return num === null ? null : { value: num, unit: suffixed ?? currentUnit };
      }}
      onUnit={(u) => {
        typedUnit.current = u;
      }}
      onChange={(n) => {
        const asPercent = (typedUnit.current ?? (percent ? "%" : "px")) === "%";
        typedUnit.current = null;
        if (n <= 0) {
          onChange(undefined);
          return;
        }
        onChange(asPercent ? round2(n / 100) : (`${round2(n)}px` as LineHeight));
      }}
      trailing={
        percent ? <span className="flex-none pr-[6px] text-meta select-none text-ink-muted">%</span> : undefined
      }
    />
  );
}
