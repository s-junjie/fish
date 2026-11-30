import type { ComponentChildren, JSX } from "preact";

type FieldDropdownProps = {
  children: ComponentChildren;
  padding?: "p-1" | "p-3";
  className?: string;
  hostRef?: (el: HTMLDivElement | null) => void;
} & Omit<
  JSX.HTMLAttributes<HTMLDivElement>,
  "children" | "class" | "className"
>;

export function FieldDropdown({
  padding = "p-1",
  className = "",
  hostRef,
  children,
  ...rest
}: FieldDropdownProps) {
  return (
    <div
      ref={hostRef}
      {...rest}
      className={`absolute left-0 right-0 top-full mt-1 z-50 origin-top bg-panel border border-rule rounded-panel shadow-popover animate-pop-in ${padding} ${className}`.trim()}
    >
      {children}
    </div>
  );
}
