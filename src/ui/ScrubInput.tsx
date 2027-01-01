import { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { Tag, X } from "lucide-react";
import { evaluateMathExpression } from "./math-expression";
import { formatFieldNumber, roundFieldNumber } from "./field-number";
import { MIXED_LABEL } from "./inspector/mixed";
import { TokenTag } from "./TokenTag";
import { t } from "../i18n";
import { setScrubHud } from "./workspace-state";


export const FIELD_BUTTON_CLASS =
  "flex-none h-[25px] w-[25px] flex items-center justify-center rounded-swatch border transition-colors cursor-default";


export const TEXT_FIELD_CLASS =
  "min-w-0 w-full h-[26px] px-2 bg-field hover:bg-field-active focus:bg-panel rounded-ctl text-row text-ink placeholder:text-ink-muted focus:outline-none ring-1 ring-inset ring-transparent focus:ring-rule-strong transition-colors duration-micro ease-snap";

interface ScrubInputProps {
  label: ComponentChildren;
  value?: number;
  onChange: (val: number, discrete?: boolean) => void;
  unit?: string;
  parse?: (raw: string, unit: string) => { value: number; unit: string } | null;
  onUnit?: (unit: string) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  min?: number;
  max?: number;
  wrap?: boolean;
  step?: number;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  defaultVal?: number;
  title?: string;
  trailing?: ComponentChildren;
  onEnter?: () => void;
  compact?: boolean;
  mixed?: boolean;
  tokenName?: string;
  onDetachToken?: () => void;
  onOpenTokenPicker?: (anchor: HTMLElement) => void;
}

const parsePlain = (raw: string, unit: string): { value: number; unit: string } | null => {
  const n = evaluateMathExpression(raw);
  return n === null ? null : { value: n, unit };
};

export function ScrubInput({
  label,
  value,
  onChange,
  unit,
  parse,
  onUnit,
  onDragStart,
  onDragEnd,
  min,
  max,
  wrap = false,
  step = 1,
  className = "",
  disabled = false,
  placeholder,
  defaultVal,
  title,
  trailing,
  onEnter,
  compact = false,
  mixed = false,
  tokenName,
  onDetachToken,
  onOpenTokenPicker
}: ScrubInputProps) {
  const emitted = useRef<{ num: number; at: number | undefined } | null>(null);
  const [typed, setTyped] = useState<{ text: string; at: number | undefined } | null>(null);

  const shown = mixed ? "" : formatFieldNumber(value);
  const localVal = typed && typed.at === value ? typed.text : shown;
  const setLocalVal = (next: string | number | null) => {
    if (next === null) setTyped(null);
    else setTyped({ text: typeof next === "number" ? formatFieldNumber(next) : next, at: value });
  };

  const suppressTagClickRef = useRef(false);

  const onLabelPointerDown = (e: PointerEvent) => {
    if (disabled || mixed) return;
    const startX = e.clientX;
    const startNumber = value ?? defaultVal ?? 0;
    const hudLabel = typeof label === "string" && label.trim() ? label.trim() : title || "";
    const hudUnit = unit ?? "";
    let didDetach = false;

    onDragStart?.();

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      if (tokenName && onDetachToken && !didDetach && Math.abs(dx) >= 1) {
        didDetach = true;
        onDetachToken();
      }
      const multiplier = moveEv.shiftKey ? step * 8 : moveEv.altKey ? step * 0.1 : step;
      let next = startNumber + Math.round(dx) * multiplier;
      if (wrap && min !== undefined && max !== undefined && max > min) {
        const range = max - min;
        next = ((((next - min) % range) + range) % range) + min;
      } else {
        if (min !== undefined) next = Math.max(min, next);
        if (max !== undefined) next = Math.min(max, next);
      }
      next = roundFieldNumber(next);
      setLocalVal(next);
      if (hudLabel) setScrubHud({ label: hudLabel, value: `${formatFieldNumber(next)}${hudUnit}` });
      onChange(next, false);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setScrubHud(null);
      setLocalVal(null);
      onDragEnd?.();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onTagPointerDown = (e: PointerEvent) => {
    if (disabled) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const startX = e.clientX;
    const startNumber = value ?? defaultVal ?? 0;
    let didMove = false;

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      if (!didMove && Math.abs(dx) >= 3) {
        didMove = true;
        suppressTagClickRef.current = true;
        onDetachToken?.();
        onDragStart?.();
      }
      if (didMove) {
        const multiplier = moveEv.shiftKey ? step * 8 : moveEv.altKey ? step * 0.1 : step;
        let next = startNumber + Math.round(dx) * multiplier;
        if (wrap && min !== undefined && max !== undefined && max > min) {
          const range = max - min;
          next = ((((next - min) % range) + range) % range) + min;
        } else {
          if (min !== undefined) next = Math.max(min, next);
          if (max !== undefined) next = Math.min(max, next);
        }
        next = roundFieldNumber(next);
        setLocalVal(next);
        onChange(next, false);
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (didMove) {
        onDragEnd?.();
        setLocalVal(null);
        setTimeout(() => {
          suppressTagClickRef.current = false;
        }, 50);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const commitDirectInput = (valStr: string) => {
    const trimmed = valStr.trim().toLowerCase();
    if (!trimmed || trimmed === "auto") {
      setLocalVal("");
      if (value !== undefined) {
        onDragStart?.();
        onChange(0, true);
        onDragEnd?.();
        setLocalVal(null);
      }
      return;
    }
    const parsed = parse ? parse(valStr, unit ?? "") : parsePlain(valStr, unit ?? "");
    if (parsed === null) {
      setLocalVal(null);
      return;
    }
    let num = parsed.value;
    if (min !== undefined) num = Math.max(min, num);
    if (max !== undefined) num = Math.min(max, num);
    num = roundFieldNumber(num);
    setLocalVal(num);
    const sameUnit = parsed.unit === (unit ?? "");
    const was = value === undefined ? undefined : roundFieldNumber(value);
    const repeat = emitted.current?.num === num && emitted.current.at === value;
    if (sameUnit && (num === was || repeat)) {
      setLocalVal(null);
      return;
    }
    emitted.current = { num, at: value };
    onDragStart?.();
    onUnit?.(parsed.unit);
    onChange(num, true);
    onDragEnd?.();
    setLocalVal(null);
  };

  if (tokenName) {
    const tokenValue = `${formatFieldNumber(value ?? 0)}${unit ?? ""}`;
    return (
      <div
        title={title ?? `${tokenName} (${tokenValue})`}
        className={`group flex items-center justify-between ${compact ? "h-6" : "h-[26px]"
          } bg-field hover:bg-field-active rounded-ctl ${compact ? "px-1" : "px-1.5"} text-ui transition-colors duration-micro ease-snap ${className}`}
      >
        {label ? (
          <span
            onPointerDown={onLabelPointerDown}
            className={`flex-none flex items-center ${compact ? "pl-0.5 pr-0.5" : "pl-1 pr-1"} text-meta select-none text-ink-muted ${disabled || mixed ? "" : "cursor-ew-resize hover:text-ink transition-colors"
              }`}
          >
            {label}
          </span>
        ) : null}
        <div className="flex-1 min-w-0 flex items-center justify-end">
          <TokenTag
            name={tokenName}
            compact={compact}
            value={compact ? undefined : tokenValue}
            title={title ?? `${tokenName} (${tokenValue})`}
            onPointerDown={onTagPointerDown}
            onClick={(e) => {
              if (suppressTagClickRef.current) return;
              onOpenTokenPicker?.(e.currentTarget);
            }}
            onDblClick={(e) => {
              e.stopPropagation();
              onDetachToken?.();
            }}
            onDetach={onDetachToken}
          />
        </div>
        {trailing}
      </div>
    );
  }

  return (
    <div
      title={title}
      className={`group flex items-center ${compact ? "h-6" : "h-[26px]"
        } ${className.includes("bg-") ? "" : "bg-field hover:bg-field-active focus-within:bg-panel focus-within:ring-1 focus-within:ring-inset focus-within:ring-rule-strong"} rounded-ctl overflow-hidden text-ui transition-colors duration-micro ease-snap ${className}`}
    >
      {label ? (
        <span
          data-scrub-label={typeof label === "string" ? label : ""}
          onPointerDown={onLabelPointerDown}
          onMouseDown={(e) => e.preventDefault()}
          className={`flex-none flex items-center gap-1 ${compact ? "pl-1 pr-0.5" : "pl-[7px] pr-1"
            } text-meta select-none text-ink-muted transition-colors duration-micro ease-snap ${disabled || mixed ? "opacity-50" : "hover:text-brand-strong cursor-ew-resize"
            }`}
        >
          {label}
        </span>
      ) : null}
      <input
        data-scrub-field={typeof label === "string" ? label : label ? "" : undefined}
        name={typeof label === "string" && label ? label : "scrub-input"}
        type="text"
        inputMode="decimal"
        placeholder={mixed ? MIXED_LABEL : placeholder}
        data-mixed={mixed ? "true" : undefined}
        value={localVal}
        disabled={disabled}
        onFocus={(e) => {
          if (!disabled) (e.target as HTMLInputElement).select();
        }}
        onKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            commitDirectInput((e.target as HTMLInputElement).value);
            (e.target as HTMLInputElement).blur();
            onEnter?.();
            return;
          }
          if (disabled || mixed || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          const arrow = parse ? parse((e.target as HTMLInputElement).value, unit ?? "") : parsePlain((e.target as HTMLInputElement).value, unit ?? "");
          const base = arrow?.value ?? value ?? defaultVal ?? 0;
          const mult = e.shiftKey ? 8 : e.altKey ? 0.1 : 1;
          let next = base + (e.key === "ArrowUp" ? 1 : -1) * step * mult;
          if (wrap && min !== undefined && max !== undefined && max > min) {
            const range = max - min;
            next = ((((next - min) % range) + range) % range) + min;
          } else {
            if (min !== undefined) next = Math.max(min, next);
            if (max !== undefined) next = Math.min(max, next);
          }
          next = roundFieldNumber(next);
          if (next === value) return;
          setLocalVal(next);
          emitted.current = { num: next, at: value };
          onDragStart?.();
          onChange(next, true);
          onDragEnd?.();
        }}
        onBlur={(e) => {
          commitDirectInput((e.target as HTMLInputElement).value);
        }}
        onInput={(e) => {
          emitted.current = null;
          setLocalVal((e.target as HTMLInputElement).value);
        }}
        className={`min-w-0 w-full bg-transparent ${compact ? "pl-0.5 pr-1" : "pl-1 pr-[7px]"
          } text-right font-mono tabular-nums text-ink placeholder:text-ink-muted focus:outline-none text-row ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-text"
          }`}
      />
      {onOpenTokenPicker ? (
        <button
          type="button"
          data-token-picker-trigger="1"
          title={t("tokens.pickNumber")}
          onClick={(e) => onOpenTokenPicker(e.currentTarget)}
          className="flex-none p-1 rounded-swatch text-ink-dim hover:text-ink hover:bg-raised opacity-0 group-hover:opacity-100 focus:opacity-100 transition-[opacity,background-color,color] duration-micro ease-snap mr-0.5"
        >
          <Tag size={10} />
        </button>
      ) : null}
      {trailing}
    </div>
  );
}
