import { runEditorCommand } from "../../commands/editor-commands";
import { altCode, swallow } from "./guards";
import type { KeyRule } from "./types";

const isAlignChord = (e: KeyboardEvent) => e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;

const command = (id: string, letter: string): KeyRule => ({
  when: (e) => isAlignChord(e) && altCode(e, letter),
  run: (e) => {
    swallow(e);
    runEditorCommand(id);
    return true;
  }
});

export const ALIGN_SPACING: readonly KeyRule[] = [
  command("tidyUp", "T"),
  command("distributeVerticalSpacing", "V"),
  command("distributeHorizontalSpacing", "H")
];
