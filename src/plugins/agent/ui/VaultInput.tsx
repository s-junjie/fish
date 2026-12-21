export function VaultInput({
  value,
  placeholder,
  onInput,
  onEnter
}: {
  value: string;
  placeholder: string;
  onInput: (value: string) => void;
  onEnter?: () => void;
}) {
  return (
    <input
      type="password"
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      onInput={(e) => onInput((e.target as HTMLInputElement).value)}
      onKeyDown={(e) => {
        if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
        if (e.key === "Enter" && onEnter) {
          e.preventDefault();
          onEnter();
        }
      }}
      className="w-full h-7 px-2 rounded-ctl bg-inset border border-rule text-code font-mono text-ink placeholder:text-ink-muted focus:outline-none focus:border-rule-strong"
    />
  );
}
