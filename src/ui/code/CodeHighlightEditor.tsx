import { useRef } from "preact/hooks";

interface CodeHighlightEditorProps {
  value: string;
  lang: "tsx" | "html";
  onChange: (next: string) => void;
  onApply?: () => void;
  onBlur?: () => void;
  placeholder?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function highlightCode(source: string, lang: "tsx" | "html"): string {
  const escaped = escapeHtml(source);
  if (lang === "html") {
    return escaped.replace(
      /(&lt;!--[\s\S]*?--&gt;|&lt;\/?[A-Za-z][A-Za-z0-9-]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?<=\s)[a-zA-Z_:][-a-zA-Z0-9_:.]*(?=\s*=))/g,
      (match) => {
        if (match.startsWith("&lt;!--")) {
          return `<span class="text-ink-muted italic">${match}</span>`;
        }
        if (match.startsWith("&lt;")) {
          return `<span class="text-brand-strong">${match}</span>`;
        }
        if (match.startsWith('"') || match.startsWith("'")) {
          return `<span class="text-ink-dim">${match}</span>`;
        }
        return `<span class="text-component">${match}</span>`;
      }
    );
  }
  return escaped.replace(
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:import|export|from|default|function|return|const|let|var|if|else|for|while|switch|case|break|continue|type|interface|as|new|typeof|true|false|null|undefined|async|await)\b|\b\d+(?:\.\d+)?\b|&lt;\/?[A-Za-z][A-Za-z0-9_.]*)/g,
    (match) => {
      if (match.startsWith("//") || match.startsWith("/*")) {
        return `<span class="text-ink-muted italic">${match}</span>`;
      }
      if (match.startsWith('"') || match.startsWith("'") || match.startsWith("`")) {
        return `<span class="text-ink-dim">${match}</span>`;
      }
      if (match.startsWith("&lt;")) {
        return `<span class="text-component">${match}</span>`;
      }
      if (/^\d/.test(match)) {
        return `<span class="text-brand-strong">${match}</span>`;
      }
      return `<span class="text-brand-strong">${match}</span>`;
    }
  );
}

export function CodeHighlightEditor({
  value,
  lang,
  onChange,
  onApply,
  onBlur,
  placeholder
}: CodeHighlightEditorProps) {
  const preRef = useRef<HTMLPreElement | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);

  const syncScroll = () => {
    const ta = taRef.current;
    const pre = preRef.current;
    if (!ta || !pre) return;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || (e as unknown as { keyCode: number }).keyCode === 229) return;
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      onApply?.();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      const ta = e.currentTarget as HTMLTextAreaElement;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = value.slice(0, start) + "  " + value.slice(end);
      onChange(next);
      requestAnimationFrame(() => {
        ta.selectionStart = ta.selectionEnd = start + 2;
      });
    }
  };

  const highlighted = highlightCode(value, lang) + (value.endsWith("\n") ? " " : "");

  return (
    <div className="relative flex-1 min-h-0 bg-inset overflow-hidden select-text">
      <pre
        ref={preRef}
        aria-hidden="true"
        className="absolute inset-0 m-0 p-3 font-mono text-code leading-relaxed whitespace-pre overflow-hidden pointer-events-none text-ink"
        dangerouslySetInnerHTML={{ __html: highlighted }}
      />
      <textarea
        ref={taRef}
        value={value}
        placeholder={placeholder}
        spellcheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onScroll={syncScroll}
        onBlur={onBlur}
        onInput={(e) => {
          onChange((e.currentTarget as HTMLTextAreaElement).value);
          syncScroll();
        }}
        onKeyDown={handleKeyDown as any}
        className="relative w-full h-full m-0 p-3 bg-transparent font-mono text-code leading-relaxed whitespace-pre overflow-auto resize-none focus:outline-none text-transparent caret-ink selection:bg-brand-wash"
      />
    </div>
  );
}
