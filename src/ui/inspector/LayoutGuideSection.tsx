import { useState } from "preact/hooks";
import { Eye, EyeOff, Minus, Plus } from "lucide-react";
import type {
  ComponentElement,
  DesignDocument,
  DesignElement,
  FrameElement,
  LayoutGuide,
  LayoutGuideStyle
} from "../../core/dsl/types";
import { guideSummary, withLayoutGuides } from "../../core/layout/layout-guides";
import { bindLayoutGuideStyle, unbindLayoutGuideStyle } from "../../core/interactions/style-ops";
import { StylePill } from "./StylePill";
import { renderStylePreview } from "./StylePreview";
import { useStyleBindAction } from "../hooks/useStyleBindAction";
import { PAINT_ROW_CLASS, PAINT_ROW_RULE_IDLE, PAINT_ROW_RULE_OPEN } from "./paint-row-style";
import { Section } from "./SectionHeader";
import { Button } from "../Button";
import { LayoutGuidePopover } from "./LayoutGuidePopover";
import { GUIDE_KIND_ICON } from "./layout-guide-fields";
import { t } from "../../i18n";

type GuidedFrame = FrameElement | ComponentElement;

function newGuide(): LayoutGuide {
  return { kind: "columns", count: 5, align: "stretch", gutter: 20, margin: 0 };
}

function toggleVisible(guide: LayoutGuide): LayoutGuide {
  const next = { ...guide };
  if (next.visible === false) delete next.visible;
  else next.visible = false;
  return next;
}

export function LayoutGuideSection({
  primarySelected,
  doc,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd
}: {
  primarySelected: DesignElement | null;
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (doc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const [open, setOpen] = useState<{ frameId: string; index: number; anchor: HTMLElement } | null>(null);

  const frame =
    primarySelected && (primarySelected.type === "frame" || primarySelected.type === "component")
      ? (primarySelected as GuidedFrame)
      : null;
  const guides = frame?.layoutGuides ?? [];
  const boundStyle = frame?.layoutGuideStyleId
    ? ((doc.styles ?? []).find((style) => style.id === frame.layoutGuideStyleId) as LayoutGuideStyle | undefined)
    : undefined;

  const styleAction = useStyleBindAction<LayoutGuideStyle>({
    styleType: "layoutGuide",
    boundStyle,
    docRef,
    currentSelection: { type: "layoutGuide", guides, ...(frame ? { elementId: frame.id } : {}) },
    bind: bindLayoutGuideStyle,
    unbind: (el) => unbindLayoutGuideStyle(el),
    onMutate,
    onCommitSnapshot,
    triggerProps: { "data-layout-guide-styles": "true" },
    closeOnSelect: true
  });

  if (!frame) return null;

  const write = (next: LayoutGuide[], commit = true) => onMutate((el) => withLayoutGuides(el, next), commit);
  const patch = (index: number, next: LayoutGuide, commit = false) =>
    write(
      guides.map((guide, at) => (at === index ? next : guide)),
      commit
    );

  const openIndex = open && open.frameId === frame.id && open.index < guides.length ? open.index : null;

  return (
    <Section
      id="layout-guide"
      title={t("layoutGuide.title")}
      className="space-y-1.5"
      trailing={
        <>
          {styleAction.trigger}
          {!boundStyle && (
            <Button
              size="icon"
              type="button"
              data-layout-guide-add="true"
              title={t("layoutGuide.add")}
              aria-label={t("layoutGuide.add")}
              onClick={() => {
                write([...guides, newGuide()]);
                setOpen(null);
              }}
            >
              <Plus size={13} />
            </Button>
          )}
        </>
      }
    >
      {boundStyle ? (
        <StylePill
          rowProps={{ "data-layout-guide-style-pill": boundStyle.id }}
          styleName={boundStyle.name}
          preview={renderStylePreview(boundStyle, "w-4 h-4")}
          subtitle={t("styles.guideCount", { n: boundStyle.guides.length })}
          selectTitle={t("styles.editStyle")}
          onSelect={styleAction.openFrom}
          onUnlink={() => onMutate((el) => unbindLayoutGuideStyle(el), true)}
          unlinkTitle={t("styles.detachStyle")}
        />
      ) : guides.map((guide, index) => {
        const summary = guideSummary(guide, frame);
        const KindIcon = GUIDE_KIND_ICON[guide.kind];
        return (
          <div
            key={`${index}:${guide.kind}`}
            data-layout-guide-row={guide.kind}
            className={`${PAINT_ROW_CLASS} ${openIndex === index ? PAINT_ROW_RULE_OPEN : PAINT_ROW_RULE_IDLE}`}
          >
            <button
              type="button"
              data-layout-guide-summary={guide.kind}
              aria-expanded={openIndex === index}
              onClick={(e) => {
                const anchor = e.currentTarget as HTMLElement;
                setOpen(openIndex === index ? null : { frameId: frame.id, index, anchor });
              }}
              className={`h-full flex-1 min-w-0 flex items-center gap-2 text-left cursor-default ${
                guide.visible === false ? "opacity-50" : ""
              }`}
            >
              {}
              <span className="shrink-0 h-3.5 w-3.5 flex items-center text-ink-dim" aria-hidden="true">
                <KindIcon size={16} className="-ml-0.5" />
              </span>
              <span className="truncate text-row text-ink">{t(summary.key, summary.vars)}</span>
            </button>
            <button
              type="button"
              data-layout-guide-eye={guide.kind}
              title={guide.visible === false ? t("layoutGuide.show") : t("layoutGuide.hide")}
              aria-label={guide.visible === false ? t("layoutGuide.show") : t("layoutGuide.hide")}
              onClick={() => patch(index, toggleVisible(guide), true)}
              className="shrink-0 p-1 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised transition-colors cursor-default"
            >
              {guide.visible === false ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            <button
              type="button"
              data-layout-guide-remove={guide.kind}
              title={t("layoutGuide.remove")}
              aria-label={t("layoutGuide.remove")}
              onClick={() => {
                write(guides.filter((_, at) => at !== index));
                setOpen(null);
              }}
              className="shrink-0 p-1 rounded-ctl text-ink-dim hover:text-ink hover:bg-raised transition-colors cursor-default"
            >
              <Minus size={13} />
            </button>
          </div>
        );
      })}

      {styleAction.picker}

      {open && openIndex !== null && (
        <LayoutGuidePopover
          anchor={open.anchor}
          guide={guides[openIndex]}
          box={frame}
          doc={doc}
          onChange={(next, commit) => patch(openIndex, next, commit)}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onClose={() => setOpen(null)}
        />
      )}
    </Section>
  );
}
