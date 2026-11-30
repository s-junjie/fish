import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { DesignDocument, DesignElement, Interaction } from "../../core/dsl/types";
import { PresentationFrame } from "../../core/presentation/frames";
import type { SlidePaint } from "../../core/presentation/animate";
import { planPresentWheel, planScrollTo } from "../../core/presentation/scroll";
import { mapElements } from "../../core/geometry/tree-edit";
import type { PresentFitResult, PresentViewport } from "./presentScale";

interface PresentScrollArgs {
  elements: DesignElement[];
  doc: DesignDocument;
  frame: PresentationFrame | null;
  fit: PresentFitResult | null;
  paint: SlidePaint;
  viewport: PresentViewport;
  resetKey: string;
}

type Offsets = Record<string, { x: number; y: number }>;

interface ScrollView {
  epoch: number;
  y: number;
  offsets: Offsets;
}

const EMPTY_OFFSETS: Offsets = {};

const SCROLL_TO_DURATION_MS = 260;

function easeInOutCubic(raw: number): number {
  return raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
}

export function usePresentScroll({ elements, doc, frame, fit, paint, viewport, resetKey }: PresentScrollArgs) {
  const [view, setView] = useState<ScrollView>(() => ({ epoch: 0, y: 0, offsets: EMPTY_OFFSETS }));
  const offsetsRef = useRef<Offsets>(view.offsets);
  const slideRef = useRef(0);
  const wheelRef = useRef({ dx: 0, dy: 0, x: 0, y: 0, frame: 0 });
  const animRef = useRef(0);
  const keyRef = useRef(resetKey);
  const epochRef = useRef(0);

  if (keyRef.current !== resetKey) {
    keyRef.current = resetKey;
    epochRef.current += 1;
    offsetsRef.current = {};
    slideRef.current = 0;
  }
  const current = view.epoch === epochRef.current;
  const slideY = current ? view.y : 0;
  const containerScrolls = current ? view.offsets : EMPTY_OFFSETS;

  const cancelAnim = useCallback(() => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }
  }, []);

  const maxSlideY = fit && frame ? Math.max(0, frame.bounds.height * fit.zoom - viewport.height) : 0;

  const scrolledElements = useMemo(() => {
    if (Object.keys(containerScrolls).length === 0) return elements;
    return mapElements(elements, (el) => {
      const s = containerScrolls[el.id];
      if (s) {
        return { ...el, scrollX: s.x, scrollY: s.y };
      }
      return el;
    });
  }, [elements, containerScrolls]);

  const flushWheel = useCallback(() => {
    cancelAnim();
    const pending = wheelRef.current;
    pending.frame = 0;
    const dx = pending.dx;
    const dy = pending.dy;
    pending.dx = 0;
    pending.dy = 0;
    if ((dx === 0 && dy === 0) || !fit || !frame) return;

    const plan = planPresentWheel({
      elements: scrolledElements,
      doc,
      point: {
        x: (pending.x - (fit.pan.x + paint.inShift.x)) / fit.zoom,
        y: (pending.y - (fit.pan.y - slideRef.current + paint.inShift.y)) / fit.zoom
      },
      delta: { x: dx, y: dy },
      offsets: offsetsRef.current,
      slideY: slideRef.current,
      maxSlideY
    });

    if (plan.kind === "container") {
      offsetsRef.current = { ...offsetsRef.current, [plan.id]: { x: plan.x, y: plan.y } };
      setView({ epoch: epochRef.current, y: slideRef.current, offsets: offsetsRef.current });
    } else if (plan.kind === "slide") {
      slideRef.current = plan.y;
      setView({ epoch: epochRef.current, y: plan.y, offsets: offsetsRef.current });
    }
  }, [cancelAnim, doc, fit, frame, paint, scrolledElements, maxSlideY]);

  const queueWheel = useCallback(
    (dx: number, dy: number, x: number, y: number) => {
      const pending = wheelRef.current;
      pending.dx += dx;
      pending.dy += dy;
      pending.x = x;
      pending.y = y;
      if (!pending.frame) pending.frame = requestAnimationFrame(flushWheel);
    },
    [flushWheel]
  );

  const scrollTo = useCallback(
    (interaction: Interaction) => {
      if (!frame || !fit || !interaction.target) return false;
      const plan = planScrollTo({
        elements: frame.elements,
        doc,
        targetId: interaction.target,
        offset: interaction.offset,
        slideBounds: frame.bounds,
        zoom: fit.zoom,
        maxSlideY
      });
      if (!plan) return false;
      if (plan.kind === "noop") return true;

      cancelAnim();
      const startTime = performance.now();
      const epoch = epochRef.current;

      if (plan.kind === "container") {
        const start = offsetsRef.current[plan.id] ?? { x: 0, y: 0 };
        const tick = (now: number) => {
          if (epochRef.current !== epoch) {
            animRef.current = 0;
            return;
          }
          const raw = Math.min(1, (now - startTime) / SCROLL_TO_DURATION_MS);
          const p = easeInOutCubic(raw);
          const x = start.x + (plan.x - start.x) * p;
          const y = start.y + (plan.y - start.y) * p;
          offsetsRef.current = { ...offsetsRef.current, [plan.id]: { x, y } };
          setView({ epoch, y: slideRef.current, offsets: offsetsRef.current });
          animRef.current = raw < 1 ? requestAnimationFrame(tick) : 0;
        };
        animRef.current = requestAnimationFrame(tick);
        return true;
      }

      const startY = slideRef.current;
      const tick = (now: number) => {
        if (epochRef.current !== epoch) {
          animRef.current = 0;
          return;
        }
        const raw = Math.min(1, (now - startTime) / SCROLL_TO_DURATION_MS);
        const y = startY + (plan.y - startY) * easeInOutCubic(raw);
        slideRef.current = y;
        setView({ epoch, y, offsets: offsetsRef.current });
        animRef.current = raw < 1 ? requestAnimationFrame(tick) : 0;
      };
      animRef.current = requestAnimationFrame(tick);
      return true;
    },
    [cancelAnim, doc, fit, frame, maxSlideY]
  );

  return { slideY, elements: scrolledElements, queueWheel, scrollTo };
}
