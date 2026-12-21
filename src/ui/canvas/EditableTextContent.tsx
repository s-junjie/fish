import { Fragment } from "preact";
import { useRef, useState, useLayoutEffect } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { TextElement, Paint } from "../../core/dsl/types";
import { buildCssGradient } from "../../core/geometry/gradient-utils";
import { resolveDynamicLineHeight, resolveLetterSpacing } from "../../core/compile";
import { textDecorationCss, effectiveDecoration } from "../../core/dsl/text-decoration";
import { resolveStack } from "../../core/font-stack";
import type { TextEditRange } from "../../core/interactions/text-spans";
import {
  dropOwnSentinel,
  getEditableText,
  getInputTargetOffsets,
  getTextSelectionOffsets,
  setTextSelectionOffsets,
  TRAILING_SENTINEL
} from "./text-dom-selection";
import { NodeRenderContext } from "./NodeRenderContext";

export interface EditableTextContentProps {
  el: TextElement;
  isEditingText: boolean;
  ctx: NodeRenderContext;
  typography: any;
  textClamp?: Record<string, unknown>;
  maxFontSize: number;
  isGradientText: boolean;
  topFill: Paint | null;
  patternBackground?: string;
  textFill: string;
  caretColor: string;
  primaryStroke: boolean;
  textStrokeWidth: number;
  textStrokeColor: string;
  noSoftWrap?: boolean;
}

const SPLICE_INPUT_TYPES = /^(insert|delete)/;

const TAB_STOP = 4;
const INDENT_CHAR = "\u00a0";

function indentAt(text: string, caret: number): string {
  const column = caret - (text.lastIndexOf("\n", caret - 1) + 1);
  const width = TAB_STOP - (((column % TAB_STOP) + TAB_STOP) % TAB_STOP);
  return INDENT_CHAR.repeat(width);
}

function leadingIndent(text: string, lineStart: number): number {
  let n = 0;
  while (n < TAB_STOP && (text[lineStart + n] === INDENT_CHAR || text[lineStart + n] === " ")) n += 1;
  return n;
}

const SPAN_KEY_KEYS = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "color",
  "textDecoration"
] as const;

export function EditableTextContent({
  el,
  isEditingText,
  ctx,
  typography,
  textClamp,
  maxFontSize,
  isGradientText,
  topFill,
  patternBackground,
  textFill,
  caretColor,
  primaryStroke,
  textStrokeWidth,
  textStrokeColor,
  noSoftWrap
}: EditableTextContentProps) {
  const savedSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const justComposedRef = useRef(false);
  const compositionRangeRef = useRef<{ start: number; end: number } | null>(null);
  const [domEpoch, setDomEpoch] = useState(0);
  const isEditingRef = useRef(isEditingText);
  isEditingRef.current = isEditingText;

  const pendingEditRef = useRef<TextEditRange | null>(null);

  useLayoutEffect(() => {
    const node = rootRef.current;
    const s = savedSelectionRef.current;
    if (!isEditingText || !node || !s) return;
    const current = getTextSelectionOffsets(node);
    if (current && current.start === s.start && current.end === s.end) return;
    setTextSelectionOffsets(node, s.start, s.end);
  });

  useLayoutEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    for (const br of Array.from(node.querySelectorAll("br"))) br.remove();
  });

  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const elRef = useRef(el);
  elRef.current = el;

  const saveSel = (sel: { start: number; end: number }) => {
    const prev = savedSelectionRef.current;
    if (prev && prev.start === sel.start && prev.end === sel.end) return;
    savedSelectionRef.current = sel;
    ctxRef.current.onTextSelect?.(sel);
  };

  const saveSelectionAfterHistory = (text: string) => {
    const node = rootRef.current;
    const cur = node ? getTextSelectionOffsets(node) : null;
    const at = Math.min(cur?.start ?? text.length, text.length);
    saveSel({ start: at, end: at });
  };

  const applyModelEdit = (range: { start: number; end: number }, inserted: string) => {
    const current = ctxRef.current.canvasTextDraft ?? elRef.current.content ?? "";
    const from = Math.min(Math.max(0, range.start), current.length);
    const to = Math.min(Math.max(from, range.end), current.length);
    const caret = from + inserted.length;
    saveSel({ start: caret, end: caret });
    ctxRef.current.setCanvasTextDraft(current.slice(0, from) + inserted + current.slice(to), {
      start: from,
      end: to
    });
  };

  const textHost = useRefEffect<HTMLDivElement>((node) => {
    rootRef.current = node;
    if (isEditingText) (ctx.canvasTextInputRef as any).current = node;
    const onBeforeInput = (e: InputEvent) => {
      pendingEditRef.current = null;
      justComposedRef.current = false;
      if (!isEditingRef.current) return;
      if (isComposingRef.current || e.isComposing) return;
      const type = e.inputType || "";
      if (!SPLICE_INPUT_TYPES.test(type)) return;
      const range = getInputTargetOffsets(node, e.getTargetRanges?.() ?? null);
      pendingEditRef.current = range;

      const runs = elRef.current.spans;
      if (!runs || runs.length === 0 || !range) return;
      const inserted = type.startsWith("insert") ? (e.data ?? "") : "";
      if (type.startsWith("insert") && !inserted) return;
      e.preventDefault();
      applyModelEdit(range, inserted);
    };
    const onSelectionChange = () => {
      if (!isEditingRef.current) return;
      const sel = getTextSelectionOffsets(node);
      if (sel) saveSel(sel);
    };
    node.addEventListener("beforeinput", onBeforeInput as EventListener);
    if (isEditingText) {
      document.addEventListener("selectionchange", onSelectionChange);
    }
    return () => {
      node.removeEventListener("beforeinput", onBeforeInput as EventListener);
      if (isEditingText) {
        document.removeEventListener("selectionchange", onSelectionChange);
      }
    };
  }, [isEditingText]);

  const handleSelection = (target: HTMLElement) => {
    if (!isEditingText) return;
    const sel = getTextSelectionOffsets(target);
    if (sel) saveSel(sel);
  };

  const draftOf = (raw: string): string =>
    dropOwnSentinel(raw.replace(/\r\n/g, "\n"), ctx.canvasTextDraft ?? "");

  const handleInput = (target: HTMLElement) => {
    handleSelection(target);
    const edit = pendingEditRef.current;
    pendingEditRef.current = null;
    ctx.setCanvasTextDraft(draftOf(getEditableText(target)), edit ?? undefined);
  };

  const insertText = (inserted: string) => {
    const node = rootRef.current;
    const sel = node ? getTextSelectionOffsets(node) : null;
    const length = (ctx.canvasTextDraft ?? el.content ?? "").length;
    applyModelEdit({ start: sel?.start ?? length, end: sel?.end ?? length }, inserted);
  };

  const stopIfEditing = (e: MouseEvent) => isEditingText && e.stopPropagation();

  const runKeySeen = new Map<string, number>();
  const runKey = (style: Record<string, unknown> | undefined): string => {
    const sig = SPAN_KEY_KEYS.map((k) => `${k}=${JSON.stringify((style as any)?.[k] ?? null)}`).join(",");
    const n = runKeySeen.get(sig) ?? 0;
    runKeySeen.set(sig, n + 1);
    return `${sig}#${n}`;
  };

  const needsSentinel = Boolean(isEditingText && (ctx.canvasTextDraft || "").endsWith("\n"));
  const withTrailingSentinel = (text: string): string =>
    needsSentinel ? text + TRAILING_SENTINEL : text;

  return (
    <div
      ref={textHost}
      contentEditable={isEditingText}
      tabIndex={isEditingText ? 0 : undefined}
      onCompositionStart={(e) => {
        isComposingRef.current = true;
        justComposedRef.current = false;
        compositionRangeRef.current = getTextSelectionOffsets(e.currentTarget);
      }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        pendingEditRef.current = compositionRangeRef.current;
        compositionRangeRef.current = null;
        const target = e.currentTarget;
        handleInput(target);
        target.textContent = "";
        justComposedRef.current = true;
        queueMicrotask(() => { justComposedRef.current = false; });
        setDomEpoch((n) => n + 1);
      }}
      onInput={(e) => {
        if (justComposedRef.current) {
          justComposedRef.current = false;
          return;
        }
        if (!isComposingRef.current && !(e as any).isComposing) handleInput(e.currentTarget);
      }}
      onMouseUp={(e) => handleSelection(e.currentTarget)}
      onKeyUp={(e) => handleSelection(e.currentTarget)}
      onKeyDown={(e) => {
        if (isComposingRef.current || (e as any).isComposing) return;
        if ((e.metaKey || e.ctrlKey) && (e.key === "z" || e.key === "Z")) {
          e.preventDefault();
          const next = e.shiftKey
            ? ctx.onRedoCanvasText?.()
            : ctx.onUndoCanvasText?.();
          if (typeof next === "string") saveSelectionAfterHistory(next);
          return;
        }
        if ((e.metaKey || e.ctrlKey) && (e.key === "y" || e.key === "Y")) {
          e.preventDefault();
          const next = ctx.onRedoCanvasText?.();
          if (typeof next === "string") saveSelectionAfterHistory(next);
          return;
        }
        if (e.key === "Enter" || e.code === "Enter") {
          e.preventDefault();
          if (e.metaKey || e.ctrlKey) ctx.onCommitCanvasText();
          else insertText("\n");
        } else if (e.key === "Backspace") {
          const node = rootRef.current;
          const sel = node ? getTextSelectionOffsets(node) : null;
          const cur = ctx.canvasTextDraft || "";
          if (sel && sel.start === sel.end && sel.start === cur.length && cur.endsWith("\n")) {
            e.preventDefault();
            saveSel({ start: cur.length - 1, end: cur.length - 1 });
            ctx.setCanvasTextDraft(cur.slice(0, -1), { start: cur.length - 1, end: cur.length });
          }
        } else if (e.key === "Escape") {
          e.preventDefault();
          ctx.onCancelCanvasText();
        } else if (e.key === "Tab") {
          e.preventDefault();
          const node = rootRef.current;
          const sel = node ? getTextSelectionOffsets(node) : null;
          const cur = ctx.canvasTextDraft ?? el.content ?? "";
          const from = sel?.start ?? cur.length;
          const to = sel?.end ?? cur.length;
          const lineStart = cur.lastIndexOf("\n", from - 1) + 1;
          if (e.shiftKey) {
            const drop = leadingIndent(cur, lineStart);
            if (drop === 0) return;
            applyModelEdit({ start: lineStart, end: lineStart + drop }, "");
            const caret = Math.max(lineStart, from - drop);
            saveSel({ start: caret, end: caret });
            return;
          }
          applyModelEdit({ start: from, end: to }, indentAt(cur, from));
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        insertText(e.clipboardData?.getData("text/plain") || "");
      }}
      onDragOver={(e) => { if (isEditingText) e.preventDefault(); }}
      onDrop={(e) => {
        if (!isEditingText) return;
        e.preventDefault();
        e.stopPropagation();
        insertText(e.dataTransfer?.getData("text/plain") || "");
      }}
      onBlur={ctx.onCommitCanvasText}
      onMouseDown={stopIfEditing}
      onDblClick={stopIfEditing}
      style={{
        ...typography,
        ...(noSoftWrap ? { textWrap: "nowrap" as const } : {}),
        lineHeight: `${resolveDynamicLineHeight(maxFontSize, el.style?.lineHeight)}px`,
        ...(patternBackground || (isGradientText && topFill)
          ? {
            background: patternBackground ?? buildCssGradient(topFill!),
            WebkitBackgroundClip: "text",
            backgroundClip: "text",
            WebkitTextFillColor: "transparent",
            color: "transparent"
          }
          : {
            color: textFill,
            caretColor
          }),
        ...(isEditingText && noSoftWrap
          ? { minWidth: "100%", width: "max-content" }
          : { width: "100%" }),
        outline: "none",
        cursor: isEditingText ? "text" : "inherit",
        userSelect: isEditingText ? "text" : "none",
        WebkitTextStroke: primaryStroke ? `${textStrokeWidth}px ${textStrokeColor}` : undefined,
        ...(isEditingText ? {} : (textClamp ?? {}))
      }}
    >
      <Fragment key={domEpoch}>
        {el.spans && el.spans.length > 0 ? (
          el.spans.map((span, sIdx) => {
            const spanStyle = span.style || {};
            const spanColor = spanStyle.color ? spanStyle.color : undefined;
            const last = sIdx === el.spans!.length - 1;
            return (
              <span
                key={runKey(spanStyle)}
                style={{
                  fontFamily: spanStyle.fontFamily ? resolveStack(spanStyle.fontFamily) : undefined,
                  fontSize: spanStyle.fontSize ? `${spanStyle.fontSize}px` : undefined,
                  fontWeight: spanStyle.fontWeight,
                  fontStyle: spanStyle.fontStyle,
                  letterSpacing:
                    spanStyle.letterSpacing !== undefined
                      ? `${resolveLetterSpacing(spanStyle.fontSize ?? (el.style?.fontSize || 24), spanStyle.letterSpacing)}px`
                      : undefined,
                  color: spanColor,
                  textDecoration: textDecorationCss(effectiveDecoration(spanStyle.textDecoration, el.style?.textDecoration))
                }}
              >
                {last && needsSentinel ? withTrailingSentinel(span.text) : span.text}
              </span>
            );
          })
        ) : isEditingText ? (
          withTrailingSentinel(ctx.canvasTextDraft)
        ) : (
          el.content
        )}
      </Fragment>
    </div>
  );
}
