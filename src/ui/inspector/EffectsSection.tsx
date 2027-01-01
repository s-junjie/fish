import { useMemo, useState, useRef } from "preact/hooks";
import { DesignElement, DesignDocument, EffectStyle, Paint } from "../../core/dsl/types";
import { parseColorAlpha, composeColorAlpha } from "../../core/geometry/color-utils";
import { t } from "../../i18n";
import { Plus } from "lucide-react";
import { EffectRows, createEffect } from "../EffectRows";
import { elementTransform3d } from "../../core/geometry/transforms";
import { bindEffectStyle, unbindEffectStyle } from "../../core/interactions/style-ops";
import { StylePill } from "./StylePill";
import { renderStylePreview } from "./StylePreview";
import { deepEqual } from "../../core/deep-equal";
import { useStyleBindAction } from "../hooks/useStyleBindAction";
import type { ElementEditState } from "../../core/prototype/element-states";
import { Section } from "./SectionHeader";
import { Button } from "../Button";
import { EffectTypeMenu } from "./EffectTypeMenu";

interface EffectsSectionProps {
  elements: DesignElement[];
  primarySelected: DesignElement | null;
  docRef: { current: DesignDocument };
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
  onCommitSnapshot: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  stateModified?: boolean;
  editingState?: ElementEditState;
}

export function EffectsSection({
  elements,
  primarySelected,
  docRef,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd,
  stateModified = false,
  editingState = "default"
}: EffectsSectionProps) {
  const [effectsMenuOpen, setEffectsMenuOpen] = useState(false);
  const effectsMixed = useMemo(() => {
    if (elements.length < 2) return false;
    const first = elements[0].effects ?? [];
    return elements.some((el) => !deepEqual(el.effects ?? [], first));
  }, [elements]);
  const [openEffectIdx, setOpenEffectIdx] = useState<number | null>(null);
  const menuTriggerRef = useRef<HTMLDivElement | null>(null);

  const boundStyle = (docRef.current.styles || []).find(
    (s) => s.id === primarySelected?.effectStyleId && s.styleType === "effect"
  ) as EffectStyle | undefined;
  const styleManaged = !!boundStyle;

  const styleBind = useStyleBindAction<EffectStyle>({
    styleType: "effect",
    boundStyle,
    docRef,
    currentSelection: {
      type: "effect",
      elementId: primarySelected?.id,
      effects: primarySelected?.effects && primarySelected.effects.length > 0
        ? primarySelected.effects
        : [createEffect("drop-shadow")]
    },
    bind: (el, style) => bindEffectStyle(el, style),
    unbind: (el, bound) => unbindEffectStyle(el, bound),
    onMutate,
    onCommitSnapshot,
    editingState,
    triggerProps: { "data-effect-style-trigger": "1" }
  });

  if (!primarySelected || primarySelected.type === "code") return null;

  return (
    <Section
      id="effects"
      title={t("properties.effects")}
      modified={stateModified}
      trailing={
        <>
          {styleBind.trigger}
          {styleBind.picker}
          <div ref={menuTriggerRef} className="relative">
            <Button
              size="icon"
              type="button"
              onClick={() => {
                setEffectsMenuOpen((prev) => {
                  const next = !prev;
                  if (next) setOpenEffectIdx(null);
                  return next;
                });
              }}
              disabled={styleManaged}
              title={styleManaged ? t("effects.managedByStyle") : t("effects.add")}
              aria-label={styleManaged ? t("effects.managedByStyle") : t("effects.add")}
            >
              <Plus size={13} />
            </Button>

            {effectsMenuOpen && !styleManaged && menuTriggerRef.current && (
              <EffectTypeMenu
                anchor={menuTriggerRef.current}
                onPick={(kind) => {
                  const next = createEffect(kind);
const newIdx = effectsMixed ? 0 : primarySelected.effects?.length ?? 0;
                  onMutate(
                    (el) => {
                      const nextEffects = effectsMixed ? [next] : [...(el.effects || []), next];
const nextFills =
                        kind === "liquid-glass" && Array.isArray(el.fills)
                          ? el.fills.map((f) => {
                              if (!f || f.type !== "solid") return f;
                              const parsed = parseColorAlpha(f.color);
                              const alphaPct =
                                typeof f.opacity === "number" ? Math.round(f.opacity * 100) : parsed.alphaPct;
                              if (alphaPct >= 99) {
                                const nextFill: Paint = {
                                  ...f,
                                  color: composeColorAlpha(parsed.hex6, 20)
                                };
                                delete (nextFill as any).opacity;
                                return nextFill;
                              }
                              return f;
                            })
                          : el.fills;
                      return { ...el, effects: nextEffects, ...(nextFills !== el.fills ? { fills: nextFills } : {}) };
                    },
                    true
                  );
                  setEffectsMenuOpen(false);
setOpenEffectIdx(newIdx);
                }}
                onClose={() => setEffectsMenuOpen(false)}
                isText={primarySelected.type === "text"}
              />
            )}
          </div>
        </>
      }
    >

      {boundStyle && (
        <StylePill
          rowProps={{ "data-effect-style-pill": boundStyle.id }}
          styleName={boundStyle.name}
          preview={renderStylePreview(boundStyle, "w-4 h-4")}
          subtitle={boundStyle.effects.map((e) => e.type).join(", ")}
          selectTitle={t("styles.editStyle")}
          onSelect={styleBind.openFrom}
          onUnlink={() => onMutate((el) => unbindEffectStyle(el, boundStyle), true)}
          unlinkTitle={t("styles.detachStyle")}
        />
      )}

      {effectsMixed && (
        <p data-effect-mixed="true" className="text-row leading-snug text-ink-muted">
          {t("properties.mixedContent")}
        </p>
      )}

      {!styleManaged && !effectsMixed && primarySelected.effects && primarySelected.effects.length > 0 && (
        <EffectRows
          effects={primarySelected.effects}
          doc={docRef.current}
          docRef={docRef}
          isText={primarySelected.type === "text"}
          tilted={Boolean(elementTransform3d(primarySelected))}
          box={{ w: primarySelected.width, h: primarySelected.height }}
          openIdx={openEffectIdx}
          onOpenIdxChange={setOpenEffectIdx}
          onChange={(next, commit) => onMutate((el) => ({ ...el, effects: next }), commit)}
          onCommit={() => onCommitSnapshot(docRef.current)}
          onCommitSnapshot={onCommitSnapshot}
          onGestureStart={onDragStart}
          onGestureEnd={onDragEnd}
        />
      )}
    </Section>
  );
}
