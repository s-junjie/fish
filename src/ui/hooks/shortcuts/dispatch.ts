import { isInputTarget, isMod } from "./guards";
import { ALL_RULES, GLOBAL_RULES } from "./keymap";
import { isPickerOpen } from "../picker-focus";
import type { ShortcutContext } from "./types";

export function handleShortcut(e: KeyboardEvent, ctx: ShortcutContext): boolean {
  if (e.isComposing || (e as { keyCode?: number }).keyCode === 229) return false;
  if (isPickerOpen() && !isMod(e)) return false;

  const rules = isInputTarget(e) ? GLOBAL_RULES : ALL_RULES;
  for (const rule of rules) {
    if (!rule.when(e, ctx)) continue;
    if (rule.run(e, ctx) === false) continue;
    return true;
  }
  return false;
}
