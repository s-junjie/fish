import type { PluginHostContext } from "../../../core/plugins/plugin-contract";
import { findElementById, getActivePage, useRef, useState } from "../../_host";
import { useRefEffect } from "../../_host/ref-effect";
import { ArrowUpGlyph, BeeGlyph, CrosshairGlyph, ImageGlyph } from "../../_shared/glyphs";
import type { AgentStrings } from "../i18n";
import { formatAcpCommandLine, isAcpProfile, isProfileEnabled, listProfiles, type ByokConfig } from "../storage";
import { InlineMentionEditor, type InlineMentionEditorHandle } from "./InlineMentionEditor";
import { ModelPicker } from "./ModelPicker";
import type { EditorStateSnapshot } from "./mention-utils";

const MAX_ATTACHED_IMAGES = 3;
const MAX_IMAGE_DIM = 1024;
const CONTEXT_RING_RADIUS = 5.5;
const CONTEXT_RING_CIRCUMFERENCE = 2 * Math.PI * CONTEXT_RING_RADIUS;

function ContextUsageRing({ pct }: { pct: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <svg width={15} height={15} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r={CONTEXT_RING_RADIUS} strokeWidth={1.75} className="stroke-rule-strong" />
      <circle
        cx="8"
        cy="8"
        r={CONTEXT_RING_RADIUS}
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeDasharray={CONTEXT_RING_CIRCUMFERENCE}
        strokeDashoffset={CONTEXT_RING_CIRCUMFERENCE * (1 - clamped / 100)}
        transform="rotate(-90 8 8)"
        className="stroke-ink-dim"
      />
    </svg>
  );
}

async function readAndResizeImage(file: File): Promise<string | null> {
  const rawUrl = await new Promise<string | null>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
  if (!rawUrl || typeof Image === "undefined") return rawUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => resolve(rawUrl);
    img.src = rawUrl;
  });
}

interface PromptComposerProps {
  context: PluginHostContext;
  strings: AgentStrings;
  config: ByokConfig;
  busy: boolean;
  hasModel: boolean;
  visionCapable: boolean;
  selectionActive: boolean;
  queuedText?: string;
  draftPrefill?: { id: number; text: string; images?: string[] } | null;
  contextPct: number;
  contextUsageTitle: string;
  contextOpen: boolean;
  onToggleContext: () => void;
  onModelChange: (model: string, profileId?: string) => void;
  onAttachSelection: () => void;
  onDetachSelection: () => void;
  onSend: (text: string, images?: string[], extraSelectedIds?: string[], excludedIds?: string[]) => boolean | void;
  onQueue: (text: string, images?: string[], extraSelectedIds?: string[], excludedIds?: string[]) => void;
  onEditQueued?: () => void;
  onSendQueuedNow?: () => void;
  onDiscardQueued?: () => void;
  onStop: () => void;
  allowSubAgents?: boolean;
  onToggleSubAgents?: () => void;
  conflictNotice?: string | null;
}

export function PromptComposer({
  context,
  strings,
  config,
  busy,
  hasModel,
  visionCapable,
  selectionActive,
  queuedText,
  draftPrefill,
  contextPct,
  contextUsageTitle,
  contextOpen,
  onToggleContext,
  onModelChange,
  onAttachSelection,
  onDetachSelection,
  onSend,
  onQueue,
  onEditQueued,
  onSendQueuedNow,
  onDiscardQueued,
  onStop,
  allowSubAgents,
  onToggleSubAgents,
  conflictNotice
}: PromptComposerProps) {
  const [hasTypedText, setHasTypedText] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [pickMode, setPickMode] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<InlineMentionEditorHandle | null>(null);
  const lastPrefillIdRef = useRef<number | null>(null);

  const prefillHost = useRefEffect<HTMLDivElement>(() => {
    if (!draftPrefill || draftPrefill.id === lastPrefillIdRef.current) return;
    lastPrefillIdRef.current = draftPrefill.id;
    if (draftPrefill.images && draftPrefill.images.length > 0) {
      setImages([...draftPrefill.images].slice(0, MAX_ATTACHED_IMAGES));
    }
    queueMicrotask(() => {
      editorRef.current?.setText(draftPrefill.text);
    });
  }, [draftPrefill?.id]);

  const doc = context.docRef.current;
  const hostSelIds = [...(context.selectedIds ?? [])];
  const ids = selectionActive ? hostSelIds : [];

  const togglePickMode = () => {
    editorRef.current?.pinSynced();
    setPickMode((prev) => !prev);
  };

  const exitPickMode = () => {
    editorRef.current?.pinSynced();
    setPickMode(false);
  };

  const exitPickRef = useRef(exitPickMode);
  exitPickRef.current = exitPickMode;
  const attachRef = useRef(onAttachSelection);
  attachRef.current = onAttachSelection;

  const pickHost = useRefEffect<HTMLDivElement>(() => {
    if (!pickMode || typeof window === "undefined") return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Element | null;
      if (!target || target.closest('[data-fish-plugin="fish.agent"]')) return;
      if (!target.closest("[data-layer-row]") && !target.closest("[data-canvas-root]")) return;
      if (ev.detail <= 1) {
        editorRef.current?.pinSynced();
      }
    };
    const onDocClick = (ev: MouseEvent) => {
      const target = ev.target as Element | null;
      if (!target || target.closest('[data-fish-plugin="fish.agent"]')) return;
      if (!target.closest("[data-layer-row]") && !target.closest("[data-canvas-root]")) return;
      setTimeout(() => {
        attachRef.current();
        editorRef.current?.syncCurrentSelection();
      }, 0);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") exitPickRef.current();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onDocClick, false);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onDocClick, false);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [pickMode]);

  const appendImageFiles = async (files: Iterable<File>) => {
    if (!visionCapable) return;
    const urls: string[] = [];
    for (const file of files) {
      if (!file.type.startsWith("image/")) continue;
      if (images.length + urls.length >= MAX_ATTACHED_IMAGES) break;
      const url = await readAndResizeImage(file);
      if (url) urls.push(url);
    }
    if (urls.length > 0) {
      setImages((prev) => [...prev, ...urls].slice(0, MAX_ATTACHED_IMAGES));
    }
  };

  const submit = () => {
    const snap = editorRef.current?.getSnapshot();
    const trimmed = snap?.text.trim() ?? "";
    const hasPrompt = Boolean(snap?.hasTypedText);
    if ((!hasPrompt && images.length === 0) || !hasModel) return;
    const attached = images.length > 0 ? [...images] : undefined;
    const extraIds = snap && snap.mentionIds.length > 0 ? [...snap.mentionIds] : undefined;
    const excludedIds = snap && snap.dismissedIds.length > 0 ? [...snap.dismissedIds] : undefined;
    const prompt = trimmed || strings.imageOnlyPrompt;
    if (busy) {
      editorRef.current?.clear();
      editorRef.current?.syncCurrentSelection();
      setImages([]);
      setPickMode(false);
      onQueue(prompt, attached, extraIds, excludedIds);
      return;
    }
    const accepted = onSend(prompt, attached, extraIds, excludedIds);
    if (accepted === false) return;
    editorRef.current?.clear();
    editorRef.current?.syncCurrentSelection();
    setImages([]);
    setPickMode(false);
  };

  const handleSelectLayerFromChip = (id: string) => {
    const page = getActivePage(context.docRef.current);
    const el = findElementById(page.children ?? [], id);
    context.select(new Set([id]));
    if (el) context.focusElements([el]);
  };

  const handleStateChange = (snap: EditorStateSnapshot) => {
    setHasTypedText(snap.hasTypedText);
  };

  const canSend = hasModel && (hasTypedText || images.length > 0);
  const enabledProfiles = listProfiles(config).filter(isProfileEnabled);
  const pickerGroups = enabledProfiles
    .map((p) => {
      const label = p.label.trim() || strings.providers[p.provider];
      if (isAcpProfile(p)) {
        const cmd = formatAcpCommandLine(p);
        return {
          profileId: p.profileId,
          label,
          models:
            p.modelsCache.length > 0
              ? p.modelsCache
              : cmd
                ? [{ id: "acp", label: `${label} (${cmd})`, vision: true }]
                : []
        };
      }
      return {
        profileId: p.profileId,
        label,
        models:
          p.modelsCache.length > 0
            ? p.modelsCache
            : p.model
              ? [{ id: p.model, label: p.model, vision: true }]
              : []
      };
    })
    .filter((g) => g.models.length > 0);
  const activeProfileId = config.activeProfileId ?? enabledProfiles[0]?.profileId;
  const activeProfile = enabledProfiles.find((p) => p.profileId === activeProfileId);
  const activeProfileName = activeProfile ? activeProfile.label.trim() || strings.providers[activeProfile.provider] : "";
  const isActiveAcp = isAcpProfile(config);
  const selectedModelObj = config.modelsCache.find((m) => m.id === config.model);
  const activeAcpModelLabel =
    config.model && config.model !== "acp" ? selectedModelObj?.label || config.model : "";
  const modelBaseLabel = isActiveAcp
    ? activeAcpModelLabel
      ? activeProfileName
        ? `${activeProfileName} · ${activeAcpModelLabel}`
        : activeAcpModelLabel
      : activeProfileName || formatAcpCommandLine(config) || strings.providers.acp
    : pickerGroups.length > 1 && activeProfileName
      ? `${activeProfileName} · ${config.model}`
      : config.model;
  const modelButtonText = hasModel
    ? `${modelBaseLabel}${!isActiveAcp && selectedModelObj && !selectedModelObj.vision ? ` · ${strings.textOnlyTag}` : ""}`
    : pickerGroups.length > 0
      ? pickerGroups[0].label
      : strings.modelUnconfigured;

  return (
    <div
      ref={pickHost}
      className="px-3 pb-3 pt-2 bg-panel flex flex-col gap-1.5 font-sans shrink-0 select-none"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) return;
        e.preventDefault();
        e.stopPropagation();
        void appendImageFiles(e.dataTransfer.files);
      }}
    >
      <div ref={prefillHost} className="hidden" aria-hidden="true" />
      {queuedText && (
        <div
          data-agent-queued-bar="true"
          className="px-2 py-1 rounded-ctl bg-inset border border-rule flex items-center gap-1.5 text-meta font-mono text-ink-muted min-w-0"
        >
          <span className="text-ink-dim shrink-0">{strings.queuedNotice}</span>
          <span className="truncate flex-1 min-w-0 text-ink">{queuedText}</span>
          <div className="flex items-center gap-1 shrink-0">
            {onEditQueued && (
              <button
                type="button"
                data-agent-queued-edit="true"
                onClick={onEditQueued}
                className="px-1.5 py-0.5 rounded-ctl text-ink-muted hover:text-ink hover:bg-surface transition-colors"
              >
                {strings.editAction}
              </button>
            )}
            {onSendQueuedNow && (
              <button
                type="button"
                data-agent-queued-send="true"
                onClick={onSendQueuedNow}
                className="px-1.5 py-0.5 rounded-ctl bg-ink text-panel font-medium hover:opacity-90 transition-opacity inline-flex items-center gap-0.5"
              >
                <span>{strings.queuedSendNow}</span>
                <ArrowUpGlyph size={10} />
              </button>
            )}
            {onDiscardQueued && (
              <button
                type="button"
                data-agent-queued-discard="true"
                onClick={onDiscardQueued}
                title={strings.closeAction}
                aria-label={strings.closeAction}
                className="w-4 h-4 rounded-ctl inline-flex items-center justify-center text-ink-dim hover:text-ink hover:bg-surface transition-colors"
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={`rounded-panel bg-inset border transition-colors flex flex-col ${
          pickMode ? "border-brand" : "border-rule focus-within:border-rule-strong"
        }`}
      >
        {conflictNotice && (
          <div className="px-2.5 pt-1.5 text-meta font-mono text-brand-strong truncate">
            {conflictNotice}
          </div>
        )}
        {images.length > 0 && (
          <div className="px-2.5 pt-2 flex items-center gap-1.5 flex-wrap">
            {images.map((url, idx) => (
              <div key={idx} className="relative w-10 h-10 rounded-ctl overflow-hidden border border-rule bg-panel">
                <img src={url} alt={strings.attachImage} className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                  title={strings.removeImage}
                  aria-label={strings.removeImage}
                  className="absolute top-0 right-0 px-1 bg-panel/80 text-ink text-tag font-mono hover:text-measure-coral"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const list = (e.target as HTMLInputElement).files;
            if (list?.length) void appendImageFiles(list);
            (e.target as HTMLInputElement).value = "";
          }}
        />

        <InlineMentionEditor
          doc={doc}
          selectedIds={ids}
          disabled={!hasModel}
          placeholder={hasModel ? strings.composerPlaceholder : strings.composerNeedKeyPlaceholder}
          strings={strings}
          pickMode={pickMode}
          busy={busy}
          editorRef={editorRef}
          onStateChange={handleStateChange}
          onSubmit={submit}
          onCancelPick={exitPickMode}
          onStop={onStop}
          onSelectLayer={handleSelectLayerFromChip}
          onDetachSelection={onDetachSelection}
          onPasteImages={(files) => void appendImageFiles(files)}
        />

        <div className="px-2 pb-1.5 pt-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <button
              type="button"
              data-agent-pick="true"
              data-active={pickMode ? "true" : undefined}
              disabled={!hasModel}
              onClick={togglePickMode}
              title={pickMode ? strings.pickElementActive : strings.pickElement}
              aria-label={pickMode ? strings.pickElementActive : strings.pickElement}
              className={`w-6 h-6 rounded-ctl inline-flex items-center justify-center disabled:opacity-40 transition-colors shrink-0 ${
                pickMode
                  ? "bg-brand-wash text-brand-strong"
                  : "text-ink-muted hover:text-ink hover:bg-surface"
              }`}
            >
              <CrosshairGlyph size={13} />
            </button>
            <button
              type="button"
              disabled={busy || !hasModel || !visionCapable}
              onClick={() => fileRef.current?.click()}
              title={visionCapable ? strings.attachImage : strings.inputImageUnsupported}
              aria-label={visionCapable ? strings.attachImage : strings.inputImageUnsupported}
              className="w-6 h-6 rounded-ctl inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface disabled:opacity-40 transition-colors shrink-0"
            >
              <ImageGlyph size={13} />
            </button>

            <ModelPicker
              variant="inline"
              groups={pickerGroups}
              activeProfileId={activeProfileId}
              value={config.model}
              label={modelButtonText}
              strings={strings}
              disabled={busy || pickerGroups.length === 0}
              onChange={(model, profileId) => onModelChange(model, profileId)}
            />
            {onToggleSubAgents && (
              <button
                type="button"
                data-agent-subagents-toggle="true"
                aria-pressed={Boolean(allowSubAgents)}
                disabled={busy}
                onClick={onToggleSubAgents}
                title={allowSubAgents ? strings.subAgentsAuto : strings.subAgentsOff}
                aria-label={allowSubAgents ? strings.subAgentsAuto : strings.subAgentsOff}
                className={`w-6 h-6 rounded-ctl inline-flex items-center justify-center transition-colors shrink-0 disabled:opacity-40 ${
                  allowSubAgents
                    ? "bg-field-active text-ink ring-1 ring-inset ring-rule-strong"
                    : "text-ink-muted hover:text-ink hover:bg-surface"
                }`}
              >
                <BeeGlyph size={15} className="shrink-0" />
              </button>
            )}
            {hasModel && (
              <button
                type="button"
                data-agent-context-ring="true"
                data-context-pct={contextPct}
                aria-expanded={contextOpen}
                onClick={onToggleContext}
                title={contextUsageTitle}
                aria-label={contextUsageTitle}
                className={`w-6 h-6 rounded-ctl inline-flex items-center justify-center transition-colors shrink-0 ${
                  contextOpen ? "bg-raised" : "hover:bg-surface"
                }`}
              >
                <ContextUsageRing pct={contextPct} />
              </button>
            )}
          </div>

          {busy ? (
            <button
              type="button"
              onClick={onStop}
              className="h-6 px-2.5 rounded-full bg-field border border-rule text-row text-ink hover:bg-raised inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <span className="w-2 h-2 rounded-swatch bg-measure-coral" />
              <span>{strings.stop}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend}
              onClick={submit}
              className="h-6 px-2.5 rounded-full bg-ink text-panel text-row font-medium hover:opacity-90 disabled:opacity-35 inline-flex items-center gap-1 transition-opacity shrink-0"
            >
              <span>{strings.send}</span>
              <ArrowUpGlyph size={11} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
