import type { ComponentChildren, JSX } from "preact";
import { ChevronDown } from "lucide-react";

type SelectProps = {
  value: string | number;
  onChange: (value: string) => void;
  children: ComponentChildren;
  className?: string;
  title?: string;
  disabled?: boolean;
  name?: string;
} & Omit<
  JSX.HTMLAttributes<HTMLSelectElement>,
  "value" | "onChange" | "children" | "class" | "className" | "title" | "disabled" | "name"
>;

export function Select({
  value,
  onChange,
  children,
  className = "",
  title,
  disabled,
  name = "fish-select",
  ...rest
}: SelectProps) {
  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <select
        {...rest}
        name={name}
        value={value}
        title={title}
        disabled={disabled}
        onChange={(e) => onChange((e.target as HTMLSelectElement).value)}
        style={{ appearance: "none", WebkitAppearance: "none" }}
        className="w-full appearance-none h-[26px] leading-[26px] py-0 bg-field hover:bg-field-active rounded-ctl pl-2 pr-6 text-row text-ink focus:outline-none focus:ring-1 focus:ring-inset focus:ring-rule-strong cursor-default transition-colors duration-micro ease-snap disabled:opacity-50"
      >
        {children}
      </select>
      <ChevronDown size={12} className="absolute right-1.5 pointer-events-none text-ink-dim" />
    </div>
  );
}
