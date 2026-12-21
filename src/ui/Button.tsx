import type { ComponentChildren, JSX } from "preact";
import { ACTION_BAR_CLASS, ACTION_BAR_OFF, ACTION_BAR_ON } from "./inspector/action-bar-style";
import { MENU_ITEM_CLASS } from "./menu-style";

export type ButtonVariant = "ghost" | "danger" | "menu" | "bar" | "boxed" | "primary";
export type ButtonSize = "icon" | "iconLg" | "dock" | "text" | "field";

const VARIANT: Record<Exclude<ButtonVariant, "bar">, string> = {
  primary: "bg-ink text-panel font-medium hover:opacity-90 active:scale-95 disabled:hover:bg-ink disabled:hover:text-panel",
  ghost: "text-ink-dim hover:text-ink hover:bg-raised active:scale-95 disabled:hover:bg-transparent disabled:hover:text-ink-dim",
  danger: "text-ink-dim hover:text-measure-coral active:scale-95 disabled:hover:bg-transparent disabled:hover:text-ink-dim",
  menu: MENU_ITEM_CLASS,
  boxed: "h-[26px] text-ui gap-1 px-2.5 rounded-ctl border border-rule bg-field text-ink hover:bg-field-active hover:border-rule-strong active:scale-95"
};

const SIZE: Record<ButtonSize, string> = {
  icon: "h-6 w-6 flex-none",
  iconLg: "h-[26px] w-[26px] flex-none",
  dock: "h-[28px] w-4 flex-none",
  text: "h-6 flex-none px-2.5",
  field: "h-[26px] flex-none px-3"
};

const BASE = "font-sans text-ui flex items-center justify-center cursor-default select-none transition-[background-color,color,border-color,transform] duration-micro ease-snap disabled:opacity-50";

type ButtonProps = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
  children?: ComponentChildren;
  className?: string;
} & Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "children" | "size" | "class" | "className">;

export function Button({
  variant = "ghost",
  size = "text",
  block = false,
  children,
  className = "",
  ...rest
}: ButtonProps) {
  const ownsBox = variant === "menu" || variant === "boxed";
  if (variant === "bar") {
    return (
      <button
        {...rest}
        type={rest.type ?? "button"}
        className={`${BASE} ${ACTION_BAR_CLASS} ${rest.disabled ? ACTION_BAR_OFF : ACTION_BAR_ON} ${className}`.trim()}
      >
        {children}
      </button>
    );
  }
  return (
    <button
      {...rest}
      type={rest.type ?? "button"}
      className={`${BASE} ${block ? "w-full " : ""}${ownsBox ? "" : SIZE[size]} ${VARIANT[variant]} ${ownsBox ? "" : "rounded-ctl"} ${className}`.trim()}
    >
      {children}
    </button>
  );
}
