import type { CodeModuleDef, DesignDocument } from "../../core/dsl/types";
import type { CodeRuntimeError } from "../../core/code/types";
import { openAgentPanel } from "../plugins/plugin-runtime";

let handoffSeq = 1;

export function openCodeAgentPrompt(options: {
  doc: DesignDocument;
  module?: CodeModuleDef;
  elementId?: string;
  errors?: readonly CodeRuntimeError[];
  mode: "generate" | "edit" | "fix";
}): void {
  const { module, elementId, errors = [], mode } = options;

  let prompt = "";
  if (mode === "generate" || !module) {
    prompt = "Create a Code Component.";
  } else if (mode === "fix" && errors.length > 0) {
    const errText = errors
      .slice(0, 3)
      .map((e) => `${e.line ? `L${e.line}: ` : ""}${e.message}`)
      .join("\n");
    prompt = `Fix "${module.name}" (codeId: "${module.id}"):\n${errText}`;
  } else {
    prompt = `Edit "${module.name}" (codeId: "${module.id}").`;
  }

  openAgentPanel({
    id: handoffSeq++,
    kind: "prompt",
    prompt,
    ...(elementId ? { targetIds: [elementId] } : {}),
    autoSend: mode === "fix"
  });
}
