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
      className="relative h-4 w-7 flex-none rounded-[1px] bg-rule-strong ring-1 ring-inset ring-rule-strong hover:ring-ink-muted transition-colors duration-micro ease-snap cursor-default disabled:opacity-50"
    >
      <span
        className={`absolute top-[2px] h-3 w-3 rounded-[1px] transition-[left,background-color] duration-micro ease-snap ${
          checked ? "left-[14px] bg-brand" : "left-[2px] bg-ink-muted"
        }`}
      />
    </button>
  );
}
