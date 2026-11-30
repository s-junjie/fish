import { DesignElement } from "../../core/dsl/types";
import { ScrubInput } from "../ScrubInput";
import { Section } from "./SectionHeader";
import { t } from "../../i18n";
import { resolveAcross } from "./mixed";
import {
  DraftingCompass,
  Radius,
  RotateCw,
  BetweenHorizontalStart,
  Star
} from "lucide-react";

type LooseShape = { [field: string]: unknown };

interface ShapeGeometrySectionProps {
  elements: DesignElement[];
  showPolygonSides?: boolean;
  stateModified?: boolean;
  onMutate: (updater: (el: DesignElement) => DesignElement) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

export function ShapeGeometrySection({
  elements,
  showPolygonSides = false,
  stateModified = false,
  onMutate,
  onDragStart,
  onDragEnd
}: ShapeGeometrySectionProps) {
  const isEllipse = elements.length > 0 && elements.every((el) => el.type === "ellipse");
  const isStar = elements.length > 0 && elements.every((el) => el.type === "star");
  const isPolygon = elements.length > 0 && elements.every((el) => el.type === "polygon");

  const num = (read: (el: DesignElement) => number) => resolveAcross(elements, read);
  const numberAt = (el: DesignElement, key: string, fallback: number) => {
    const v = (el as unknown as LooseShape)[key];
    return typeof v === "number" ? v : fallback;
  };
  const sweep = num((el) => numberAt(el, "sweep", 360));
  const ellipseInner = num((el) => numberAt(el, "innerRadius", 0));
  const startAngle = num((el) => numberAt(el, "startAngle", 0));
  const gap = num((el) => numberAt(el, "gap", 0));
  const points = num((el) => numberAt(el, "points", 5));
  const sides = num((el) => numberAt(el, "sides", 5));
  const starInner = num((el) => numberAt(el, "innerRadius", 0.382));
  if (!isEllipse && !isStar && !(isPolygon && showPolygonSides)) return null;

  return (
    <>
      {isEllipse && (
        <Section id="shape" title={t("shape.title")} modified={stateModified} data-inspector-section="shape">
          <div className="grid grid-cols-2 gap-1">
            <ScrubInput
              label={<DraftingCompass size={11} />}
              value={sweep.mixed ? undefined : Math.round(sweep.value)}
              mixed={sweep.mixed}
              min={0}
              max={360}
              title={t("shape.sweep")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onMutate((el) => (el.type === "ellipse" ? { ...el, sweep: v } : el))}
            />
            <ScrubInput
              label={<Radius size={11} />}
              value={ellipseInner.mixed ? undefined : Math.round(ellipseInner.value * 100)}
              mixed={ellipseInner.mixed}
              min={0}
              max={99}
              title={t("shape.innerRadius")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onMutate((el) => (el.type === "ellipse" ? { ...el, innerRadius: v / 100 } : el))}
            />
          </div>

          <div className="grid grid-cols-2 gap-1">
            <ScrubInput
              label={<RotateCw size={11} />}
              value={startAngle.mixed ? undefined : Math.round(startAngle.value)}
              mixed={startAngle.mixed}
              min={0}
              max={360}
              title={t("shape.startAngle")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onMutate((el) => (el.type === "ellipse" ? { ...el, startAngle: v } : el))}
            />
            <ScrubInput
              label={<BetweenHorizontalStart size={11} />}
              value={gap.mixed ? undefined : Math.round(gap.value)}
              mixed={gap.mixed}
              min={0}
              max={180}
              title={t("shape.gap")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) => onMutate((el) => (el.type === "ellipse" ? { ...el, gap: v } : el))}
            />
          </div>
        </Section>
      )}

      {isStar && (
        <Section id="shape" title={t("shape.title")} modified={stateModified} data-inspector-section="shape">
          <div className="grid grid-cols-2 gap-1">
            <ScrubInput
              label={<Star size={11} />}
              value={points.mixed ? undefined : Math.round(points.value)}
              mixed={points.mixed}
              min={3}
              max={60}
              title={t("shape.points")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) =>
                onMutate((el) => (el.type === "star" ? { ...el, points: Math.round(v) } : el))
              }
            />
            <ScrubInput
              label={<Radius size={11} />}
              value={starInner.mixed ? undefined : Math.round(starInner.value * 100)}
              mixed={starInner.mixed}
              min={0}
              max={99}
              title={t("shape.starInnerRadius")}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onChange={(v) =>
                onMutate((el) => (el.type === "star" ? { ...el, innerRadius: v / 100 } : el))
              }
            />
          </div>
        </Section>
      )}

      {isPolygon && showPolygonSides && (
        <Section id="shape" title={t("shape.title")} modified={stateModified} data-inspector-section="shape">
          <ScrubInput
            label={t("stack.sides")}
            value={sides.mixed ? undefined : Math.round(sides.value)}
            mixed={sides.mixed}
            min={3}
            max={60}
            title={t("shape.sides")}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(v) =>
              onMutate((el) => (el.type === "polygon" ? { ...el, sides: Math.round(v) } : el))
            }
          />
        </Section>
      )}
    </>
  );
}