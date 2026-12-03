import { useBlockBrowserZoom } from "../hooks/useBlockBrowserZoom";
import { useEditorStore } from "../hooks/useEditorStore";
import { useFontStatusSync } from "../hooks/useFontStatusSync";
import { useReadOnlyLock } from "../hooks/useReadOnlyLock";
import { ViewerShell } from "./ViewerShell";

export interface ViewerRootProps {
  readOnly: boolean;
  presentation?: boolean;
}

export function ViewerRoot({ readOnly, presentation = false }: ViewerRootProps) {
  useBlockBrowserZoom();
  const { store, doc, docRef } = useEditorStore();
  useReadOnlyLock(store, readOnly);
  useFontStatusSync(doc);

  return <ViewerShell doc={doc} docRef={docRef} readOnly={readOnly} presentation={presentation} />;
}
