import { useRef } from "preact/hooks";
import type { LetterSpacing } from "../../core/dsl/types";
import { evaluateMathExpression } from "../math-expression";
import { ScrubInput } from "../ScrubInput";

const round2 = (n: number): number => Math.round(n * 100) / 100;

interface LetterSpacingFieldProps {
  value?: LetterSpacing;
  mixed?: boolean;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onChange: (value: LetterSpacing | undefined) => void;
  tokenName?: string;
  onDetachToken?: () => void;
  onOpenTokenPicker?: (anchor: HTMLElement) => void;
}

export function LetterSpacingField({
  value,
  mixed,
  onDragStart,
  onDragEnd,
  onChange,
  tokenName,
  onDetachToken,
  onOpenTokenPicker
}: LetterSpacingFieldProps) {
  const percent = typeof value === "string" && value.endsWith("em");
  const shown =
    value === undefined
      ? 0
      : percent
        ? round2(Number.parseFloat(value as string) * 100)
        : typeof value === "number"
          ? value
          : Number.parseFloat(value);
  const typedUnit = useRef<string | null>(null);

  return (
    <ScrubInput
      label="LS"
      value={shown}
      mixed={mixed}
      min={percent ? -100 : undefined}
      unit={percent ? "%" : ""}
      tokenName={tokenName}
      onDetachToken={onDetachToken}
      onOpenTokenPicker={onOpenTokenPicker}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      parse={(raw) => {
        const s = raw.trim();
        const pct = s.endsWith("%");
        const num = evaluateMathExpression(pct ? s.slice(0, -1) : s);
        return num === null ? null : { value: num, unit: pct ? "%" : "" };
      }}
      onUnit={(u) => {
        typedUnit.current = u;
      }}
      onChange={(n) => {
        const asPercent = (typedUnit.current ?? (percent ? "%" : "")) === "%";
        typedUnit.current = null;
        onChange(asPercent ? (`${round2(n / 100)}em` as LetterSpacing) : round2(n));
      }}
      trailing={
        percent ? <span className="flex-none pr-[6px] text-meta select-none text-ink-muted">%</span> : undefined
      }
    />
  );
}
