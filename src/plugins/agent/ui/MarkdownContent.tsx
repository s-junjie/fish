import type { JSX } from "preact";
import { useMemo, useState } from "../../_host";
import { ChevronDownGlyph, CheckGlyph, CodeGlyph, CopyGlyph } from "../../_shared/glyphs";
import { getStrings } from "../i18n";

function FishDslCard({ page, code }: { page?: string; code: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const blockCount = useMemo(
    () => (code.match(/(?:^|\n)\s*(?::root|#[^\s{]+|@(?:remove|move|duplicate|component|variant|boolean|instance))/g) ?? []).length || 1,
    [code]
  );
  const strings = getStrings();
  const handleCopy = (e: Event) => {
    e.stopPropagation();
    void navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div className="rounded-popover bg-inset border border-rule overflow-hidden my-1">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.isComposing || (e as { keyCode?: number }).keyCode === 229) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-meta font-mono text-ink-dim hover:text-ink cursor-pointer select-none transition-colors"
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <CodeGlyph size={11} className="text-brand-strong shrink-0" />
          <span className="truncate">{strings.dslCodeBlockLabel(blockCount, page)}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center hover:text-ink transition-colors"
          >
            {copied ? <CheckGlyph size={10} className="text-brand-strong" /> : <CopyGlyph size={10} />}
          </button>
          <ChevronDownGlyph
            size={10}
            className={`transition-transform ${open ? "rotate-180" : ""}`}
          />
        </span>
      </div>
      {open && (
        <pre className="p-2.5 border-t border-rule overflow-x-auto text-code font-mono text-ink-dim leading-snug whitespace-pre select-text">
          {code}
        </pre>
      )}
    </div>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };
  return (
    <div className="rounded-popover bg-inset border border-rule overflow-hidden my-1">
      <div className="px-2.5 py-1 border-b border-rule flex items-center justify-between gap-2 text-meta font-mono text-ink-muted select-none">
        <span className="truncate">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-ink transition-colors shrink-0"
        >
          {copied ? <CheckGlyph size={10} className="text-brand-strong" /> : <CopyGlyph size={10} />}
        </button>
      </div>
      <pre className="p-2.5 overflow-x-auto text-code font-mono text-ink-dim leading-snug whitespace-pre select-text">
        {code}
      </pre>
    </div>
  );
}

type InlineHandler = (id: string) => void;
type LabelResolver = (id: string) => string;

const SAFE_URL_RE = /^(https?:\/\/|mailto:)/i;

function renderLayerChip(
  id: string,
  key: number,
  onSelectLayer: InlineHandler,
  resolveLayerLabel?: LabelResolver
): JSX.Element {
  const label = resolveLayerLabel ? resolveLayerLabel(id) : id;
  return (
    <button
      key={key}
      type="button"
      onClick={() => onSelectLayer(id)}
      className="fish-layer-chip inline-flex items-center px-1.5 py-0.5 rounded-swatch bg-brand-wash text-brand-strong font-mono text-code hover:bg-raised transition-colors"
    >
      @{label}
    </button>
  );
}

export function renderUserTextWithMentions(
  text: string,
  onSelectLayer: InlineHandler,
  resolveLayerLabel?: LabelResolver
): Array<string | JSX.Element> {
  if (!text) return [];
  const parts: Array<string | JSX.Element> = [];
  const re = /(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_-]*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(renderLayerChip(m[1], k++, onSelectLayer, resolveLayerLabel));
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function renderInlineMarkdown(
  text: string,
  onSelectLayer: InlineHandler,
  depth = 0,
  resolveLayerLabel?: LabelResolver
): Array<string | JSX.Element> {
  if (!text) return [];
  const parts: Array<string | JSX.Element> = [];
  const re =
    /(`[^`\n]+`)|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*\*([^*\n]+)\*\*\*|\*\*((?:[^*\n]|\*(?!\*))+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|\*([^*\n]+)\*|(?<![A-Za-z0-9_])@([A-Za-z][A-Za-z0-9_-]*)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (m[1]) {
      const inner = tok.slice(1, -1);
      if (/^@[A-Za-z][A-Za-z0-9_-]*$/.test(inner)) {
        parts.push(renderLayerChip(inner.slice(1), k++, onSelectLayer, resolveLayerLabel));
      } else {
        parts.push(
          <code key={k++} className="px-1 py-0.5 rounded-swatch bg-inset font-mono text-code text-ink">
            {inner}
          </code>
        );
      }
    } else if (m[2] && m[3]) {
      if (SAFE_URL_RE.test(m[3])) {
        parts.push(
          <a
            key={k++}
            href={m[3]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-brand-strong underline hover:text-ink transition-colors"
          >
            {depth < 2 ? renderInlineMarkdown(m[2], onSelectLayer, depth + 1, resolveLayerLabel) : m[2]}
          </a>
        );
      } else {
        parts.push(m[2]);
      }
    } else if (m[4]) {
      parts.push(
        <strong key={k++} className="font-semibold italic text-ink">
          {depth < 2 ? renderInlineMarkdown(m[4], onSelectLayer, depth + 1, resolveLayerLabel) : m[4]}
        </strong>
      );
    } else if (m[5] || m[6]) {
      const inner = m[5] ?? m[6];
      parts.push(
        <strong key={k++} className="font-semibold text-ink">
          {depth < 2 ? renderInlineMarkdown(inner, onSelectLayer, depth + 1, resolveLayerLabel) : inner}
        </strong>
      );
    } else if (m[7]) {
      parts.push(
        <del key={k++} className="line-through text-ink-muted">
          {depth < 2 ? renderInlineMarkdown(m[7], onSelectLayer, depth + 1, resolveLayerLabel) : m[7]}
        </del>
      );
    } else if (m[8]) {
      parts.push(
        <em key={k++} className="italic text-ink-dim">
          {depth < 2 ? renderInlineMarkdown(m[8], onSelectLayer, depth + 1, resolveLayerLabel) : m[8]}
        </em>
      );
    } else if (m[9]) {
      parts.push(renderLayerChip(m[9], k++, onSelectLayer, resolveLayerLabel));
    }
    last = m.index + tok.length;
  }

  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function isBlockStarter(line: string, nextLine?: string): boolean {
  const t = line.trim();
  if (!t) return true;
  if (/^```/.test(t)) return true;
  if (/^#{1,6}\s+/.test(t)) return true;
  if (/^([-*_])(\s*\1){2,}$/.test(t)) return true;
  if (/^>\s?/.test(t)) return true;
  if (/^(\s*)([-*+])\s+/.test(line)) return true;
  if (/^(\s*)\d+\.\s+/.test(line)) return true;
  if (t.includes("|") && nextLine && isTableSeparator(nextLine)) return true;
  return false;
}

function renderMarkdownBlocks(
  content: string,
  onSelectLayer: InlineHandler,
  resolveLayerLabel?: LabelResolver
): JSX.Element[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: JSX.Element[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    const fishFence = /^```fish(?:[ \t]+page=(?:"([^"]+)"|'([^']+)'|([^\s`]+)))?\s*$/i.exec(trimmed);
    if (fishFence) {
      const page = fishFence[1] ?? fishFence[2] ?? fishFence[3];
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(<FishDslCard key={key++} page={page} code={codeLines.join("\n")} />);
      continue;
    }

    const fence = /^```([A-Za-z0-9_-]*)\s*$/.exec(trimmed);
    if (fence) {
      const lang = fence[1];
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(<CodeBlock key={key++} lang={lang} code={codeLines.join("\n")} />);
      continue;
    }

    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level === 1
          ? "text-displaySm text-ink mt-2 first:mt-0 leading-snug"
          : level === 2
            ? "text-ui font-semibold text-ink mt-2 first:mt-0 leading-snug"
            : "text-row font-semibold text-ink mt-1.5 first:mt-0 leading-snug";
      blocks.push(
        <div key={key++} className={cls}>
          {renderInlineMarkdown(heading[2].trim(), onSelectLayer, 0, resolveLayerLabel)}
        </div>
      );
      i += 1;
      continue;
    }

    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      blocks.push(<hr key={key++} className="border-t border-rule my-1" />);
      i += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="pl-2.5 border-l-2 border-brand text-ink-dim flex flex-col gap-0.5 my-0.5"
        >
          {quoteLines.map((ql, qi) => (
            <div key={qi}>{renderInlineMarkdown(ql, onSelectLayer, 0, resolveLayerLabel)}</div>
          ))}
        </blockquote>
      );
      continue;
    }

    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim().length > 0) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="overflow-x-auto rounded-ctl border border-rule my-0.5">
          <table className="w-full border-collapse text-code">
            <thead>
              <tr className="bg-inset border-b border-rule">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-2 py-1 text-left font-semibold text-ink">
                    {renderInlineMarkdown(h, onSelectLayer, 0, resolveLayerLabel)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-rule last:border-b-0">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-2 py-1 text-ink-dim align-top">
                      {renderInlineMarkdown(row[ci] ?? "", onSelectLayer, 0, resolveLayerLabel)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const ulMatch = /^(\s*)[-*+]\s+(.+)$/.exec(line);
    if (ulMatch) {
      const items: Array<{ indent: number; text: string }> = [];
      while (i < lines.length) {
        const m = /^(\s*)[-*+]\s+(.+)$/.exec(lines[i]);
        if (!m) break;
        items.push({ indent: m[1].length, text: m[2] });
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="list-disc pl-4 flex flex-col gap-1">
          {items.map((item, li) => (
            <li key={li} className={item.indent >= 2 ? "ml-3 leading-relaxed" : "leading-relaxed"}>
              {renderInlineMarkdown(item.text, onSelectLayer, 0, resolveLayerLabel)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    const olMatch = /^(\s*)(\d+)\.\s+(.+)$/.exec(line);
    if (olMatch) {
      const start = Number(olMatch[2]) || 1;
      const items: Array<{ num: number; text: string; subBullets: string[] }> = [];
      while (i < lines.length) {
        const om = /^(\s*)(\d+)\.\s+(.+)$/.exec(lines[i]);
        if (om) {
          items.push({ num: Number(om[2]) || items.length + 1, text: om[3], subBullets: [] });
          i += 1;
          continue;
        }
        const sub = /^\s*[-*+]\s+(.+)$/.exec(lines[i]);
        if (sub && items.length > 0) {
          items[items.length - 1].subBullets.push(sub[1]);
          i += 1;
          continue;
        }
        break;
      }
      blocks.push(
        <ol key={key++} start={start} className="list-decimal pl-4 flex flex-col gap-1.5">
          {items.map((item, li) => (
            <li key={li} value={item.num} className="leading-relaxed">
              <div>{renderInlineMarkdown(item.text, onSelectLayer, 0, resolveLayerLabel)}</div>
              {item.subBullets.length > 0 && (
                <ul className="list-disc pl-4 mt-1 flex flex-col gap-1">
                  {item.subBullets.map((sb, si) => (
                    <li key={si} className="leading-relaxed">
                      {renderInlineMarkdown(sb, onSelectLayer, 0, resolveLayerLabel)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines[i], lines[i + 1])) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <div key={key++} className="leading-relaxed flex flex-col gap-1">
        {paraLines.map((pl, pi) => (
          <div key={pi}>{renderInlineMarkdown(pl, onSelectLayer, 0, resolveLayerLabel)}</div>
        ))}
      </div>
    );
  }

  return blocks;
}

export function MarkdownContent({
  content,
  onSelectLayer,
  resolveLayerLabel,
  compact = false
}: {
  content: string;
  onSelectLayer: InlineHandler;
  resolveLayerLabel?: LabelResolver;
  compact?: boolean;
}) {
  const rendered = useMemo(
    () => renderMarkdownBlocks(content, onSelectLayer, resolveLayerLabel),
    [content, onSelectLayer, resolveLayerLabel]
  );
  return (
    <div
      data-agent-markdown="true"
      style={{ userSelect: "text" }}
      className={`${compact ? "text-row text-ink-dim gap-2" : "text-ui text-ink gap-2.5"} leading-relaxed flex flex-col break-words select-text`}
    >
      {rendered}
    </div>
  );
}
