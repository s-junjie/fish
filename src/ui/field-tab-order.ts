const FIELD_SELECTOR =
  'input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, [contenteditable="true"]';

const SCOPE_ATTR = "data-field-tab-scope";

function fieldList(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FIELD_SELECTOR)).filter(
    (el) =>
      !(el as HTMLInputElement).disabled &&
      el.tabIndex !== -1 &&
      el.getClientRects().length > 0
  );
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Tab" || e.isComposing || (e as any).keyCode === 229) return;
  const from = e.target as HTMLElement | null;
  const scope = from?.closest?.(`[${SCOPE_ATTR}]`) as HTMLElement | null;
  if (!scope) return;
  const fields = fieldList(scope);
  const index = from ? fields.indexOf(from) : -1;
  if (index < 0) return;
  e.preventDefault();
  if (fields.length < 2) return;
  const next = fields[(index + (e.shiftKey ? -1 : 1) + fields.length) % fields.length];
  next.focus();
if (typeof (next as HTMLInputElement).select === "function") {
    (next as HTMLInputElement).select();
  }
}

let installed = false;

export function installFieldTabOrder(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("keydown", onKeyDown, true);
}
