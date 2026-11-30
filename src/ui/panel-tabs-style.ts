export function tabClass(active: boolean): string {
  return [
    "flex items-center px-1.5 text-tab rounded-t-ctl border-b-[1.5px] transition-colors",
    "duration-micro ease-snap cursor-default",
    active ? "border-brand bg-brand-wash text-ink" : "border-transparent text-ink-muted hover:text-ink-dim"
  ].join(" ");
}
