import { ArrowUp, ArrowUpRight, Sparkles, X } from "lucide-react";
import { useState } from "preact/hooks";
import { t } from "../../i18n";
import { Button } from "../Button";
import { focusOnMount, useRefEffect } from "../hooks/lifecycle";
import { closeQuickPrompt, openAgentPanel } from "./plugin-runtime";

interface QuickPromptBarProps {
  selectedIds: Set<string>;
}

export function QuickPromptBar({ selectedIds }: QuickPromptBarProps) {
  const [text, setText] = useState("");
  const inputRef = useRefEffect<HTMLInputElement>((el) => {
    focusOnMount(el);
  }, []);
  const hasText = Boolean(text.trim());

  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    openAgentPanel({
      id: Date.now(),
      kind: "prompt",
      prompt: trimmed,
      targetIds: [...selectedIds],
      autoSend: true
    });
    setText("");
    closeQuickPrompt();
  };

  const openFullAgent = () => {
    openAgentPanel();
    closeQuickPrompt();
  };

  return (
    <div
      data-ui-panel="quick-prompt-bar"
      className="fixed bottom-16 left-1/2 -translate-x-1/2 z-[44] w-[420px] max-w-[calc(100vw-32px)] p-1.5 rounded-dock bg-panel focus-within:ring-1 focus-within:ring-inset focus-within:ring-rule-strong shadow-popover flex items-center gap-1.5 font-sans animate-pop-in"
    >
      <Sparkles size={13} className="text-brand-strong ml-1.5 shrink-0" />
      <span className="px-1.5 h-5 inline-flex items-center rounded-full bg-brand-wash text-meta font-mono text-brand-strong tabular-nums shrink-0">
        {selectedIds.size > 0
          ? t("plugins.quickSelectedCount", { n: selectedIds.size })
          : t("plugins.quickAllPage")}
      </span>
      <input
        ref={inputRef}
        type="text"
        value={text}
        placeholder={t("plugins.quickPromptPlaceholder")}
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onCompositionEnd={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            closeQuickPrompt();
          }
        }}
        className="flex-1 min-w-0 h-7 px-1.5 bg-transparent text-ui text-ink placeholder:text-ink-muted focus:outline-none"
      />
      <Button
        variant={hasText ? "primary" : "ghost"}
        size="icon"
        disabled={!hasText}
        onClick={submit}
        title={t("plugins.quickPromptSend")}
        aria-label={t("plugins.quickPromptSend")}
      >
        <ArrowUp size={12} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={openFullAgent}
        title={t("plugins.openAgentPanel")}
        aria-label={t("plugins.openAgentPanel")}
      >
        <ArrowUpRight size={12} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        onClick={closeQuickPrompt}
        title={t("common.close")}
        aria-label={t("common.close")}
      >
        <X size={12} />
      </Button>
    </div>
  );
}
