import type { JSX } from "preact";

export function Switch({
  checked,
  onChange,
  title,
  disabled,
  ...rest
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title?: string;
  disabled?: boolean;
} & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "title" | "disabled">) {
  return (
    <button
      {...rest}
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-[20px] w-[36px] flex-none rounded-full transition-colors duration-base ease-snap cursor-default disabled:opacity-50 ${
        checked ? "bg-brand" : "bg-field-active"
      }`}
    >
      <span
        className={`fish-switch-thumb absolute top-[2px] left-[2px] h-[16px] w-[16px] rounded-full transition-transform duration-base ease-snap ${
          checked ? "translate-x-[16px]" : "translate-x-0"
        }`}
      />
    </button>
  );
}
