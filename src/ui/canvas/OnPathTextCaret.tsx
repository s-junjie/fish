import { useRef, useState } from "preact/hooks";
import type { TextEditRange } from "../../core/interactions/text-spans";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";

export interface OnPathCaretPos {
  x: number;
  y: number;
  rot: number;
}

export function hitTestOnPathCharIndex(
  textNode: SVGTextElement | null,
  clientX: number,
  clientY: number,
  fontSize: number
): number | null {
  if (!textNode || typeof textNode.getNumberOfChars !== "function") return null;
  let count = 0;
  try {
    count = textNode.getNumberOfChars();
  } catch {
    return null;
  }
  if (count <= 0) return 0;

  let localX = clientX;
  let localY = clientY;
  if (typeof textNode.getScreenCTM === "function") {
    try {
      const ctm = textNode.getScreenCTM();
      if (ctm) {
        const inv = ctm.inverse();
        localX = inv.a * clientX + inv.c * clientY + inv.e;
        localY = inv.b * clientX + inv.d * clientY + inv.f;
      }
    } catch {
      return null;
    }
  }

  let bestIdx = 0;
  let bestDist2 = Infinity;
  let bestMidX = 0;
  let bestMidY = 0;
  let bestTx = 1;
  let bestTy = 0;

  for (let i = 0; i < count; i++) {
    try {
      const start = textNode.getStartPositionOfChar(i);
      const end = textNode.getEndPositionOfChar(i);
      const rot = textNode.getRotationOfChar(i);
      const rad = ((Number.isFinite(rot) ? rot : 0) * Math.PI) / 180;
      const upX = Math.sin(rad);
      const upY = -Math.cos(rad);
      const midX = (start.x + end.x) * 0.5 + upX * fontSize * 0.35;
      const midY = (start.y + end.y) * 0.5 + upY * fontSize * 0.35;
      const dx = localX - midX;
      const dy = localY - midY;
      const dist2 = dx * dx + dy * dy;
      if (dist2 < bestDist2) {
        bestDist2 = dist2;
        bestIdx = i;
        bestMidX = midX;
        bestMidY = midY;
        const tx = end.x - start.x;
        const ty = end.y - start.y;
        if (tx * tx + ty * ty > 1e-4) {
          bestTx = tx;
          bestTy = ty;
        } else {
          bestTx = Math.cos(rad);
          bestTy = Math.sin(rad);
        }
      }
    } catch {}
  }

  const dot = (localX - bestMidX) * bestTx + (localY - bestMidY) * bestTy;
  return dot >= 0 ? bestIdx + 1 : bestIdx;
}

export function measureOnPathCaret(
  textNode: SVGTextElement | null,
  inputNode: HTMLTextAreaElement | null,
  guidePathId: string,
  startOffset: number,
  fontSize: number,
  fallbackX: number,
  fallbackY: number
): OnPathCaretPos {
  if (textNode && typeof textNode.getNumberOfChars === "function") {
    try {
      const count = textNode.getNumberOfChars();
      if (count > 0) {
        const rawIdx = inputNode
          ? inputNode.selectionDirection === "backward"
            ? (inputNode.selectionStart ?? count)
            : (inputNode.selectionEnd ?? count)
          : count;
        const idx = Math.max(0, Math.min(count, rawIdx));
        const pos =
          idx < count
            ? textNode.getStartPositionOfChar(idx)
            : textNode.getEndPositionOfChar(count - 1);
        const rot = textNode.getRotationOfChar(idx < count ? idx : count - 1);
        if (Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          return { x: pos.x, y: pos.y, rot: Number.isFinite(rot) ? rot : 0 };
        }
      }
    } catch {}
  }
  if (typeof document !== "undefined") {
    const path = document.getElementById(guidePathId) as SVGPathElement | null;
    if (path && typeof path.getTotalLength === "function") {
      try {
        const total = path.getTotalLength();
        if (total > 0) {
          const dist = Math.max(0, Math.min(total, (startOffset / 100) * total));
          const p = path.getPointAtLength(dist);
          const p0 = path.getPointAtLength(Math.max(0, dist - 0.5));
          const p1 = path.getPointAtLength(Math.min(total, dist + 0.5));
          const rot = Math.atan2(p1.y - p0.y, p1.x - p0.x) * (180 / Math.PI);
          return { x: p.x, y: p.y, rot: Number.isFinite(rot) ? rot : 0 };
        }
      } catch {}
    }
  }
  return { x: fallbackX, y: fallbackY + fontSize * 0.85, rot: 0 };
}

export interface OnPathTextInputProps {
  textRef: { current: SVGTextElement | null };
  inputRef: { current: HTMLTextAreaElement | null };
  fontSize: number;
  draft: string;
  typography: Record<string, unknown>;
  onChangeDraft: (value: string, edit?: TextEditRange) => void;
  onSelectRange?: (range: { start: number; end: number }) => void;
  onCommit: () => void;
  onCancel: () => void;
}

export function OnPathTextInput({
  textRef,
  inputRef,
  fontSize,
  draft,
  typography,
  onChangeDraft,
  onSelectRange,
  onCommit,
  onCancel
}: OnPathTextInputProps) {
  const isComposingRef = useRef(false);
  const justComposedRef = useRef(false);
  const compositionRangeRef = useRef<TextEditRange | null>(null);
  const textRefLatest = useRef(textRef);
  textRefLatest.current = textRef;
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;

  const assignRef = useRefEffect<HTMLTextAreaElement>((node) => {
    inputRef.current = node;
    return () => {
      if (inputRef.current === node) inputRef.current = null;
    };
  });
  const syncDraftRef = useRefEffect<HTMLTextAreaElement>(
    (node) => {
      if (!isComposingRef.current && node.value !== draft) node.value = draft;
    },
    [draft]
  );
  const textareaRef = mergeRefs(assignRef, syncDraftRef);

  const reportSelection = (target: HTMLTextAreaElement) => {
    if (isComposingRef.current) return;
    const start = target.selectionStart ?? 0;
    const end = target.selectionEnd ?? start;
    onSelectRange?.({ start: Math.min(start, end), end: Math.max(start, end) });
  };

  const handleMouseDown = (e: MouseEvent) => {
    e.stopPropagation();
    const target = e.currentTarget as HTMLTextAreaElement;
    if (e.detail >= 3) {
      e.preventDefault();
      target.focus();
      target.setSelectionRange(0, target.value.length);
      reportSelection(target);
      return;
    }
    const idx = hitTestOnPathCharIndex(
      textRefLatest.current.current,
      e.clientX,
      e.clientY,
      fontSizeRef.current
    );
    if (idx === null) return;
    e.preventDefault();
    target.focus();
    const clamped = Math.max(0, Math.min(target.value.length, idx));
    const anchor = e.shiftKey
      ? target.selectionDirection === "backward"
        ? (target.selectionEnd ?? clamped)
        : (target.selectionStart ?? clamped)
      : clamped;
    const setRange = (cur: number) => {
      const next = Math.max(0, Math.min(target.value.length, cur));
      target.setSelectionRange(
        Math.min(anchor, next),
        Math.max(anchor, next),
        next < anchor ? "backward" : "forward"
      );
      reportSelection(target);
    };
    setRange(clamped);

    const onMove = (ev: MouseEvent) => {
      const nextIdx = hitTestOnPathCharIndex(
        textRefLatest.current.current,
        ev.clientX,
        ev.clientY,
        fontSizeRef.current
      );
      if (nextIdx !== null) setRange(nextIdx);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <textarea
      ref={textareaRef}
      name="canvas-text"
      defaultValue={draft}
      onCompositionStart={(e) => {
        isComposingRef.current = true;
        justComposedRef.current = false;
        const target = e.currentTarget;
        const start = target.selectionStart ?? 0;
        const end = target.selectionEnd ?? start;
        compositionRangeRef.current = { start: Math.min(start, end), end: Math.max(start, end) };
      }}
      onCompositionEnd={(e) => {
        isComposingRef.current = false;
        justComposedRef.current = true;
        queueMicrotask(() => {
          justComposedRef.current = false;
        });
        const range = compositionRangeRef.current;
        compositionRangeRef.current = null;
        const target = e.currentTarget;
        onChangeDraft(target.value, range ?? undefined);
        reportSelection(target);
      }}
      onInput={(e) => {
        if (justComposedRef.current) {
          justComposedRef.current = false;
          return;
        }
        if (isComposingRef.current || (e as any).isComposing) return;
        const target = e.currentTarget;
        onChangeDraft(target.value);
        reportSelection(target);
      }}
      onSelect={(e) => reportSelection(e.currentTarget)}
      onMouseUp={(e) => reportSelection(e.currentTarget)}
      onKeyUp={(e) => reportSelection(e.currentTarget)}
      onMouseDown={handleMouseDown}
      onClick={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (
          isComposingRef.current ||
          (e as any).nativeEvent?.isComposing ||
          (e as any).isComposing ||
          e.keyCode === 229
        ) {
          return;
        }
        if (e.key === "Enter") {
          if (e.shiftKey && !e.metaKey && !e.ctrlKey) return;
          e.preventDefault();
          onCommit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      onBlur={onCommit}
      style={{
        ...typography,
        color: "transparent",
        caretColor: "transparent",
        background: "transparent",
        opacity: 0,
        overflow: "hidden",
        border: "none",
        outline: "none",
        resize: "none",
        position: "absolute",
        left: 0,
        top: 0,
        width: "100%",
        height: "100%",
        padding: 0,
        margin: 0,
        whiteSpace: "pre",
        cursor: "text"
      }}
    />
  );
}

export interface OnPathTextCaretProps {
  textRef: { current: SVGTextElement | null };
  inputRef: { current: HTMLTextAreaElement | null };
  guidePathId: string;
  startOffset: number;
  draft: string;
  fontSize: number;
  caretColor: string;
  zoom: number;
  fallbackX: number;
  fallbackY: number;
}

export function OnPathTextCaret(props: OnPathTextCaretProps) {
  const latestRef = useRef(props);
  latestRef.current = props;
  const [caret, setCaret] = useState<OnPathCaretPos | null>(null);

  const syncCaret = () => {
    const p = latestRef.current;
    const next = measureOnPathCaret(
      p.textRef.current,
      p.inputRef.current,
      p.guidePathId,
      p.startOffset,
      p.fontSize,
      p.fallbackX,
      p.fallbackY
    );
    setCaret((prev) =>
      prev &&
      Math.abs(prev.x - next.x) < 0.05 &&
      Math.abs(prev.y - next.y) < 0.05 &&
      Math.abs(prev.rot - next.rot) < 0.05
        ? prev
        : next
    );
  };

  const caretHost = useRefEffect<SVGGElement>(
    () => {
      syncCaret();
      const raf = requestAnimationFrame(syncCaret);
      const onUpdate = () => syncCaret();
      const onPointerUpdate = () => requestAnimationFrame(syncCaret);
      document.addEventListener("selectionchange", onUpdate);
      document.addEventListener("keyup", onUpdate);
      document.addEventListener("mousedown", onPointerUpdate);
      document.addEventListener("mousemove", onPointerUpdate);
      document.addEventListener("mouseup", onUpdate);
      return () => {
        cancelAnimationFrame(raf);
        document.removeEventListener("selectionchange", onUpdate);
        document.removeEventListener("keyup", onUpdate);
        document.removeEventListener("mousedown", onPointerUpdate);
        document.removeEventListener("mousemove", onPointerUpdate);
        document.removeEventListener("mouseup", onUpdate);
      };
    },
    [props.draft, props.fontSize, props.startOffset, props.guidePathId]
  );

  const strokeWidth = Math.max(1.5, 1.5 / Math.max(0.25, props.zoom));
  return (
    <g ref={caretHost} data-onpath-caret="true" style={{ pointerEvents: "none" }}>
      {caret && (
        <line
          transform={`translate(${caret.x}, ${caret.y}) rotate(${caret.rot})`}
          x1={0}
          y1={-props.fontSize * 0.85}
          x2={0}
          y2={props.fontSize * 0.2}
          stroke={props.caretColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        >
          <animate
            attributeName="opacity"
            values="1;1;0;0"
            keyTimes="0;0.5;0.501;1"
            dur="1.06s"
            repeatCount="indefinite"
          />
        </line>
      )}
    </g>
  );
}
