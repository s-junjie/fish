import { useRef } from "preact/hooks";
import { AlertTriangle, Check, Loader2 } from "lucide-react";
import type { SaveStatusKind, SaveStatusState } from "../hooks/useFileWriteback";

interface SaveStatusProps {
  status: SaveStatusState | null;
}

const TONE_CLASS: Record<SaveStatusKind, string> = {
  busy: "text-ink-dim",
  ok: "text-ink-dim",
  error: "text-measure-coral"
};

export function SaveStatus({ status }: SaveStatusProps) {
  const lastRef = useRef<SaveStatusState | null>(null);
  if (status) lastRef.current = status;

  const shown = status ?? lastRef.current;
  const visible = status !== null;

  return (
    <span
      data-save-status={visible && shown ? shown.kind : undefined}
      aria-live="polite"
      className={`pointer-events-none absolute left-1/2 top-1/2 flex items-center gap-1.5 whitespace-nowrap rounded-full bg-panel px-2.5 py-1 text-row transition-[opacity,transform] duration-base ease-snap ${
        visible
          ? "-translate-x-1/2 -translate-y-1/2 scale-100 opacity-100"
          : "-translate-x-1/2 -translate-y-1/2 scale-95 opacity-0"
      } ${shown ? TONE_CLASS[shown.kind] : ""}`}
    >
      {shown && (
        <>
          {shown.kind === "busy" && <Loader2 size={11} className="animate-spin flex-none" />}
          {shown.kind === "ok" && <Check size={11} className="flex-none" />}
          {shown.kind === "error" && <AlertTriangle size={11} className="flex-none" />}
          <span>{shown.text}</span>
        </>
      )}
    </span>
  );
}
