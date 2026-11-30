import { ComponentChildren } from "preact";

export interface SegmentedItem<T extends string | boolean> {
  value: T;
  icon?: ComponentChildren;
  label?: string;
  title?: string;
  grow?: boolean;
  badge?: ComponentChildren;
  attrs?: Record<string, string>;
}

interface SegmentedControlProps<T extends string | boolean> {
  items: SegmentedItem<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  rowProps?: Record<string, string>;
}

const TRACK_CLASS = "flex h-[25px] bg-field p-0.5 rounded-swatch ring-1 ring-inset ring-rule";
const SEGMENT_CLASS =
  "relative flex items-center justify-center gap-1 rounded-sm text-row transition-colors duration-micro ease-snap";
const SEGMENT_ACTIVE_CLASS = "bg-field-active text-ink";
const SEGMENT_IDLE_CLASS = "text-ink-dim hover:text-ink";

const keepFocusOnPress = (e: MouseEvent) => e.preventDefault();

export function SegmentedControl<T extends string | boolean>({
  items,
  value,
  onChange,
  className = "",
  rowProps
}: SegmentedControlProps<T>) {
  return (
    <div {...rowProps} className={`${TRACK_CLASS} ${className}`}>
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={String(it.value)}
            {...it.attrs}
            type="button"
            title={it.title}
            onMouseDown={keepFocusOnPress}
            onClick={() => onChange(it.value)}
            className={`${it.grow ? "flex-1 " : ""}${SEGMENT_CLASS} ${active ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
              } ${it.icon && !it.label ? "min-w-7" : "px-1.5"}`}
          >
            {it.icon}
            {it.label}
            {it.badge ? (
              <span className="absolute right-1 top-1 pointer-events-none">{it.badge}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export interface ToggleItem<T extends string> {
  value: T;
  icon?: ComponentChildren;
  label?: string;
  title?: string;
  grow?: boolean;
  attrs?: Record<string, string>;
}

interface ToggleGroupProps<T extends string> {
  items: ToggleItem<T>[];
  values: readonly T[];
  onToggle: (value: T, next: boolean) => void;
  className?: string;
  rowProps?: Record<string, string>;
}


export function ToggleGroup<T extends string>({
  items,
  values,
  onToggle,
  className = "",
  rowProps
}: ToggleGroupProps<T>) {
  return (
    <div {...rowProps} className={`${TRACK_CLASS} ${className}`} role="group">
      {items.map((it) => {
        const active = values.includes(it.value);
        return (
          <button
            key={it.value}
            {...it.attrs}
            type="button"
            title={it.title}
            aria-pressed={active}
            onMouseDown={keepFocusOnPress}
            onClick={() => onToggle(it.value, !active)}
            className={`${it.grow ? "flex-1 " : ""}${SEGMENT_CLASS} ${active ? SEGMENT_ACTIVE_CLASS : SEGMENT_IDLE_CLASS
              } ${it.icon && !it.label ? "min-w-7" : "px-1.5"}`}
          >
            {it.icon}
            {it.label}
          </button>
        );
      })}
    </div>
  );
}
