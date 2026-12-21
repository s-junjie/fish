import type { JSX } from "preact";
import { Check } from "lucide-react";
import { SUB_LABEL_CLASS } from "./label-tier";

interface CheckRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  title?: string;
  testId?: string;
  disabled?: boolean;
}

export function CheckRow({
  checked,
  onChange,
  label,
  title,
  testId,
  disabled
}: CheckRowProps): JSX.Element {
  return (
    <label
      className={`flex items-center gap-2 select-none group${disabled ? " opacity-50" : " cursor-pointer"}`}
      title={title}
    >
      <input
        type="checkbox"
        className="sr-only"
        data-check-row={testId}
        name={testId || "check-row"}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange((e.target as HTMLInputElement).checked)}
      />
      <div
        className={`w-3.5 h-3.5 flex-none rounded-ctl border flex items-center justify-center transition-colors duration-micro ease-snap ${
          checked
            ? "bg-brand border-brand fish-brand-glyph"
            : "bg-surface border-rule-strong group-hover:border-rule text-transparent"
        }`}
      >
        <Check size={10} strokeWidth={1.75} />
      </div>
      <span className={SUB_LABEL_CLASS}>{label}</span>
    </label>
  );
}