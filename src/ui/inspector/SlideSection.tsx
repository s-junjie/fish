import { useMemo } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { DesignDocument, DesignElement, FrameElement, SlideFrameSpec } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { matchSlides } from "../../core/presentation/morph";
import {
  isTopLevelSection,
  isTopLevelSlideHost,
  presentationFrames,
  nextSlideOf
} from "../../core/presentation/frames";
import { resolveSlide } from "../../core/presentation/slide";
import { Section } from "./SectionHeader";
import { CheckRow } from "../CheckRow";
import { SUB_LABEL_CLASS } from "../label-tier";
import { Button } from "../Button";
import { Eye, EyeOff } from "lucide-react";
import { t } from "../../i18n";
import { ROW_DENSE_CLASS, ROW_SPREAD_GAP_CLASS } from "../row-style";
import { TransitionControls } from "./TransitionControls";

interface SlideSectionProps {
  primarySelected: DesignElement | null;
  doc: DesignDocument;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  showMorphLines?: boolean;
  onToggleMorphLines?: (val: boolean) => void;
  onHoverPair?: (id: string | null) => void;
  onSelectLayer?: (id: string) => void;
}

export function SlideSection({
  primarySelected,
  doc,
  onMutate,
  onDragStart,
  onDragEnd,
  showMorphLines = true,
  onToggleMorphLines,
  onHoverPair,
  onSelectLayer
}: SlideSectionProps) {
  const pageElements = getActivePage(doc).children ?? [];

  const host =
    primarySelected && isTopLevelSlideHost(pageElements, primarySelected)
      ? primarySelected
      : null;

  const sectionTarget =
    !host && primarySelected && isTopLevelSection(pageElements, primarySelected)
      ? (primarySelected as FrameElement)
      : null;

  const target = host ?? sectionTarget;

  const frames = useMemo(() => (host ? presentationFrames(doc) : []), [doc, host]);
  const next = useMemo(() => (host ? nextSlideOf(frames, host.id) : null), [frames, host]);
  const match = useMemo(
    () => (host && next ? matchSlides(host, next) : null),
    [doc, next, host]
  );

  const pairHost = useRefEffect<HTMLDivElement>(() => () => onHoverPair?.(null));

  if (!target) return null;

  const resolved = host ? resolveSlide(host.slide) : null;
  const patch = (spec: SlideFrameSpec, discrete = true) =>
    onMutate((el) => {
      const slide: SlideFrameSpec = { ...(el as { slide?: SlideFrameSpec }).slide, ...spec };
      for (const key of Object.keys(spec) as (keyof SlideFrameSpec)[]) {
        if (spec[key] === undefined) delete slide[key];
      }
      const next = { ...el } as DesignElement & { slide?: SlideFrameSpec };
      if (Object.keys(slide).length > 0) next.slide = slide;
      else delete next.slide;
      return next as DesignElement;
    }, discrete);

  return (
    <Section
      id="slide"
      title={t("slide.section")}
      data-inspector-section="slide"
      className="space-y-2.5"
      hostRef={pairHost}
    >
      {resolved && (
        <TransitionControls
          spec={resolved}
          scope="slide"
          onPatch={patch}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
        />
      )}

      {resolved?.transition === "morph" && (
        <div className="rounded-swatch bg-inset px-2 py-1.5 space-y-1">
          <div className={ROW_SPREAD_GAP_CLASS}>
            <span className={SUB_LABEL_CLASS}>{t("slide.pairs")}</span>
            <span className={ROW_DENSE_CLASS}>
              {next && (
                <Button
                  size="icon"
                  data-morph-lines-toggle={showMorphLines ? "on" : "off"}
                  aria-pressed={showMorphLines}
                  title={t(showMorphLines ? "slide.hideLines" : "slide.showLines")}
                  onClick={() => onToggleMorphLines?.(!showMorphLines)}
                >
                  {showMorphLines ? <Eye size={12} /> : <EyeOff size={12} />}
                </Button>
              )}
              <span className="text-row tabular-nums text-ink">{match ? match.pairs.length : 0}</span>
            </span>
          </div>

          {!next && <p className="text-meta text-ink-muted">{t("slide.lastSlide")}</p>}

          {match && match.pairs.length === 0 && next && (
            <p className="text-meta text-ink-muted">{t("slide.noPairs")}</p>
          )}

          {match && match.pairs.length > 0 && (
            <ul className="text-meta text-ink-dim space-y-0.5">
              {match.pairs.slice(0, 8).map((pair) => (
                <li key={`${pair.fromId}-${pair.toId}`} style={{ paddingLeft: pair.depth * 8 }}>
                  <button
                    type="button"
                    data-morph-pair={pair.fromId}
                    className="block w-full truncate text-left cursor-default transition-colors duration-micro ease-snap hover:text-ink"
                    onMouseEnter={() => onHoverPair?.(pair.fromId)}
                    onMouseLeave={() => onHoverPair?.(null)}
                    onClick={() => onSelectLayer?.(pair.fromId)}
                  >
                    {pair.name}
                  </button>
                </li>
              ))}
              {match.pairs.length > 8 && <li className="text-ink-muted">+{match.pairs.length - 8}</li>}
            </ul>
          )}
        </div>
      )}

      <CheckRow
        checked={target.slide?.skip === true}
        label={t("slide.skip")}
        title={t("slide.skipHint")}
        testId="slide-skip"
        onChange={(skip) => patch({ skip: skip || undefined })}
      />
    </Section>
  );
}
