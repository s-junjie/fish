import { useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { slotFromPointerY } from "../../core/dsl/paint-stack";

export interface StackDragUi {
  fromUi: number;
  slot: number;
  x: number;
  y: number;
  width: number;
  swatch: string;
  label: string;
}

interface StackDragParams<T> {
  listRef: RefObject<HTMLElement | null>;
  rowAttr: string;
  ghostFor: (uiIndex: number) => { swatch: string; label: string };
  onCommit: (fromUi: number, insertBeforeUi: number) => void;
}

export function usePaintStackDrag<T>({
  listRef,
  rowAttr,
  ghostFor,
  onCommit
}: StackDragParams<T>) {
  const [dragUi, setDragUi] = useState<StackDragUi | null>(null);

  const ghostRef = useRef(ghostFor);
  ghostRef.current = ghostFor;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  const slotAt = (clientY: number): number => {
    const els = listRef.current?.querySelectorAll<HTMLElement>(`[${rowAttr}]`);
    if (!els || els.length === 0) return 0;
    const centers = Array.from(els, (el) => {
      const b = el.getBoundingClientRect();
      return b.top + b.height / 2;
    });
    return slotFromPointerY(centers, clientY);
  };

  const beginDrag = (uiIndex: number, e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = listRef.current?.getBoundingClientRect();
    const fromUi = uiIndex;
    setDragUi({
      fromUi: uiIndex,
      slot: uiIndex,
      x: e.clientX,
      y: e.clientY,
      width: rect?.width ?? 220,
      ...ghostRef.current(uiIndex)
    });

    const detach = () => {
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };

    const onMove = (e: PointerEvent) => {
      const slot = slotAt(e.clientY);
      setDragUi((cur) =>
        cur && cur.slot === slot && cur.x === e.clientX && cur.y === e.clientY
          ? cur
          : cur
          ? { ...cur, slot, x: e.clientX, y: e.clientY }
          : cur
      );
    };

    const onUp = (e: PointerEvent) => {
      detach();
      setDragUi(null);
      commitRef.current(fromUi, slotAt(e.clientY));
    };

    const onCancel = () => {
      detach();
      setDragUi(null);
    };

    document.body.style.cursor = "grabbing";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  };
  return { dragUi, beginDrag };
}
