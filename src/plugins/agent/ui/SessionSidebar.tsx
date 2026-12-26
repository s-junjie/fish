import { PlusGlyph, SpinnerGlyph, TrashGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import type { LiveSession } from "../runtime/agent-runtime";

interface SessionSidebarProps {
  sessions: readonly LiveSession[];
  activeSessionId: string;
  strings: AgentStrings;
  onSelect: (sessionId: string) => void;
  onNew: () => void;
  onDelete: (sessionId: string) => void;
}

const SESSION_BADGE_TONES = [
  "bg-agent-cursor text-agent-cursor-ink",
  "bg-agent-cursor-2 text-agent-cursor-ink",
  "bg-agent-cursor-3 text-agent-cursor-ink",
  "bg-agent-cursor-4 text-agent-cursor-ink",
  "bg-agent-cursor-5 text-agent-cursor-ink"
] as const;

function activeWorkerCount(session: LiveSession): number {
  const subs = session.activeSubAgents.filter((s) => s.status === "running" || s.status === "waiting").length;
  if (subs > 0) return subs;
  return session.busy ? 1 : 0;
}

export function SessionSidebar({
  sessions,
  activeSessionId,
  strings,
  onSelect,
  onNew,
  onDelete
}: SessionSidebarProps) {
  return (
    <aside
      data-agent-session-sidebar="true"
      className="w-[168px] shrink-0 min-h-0 bg-surface border-r border-rule flex flex-col overflow-hidden select-none"
    >
      <div className="h-9 px-2.5 border-b border-rule flex items-center justify-between gap-1 shrink-0">
        <span className="text-micro uppercase text-ink-muted truncate">{strings.sessionsTitle}</span>
        <button
          type="button"
          data-agent-sidebar-new="true"
          onClick={onNew}
          title={strings.newSession}
          aria-label={strings.newSession}
          className="w-6 h-6 rounded-ctl inline-flex items-center justify-center text-ink-dim hover:text-ink hover:bg-raised transition-colors shrink-0"
        >
          <PlusGlyph size={12} />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-0.5">
        {sessions.map((session) => {
          const id = session.record.sessionId;
          const active = id === activeSessionId;
          const workers = activeWorkerCount(session);
          const title = session.record.title.trim() || strings.newSession;
          const badgeTone = SESSION_BADGE_TONES[session.colorIndex % SESSION_BADGE_TONES.length];

          return (
            <div
              key={id}
              data-agent-session-row={id}
              data-active={active ? "true" : undefined}
              onClick={() => onSelect(id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(id);
                }
              }}
              className={`group h-8 shrink-0 px-2 rounded-ctl flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                active
                  ? "bg-raised text-ink font-medium"
                  : "text-ink-dim hover:text-ink hover:bg-raised/60"
              }`}
            >
              <span className="text-row truncate min-w-0 flex-1">{title}</span>
              <div className="flex items-center gap-1 shrink-0">
                {workers > 0 && (
                  <SpinnerGlyph size={11} className="text-brand-strong animate-spin shrink-0" />
                )}
                {workers > 1 && (
                  <span className={`text-meta font-mono tabular-nums px-1 rounded-swatch ${badgeTone}`}>
                    {workers}
                  </span>
                )}
                <button
                  type="button"
                  data-agent-delete-session={id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(id);
                  }}
                  title={strings.deleteSession}
                  aria-label={strings.deleteSession}
                  className="w-5 h-5 rounded-swatch hidden group-hover:inline-flex items-center justify-center text-ink-muted hover:text-measure-coral hover:bg-field transition-colors"
                >
                  <TrashGlyph size={11} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
