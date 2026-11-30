import type { ComponentChildren, JSX } from "preact";
import { ACTION_BAR_CLASS, ACTION_BAR_OFF, ACTION_BAR_ON } from "./inspector/action-bar-style";
import { MENU_ITEM_CLASS } from "./menu-style";

export type ButtonVariant = "ghost" | "danger" | "menu" | "bar" | "boxed" | "primary";
export type ButtonSize = "icon" | "iconLg" | "dock" | "text" | "field";

const VARIANT: Record<Exclude<ButtonVariant, "bar">, string> = {
  primary: "bg-brand text-brand-ink font-medium hover:brightness-105 active:brightness-95 disabled:hover:bg-brand disabled:hover:text-brand-ink",
  ghost: "text-ink-dim hover:text-ink hover:bg-raised disabled:hover:bg-transparent disabled:hover:text-ink-dim",
  danger: "text-ink-dim hover:text-measure-coral disabled:hover:bg-transparent disabled:hover:text-ink-dim",
  menu: MENU_ITEM_CLASS,
  boxed: "h-[25px] text-ui gap-1 px-2 rounded-ctl border border-rule bg-panel text-ink hover:border-brand"
};

const SIZE: Record<ButtonSize, string> = {
  icon: "h-5 w-5 flex-none",
  iconLg: "h-[26px] w-[26px] flex-none",
  dock: "h-[27px] w-4 flex-none",
  text: "h-5 flex-none px-2",
  field: "h-[25px] flex-none px-3"
};

const BASE = "font-sans text-ui flex items-center justify-center cursor-default select-none transition-colors duration-micro ease-snap disabled:opacity-50";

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
