import type { DesignDocument } from "../../core/dsl/types";
import { activeCodeElementId, activeCodeModuleId, closeCodeEditor, codeEditorOpen } from "../workspace-state";
import { useSignalValue } from "../hooks/useSignalValue";
import { CodeEditorPanel } from "./CodeEditorPanel";

interface CodeWorkbenchHostProps {
  doc: DesignDocument;
  onPreviewDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  onCommitDoc: (nextDoc: DesignDocument) => void;
}

export function CodeWorkbenchHost({
  doc,
  onPreviewDoc,
  onCommitDoc
}: CodeWorkbenchHostProps) {
  const open = useSignalValue(codeEditorOpen);
  const moduleId = useSignalValue(activeCodeModuleId);
  const elementId = useSignalValue(activeCodeElementId);
  if (!open && !(doc.codeModules && doc.codeModules.length > 0)) return null;
  return (
    <CodeEditorPanel
      open={open}
      moduleId={moduleId}
      targetElementId={elementId}
      doc={doc}
      onClose={closeCodeEditor}
      onPreviewDoc={onPreviewDoc}
      onCommitDoc={onCommitDoc}
    />
  );
}
