import { useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import {
  OVERLAY_POSITIONS
} from "../../core/dsl/schema-enums";
import { interactionTriggerOf, isTerminalAction, resolveOverlaySpec } from "../../core/dsl/interactions";
import { normalizeLink } from "../../core/dsl/link";
import { resolveSlide } from "../../core/presentation/slide";
import { extractSlideSpec } from "../../core/prototype/engine";
import { presetOverlayOffset } from "../../core/prototype/overlay-layout";
import { variantOptionsFor, type ComponentSet } from "../../core/interactions/component-inventory";
import type { Rect } from "../../core/geometry/bounds";
import type {
  Interaction,
  InteractionAction,
  InteractionTrigger,
  OverlayBackdrop,
  OverlayCloseTrigger,
  OverlayPosition,
  SlideSpec,
  SlideTransition
} from "../../core/dsl/types";
import type { PresentationFrame } from "../../core/presentation/frames";
import { useAnchoredPosition, placementStyle, sidePanelCompute } from "../hooks/useAnchoredPosition";
import { useDismiss } from "../hooks/useDismiss";
import { Timer } from "lucide-react";
import { CheckRow } from "../CheckRow";
import { PanelHeader } from "../PanelHeader";
import { ScrubInput } from "../ScrubInput";
import { Select } from "../Select";
import { SegmentedControl } from "../SegmentedControl";
import { TransitionControls } from "./TransitionControls";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_CLASS } from "../row-style";
import { t } from "../../i18n";

const PANEL_WIDTH = 272;
const FIELD_LABEL_CLASS = `${SUB_LABEL_CLASS} w-20 shrink-0`;
const VARIANT_TRANSITIONS: readonly SlideTransition[] = ["none", "dissolve", "morph"];
const NO_TRIGGERS: ReadonlySet<InteractionTrigger> = new Set();

export interface InteractionPanelProps {
  interaction: Interaction;
  slideTargets: PresentationFrame[];
  overlayTargets: PresentationFrame[];
  scrollTargets?: Array<{ id: string; name: string }>;
  variantTargets?: Array<{ id: string; name: string; set: ComponentSet }>;
  selfVariantSet?: ComponentSet | null;
  hostBounds?: Rect | null;
  overlaySizeMap?: Map<string, { width: number; height: number }>;
  blockedTriggers?: ReadonlySet<InteractionTrigger>;
  deadRow?: boolean;
  anchor: HTMLElement | null;
  onClose: () => void;
  onChange: (next: Interaction, commit?: boolean) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

function positionLabel(pos: OverlayPosition): string {
  switch (pos) {
    case "center":
      return t("interactions.posCenter");
    case "top-left":
      return t("interactions.posTopLeft");
    case "top-center":
      return t("interactions.posTopCenter");
    case "top-right":
      return t("interactions.posTopRight");
    case "bottom-left":
      return t("interactions.posBottomLeft");
    case "bottom-center":
      return t("interactions.posBottomCenter");
    case "bottom-right":
      return t("interactions.posBottomRight");
    case "left":
      return t("interactions.posLeft");
    case "right":
      return t("interactions.posRight");
    case "custom":
      return t("interactions.posCustom");
  }
}

export function InteractionPanel({
  interaction,
  slideTargets,
  overlayTargets,
  scrollTargets = [],
  variantTargets = [],
  selfVariantSet = null,
  hostBounds,
  overlaySizeMap,
  blockedTriggers = NO_TRIGGERS,
  deadRow = false,
  anchor,
  onClose,
  onChange,
  onDragStart,
  onDragEnd
}: InteractionPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;

  const [urlDraft, setUrlDraft] = useState(interaction.url ?? "");
  const [urlInvalid, setUrlInvalid] = useState(false);

  const trigger = interactionTriggerOf(interaction);
  const action = interaction.action;
  const resolvedSlide = resolveSlide(extractSlideSpec(interaction));
  const resolvedOverlay = resolveOverlaySpec(interaction.overlay);

  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
    deps: [anchor, action, trigger, resolvedOverlay.position],
    compute: sidePanelCompute(PANEL_WIDTH, 380)
  });

  const panelHost = useDismiss(onClose, panelRef, anchorRef);

  const switchTrigger = (nextTrigger: InteractionTrigger) => {
    const next: Interaction = { ...interaction, trigger: nextTrigger };
    if (nextTrigger === "delay") {
      next.delayMs = typeof interaction.delayMs === "number" ? interaction.delayMs : 1000;
    } else {
      delete next.delayMs;
    }
    onChange(next, true);
  };

  const triggerOption = (value: InteractionTrigger, label: string) => {
    const unavailable =
      isTerminalAction(action) && value !== trigger && blockedTriggers.has(value);
    return (
      <option value={value} disabled={unavailable}>
        {unavailable ? `${label} ${t("interactions.triggerEndingOption")}` : label}
      </option>
    );
  };

  const actionOption = (value: InteractionAction, label: string) => {
    const unavailable = blockedTriggers.has(trigger) && value !== action && isTerminalAction(value);
    return (
      <option value={value} disabled={unavailable}>
        {unavailable ? `${label} ${t("interactions.triggerEndingOption")}` : label}
      </option>
    );
  };

  const switchAction = (nextAction: InteractionAction) => {
    setUrlInvalid(false);
    const note = interaction.description ? { description: interaction.description } : {};
    const timing = trigger === "delay" ? { delayMs: interaction.delayMs ?? 1000 } : {};
    switch (nextAction) {
      case "navigate": {
        const frame = slideTargets[0]?.id ?? "";
        onChange({ trigger, ...timing, action: "navigate", frame, ...extractSlideSpec(interaction), ...note }, true);
        break;
      }
      case "open-overlay": {
        const frame = overlayTargets[0]?.id ?? "";
        onChange(
          {
            trigger,
            ...timing,
            action: "open-overlay",
            frame,
            overlay: interaction.overlay ?? { position: "center", backdrop: "dim", closeOn: ["outside", "escape"] },
            ...extractSlideSpec(interaction),
            ...note
          },
          true
        );
        break;
      }
      case "swap-overlay": {
        const frame = overlayTargets[0]?.id ?? "";
        onChange({ trigger, ...timing, action: "swap-overlay", frame, ...extractSlideSpec(interaction), ...note }, true);
        break;
      }
      case "close-overlay":
        onChange({ trigger, ...timing, action: "close-overlay", ...note }, true);
        break;
      case "back":
        onChange({ trigger, ...timing, action: "back", ...note }, true);
        break;
      case "scroll-to": {
        const target = scrollTargets[0]?.id ?? "";
        onChange({ trigger, ...timing, action: "scroll-to", target, ...note }, true);
        break;
      }
      case "change-to": {
        const set = selfVariantSet ?? variantTargets[0]?.set ?? null;
        const target = !selfVariantSet && variantTargets[0] ? variantTargets[0].id : undefined;
        const firstProp = set?.properties[0]?.property;
        const firstVal = firstProp ? variantOptionsFor(set!, firstProp, {})[0] : undefined;
        const variant: Record<string, string> =
          firstProp && firstVal ? { [firstProp]: firstVal } : { State: "Default" };
        onChange(
          { trigger, ...timing, action: "change-to", variant, ...(target ? { target } : {}), ...note },
          true
        );
        break;
      }
      case "url": {
        const initialUrl = urlDraft.trim() ? normalizeLink(urlDraft) : interaction.url;
        const url = initialUrl ?? "https://example.com";
        setUrlDraft(url);
        onChange({ trigger, ...timing, action: "url", url, ...note }, true);
        break;
      }
    }
  };

  const commitUrl = (raw: string) => {
    setUrlDraft(raw);
    const normalized = normalizeLink(raw);
    if (!normalized) {
      setUrlInvalid(Boolean(raw.trim()));
      return;
    }
    setUrlInvalid(false);
    onChange({ ...interaction, action: "url", url: normalized }, true);
  };

  const patchTransition = (spec: SlideSpec, discrete = true) => {
    onChange({ ...interaction, ...spec }, discrete);
  };

  const toggleCloseOn = (flag: OverlayCloseTrigger) => {
    const current = resolvedOverlay.closeOn;
    const nextCloseOn = current.includes(flag) ? current.filter((c) => c !== flag) : [...current, flag];
    onChange(
      {
        ...interaction,
        overlay: { ...interaction.overlay, closeOn: nextCloseOn }
      },
      true
    );
  };

  const isOverlayAction = action === "open-overlay" || action === "swap-overlay";
  const frameList = isOverlayAction ? overlayTargets : slideTargets;
  const currentFrame = interaction.frame ?? "";
  const missingFrame =
    currentFrame && !frameList.some((f) => f.id === currentFrame) ? currentFrame : null;
  const currentTarget = interaction.target ?? "";
  const missingTarget =
    currentTarget && !scrollTargets.some((item) => item.id === currentTarget) ? currentTarget : null;
  const activeVariantTarget = currentTarget
    ? variantTargets.find((item) => item.id === currentTarget) ?? null
    : null;
  const activeVariantSet = activeVariantTarget?.set ?? selfVariantSet;

  return createPortal(
    <div
      ref={panelHost}
      role="dialog"
      data-interaction-panel="1"
      data-inspector-activity="true"
      style={placementStyle(pos, PANEL_WIDTH)}
      className="fixed z-[60] bg-panel border border-rule-strong rounded-pill shadow-popover p-2.5 space-y-2.5 text-ui text-ink select-none animate-pop-in"
    >
      <PanelHeader
        title={t("interactions.editTitle")}
        onClose={onClose}
        className="pb-1.5 border-b border-rule"
      />

      <div className="space-y-2">
        <div className={ROW_CLASS}>
          <span className={FIELD_LABEL_CLASS}>{t("interactions.triggerLabel")}</span>
          <Select
            className="flex-1 min-w-0"
            data-interaction-trigger-select="true"
            value={trigger}
            onChange={(val) => switchTrigger(val as InteractionTrigger)}
            aria-label={t("interactions.triggerLabel")}
          >
            {triggerOption("click", t("interactions.triggerClick"))}
            {triggerOption("drag", t("interactions.triggerDragOption"))}
            {triggerOption("hover", t("interactions.triggerHoverOption"))}
            {triggerOption("press", t("interactions.triggerPressOption"))}
            {triggerOption("delay", t("interactions.triggerDelayOption"))}
            {triggerOption("mouse-enter", t("interactions.triggerMouseEnter"))}
            {triggerOption("mouse-leave", t("interactions.triggerMouseLeave"))}
            {triggerOption("mouse-down", t("interactions.triggerMouseDown"))}
            {triggerOption("mouse-up", t("interactions.triggerMouseUp"))}
          </Select>
        </div>

        {trigger === "delay" && (
          <div className={ROW_CLASS}>
            <span className={FIELD_LABEL_CLASS}>{t("interactions.delayLabel")}</span>
            <div className="flex-1 min-w-0" data-interaction-delay="true">
              <ScrubInput
                label={<Timer size={12} />}
                title={t("interactions.delayHint")}
                value={interaction.delayMs ?? 1000}
                min={0}
                max={60000}
                step={50}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                onChange={(ms, discrete) =>
                  onChange(
                    { ...interaction, delayMs: Math.min(60000, Math.max(0, Math.round(ms))) },
                    discrete ?? true
                  )
                }
              />
            </div>
          </div>
        )}

        <div className={ROW_CLASS}>
          <span className={FIELD_LABEL_CLASS}>{t("interactions.actionLabel")}</span>
          <Select
            className="flex-1 min-w-0"
            data-interaction-action-select="true"
            value={action}
            aria-label={t("interactions.actionLabel")}
            onChange={(val) => switchAction(val as InteractionAction)}
          >
            {actionOption("navigate", t("interactions.actionNavigate"))}
            {actionOption("back", t("interactions.actionBack"))}
            {actionOption("scroll-to", t("interactions.actionScrollTo"))}
            {actionOption("change-to", t("interactions.actionChangeTo"))}
            {actionOption("open-overlay", t("interactions.actionOpenOverlay"))}
            {actionOption("swap-overlay", t("interactions.actionSwapOverlay"))}
            {actionOption("close-overlay", t("interactions.actionCloseOverlay"))}
            {actionOption("url", t("interactions.actionUrl"))}
          </Select>
        </div>

        {deadRow && (
          <p data-interaction-dead-row="true" className="text-meta text-brand">
            {t("interactions.deadRowHint")}
          </p>
        )}

        {(action === "navigate" || isOverlayAction) && (
          <div className={ROW_CLASS}>
            <span className={FIELD_LABEL_CLASS}>
              {isOverlayAction ? t("interactions.targetOverlay") : t("interactions.targetFrame")}
            </span>
            <Select
              className="flex-1 min-w-0"
              data-interaction-frame-select="true"
              value={currentFrame}
              title={isOverlayAction ? t("interactions.targetOverlay") : t("interactions.targetFrame")}
              onChange={(frame) => {
                onChange({ ...interaction, frame }, true);
              }}
            >
              {!currentFrame && (
                <option value="">
                  {frameList.length === 0
                    ? isOverlayAction
                      ? t("interactions.noOverlayFrames")
                      : t("interactions.noSlideFrames")
                    : t("interactions.chooseFrame")}
                </option>
              )}
              {missingFrame && <option value={missingFrame}>{t("interactions.missingFrame")}</option>}
              {frameList.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.elements[0]?.name || f.elements[0]?.id || t("interactions.unnamedFrame")}
                </option>
              ))}
            </Select>
          </div>
        )}

        {action === "scroll-to" && (
          <div className="space-y-2">
            <div className={ROW_CLASS}>
              <span className={FIELD_LABEL_CLASS}>{t("interactions.targetElement")}</span>
              <Select
                className="flex-1 min-w-0"
                data-interaction-target-select="true"
                value={currentTarget}
                title={t("interactions.targetElement")}
                onChange={(target) => {
                  onChange({ ...interaction, target }, true);
                }}
              >
                {!currentTarget && (
                  <option value="">
                    {scrollTargets.length === 0 ? t("interactions.noScrollTargets") : t("interactions.chooseElement")}
                  </option>
                )}
                {missingTarget && <option value={missingTarget}>{t("interactions.missingTarget")}</option>}
                {scrollTargets.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className={ROW_CLASS}>
              <span className={FIELD_LABEL_CLASS}>{t("interactions.scrollOffset")}</span>
              <div className="flex-1 min-w-0 grid grid-cols-2 gap-1.5">
                <div data-interaction-scroll-x="true">
                  <ScrubInput
                    label="X"
                    value={interaction.offset?.x ?? 0}
                    min={-4000}
                    max={4000}
                    step={1}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(x, discrete) => {
                      const nextX = Math.round(x);
                      const curY = interaction.offset?.y;
                      const offset =
                        nextX === 0 && (curY === undefined || curY === 0)
                          ? undefined
                          : { x: nextX, ...(curY !== undefined ? { y: curY } : {}) };
                      const next: Interaction = { ...interaction };
                      if (offset) next.offset = offset;
                      else delete next.offset;
                      onChange(next, discrete ?? true);
                    }}
                  />
                </div>
                <div data-interaction-scroll-y="true">
                  <ScrubInput
                    label="Y"
                    value={interaction.offset?.y ?? 0}
                    min={-4000}
                    max={4000}
                    step={1}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(y, discrete) => {
                      const nextY = Math.round(y);
                      const curX = interaction.offset?.x;
                      const offset =
                        nextY === 0 && (curX === undefined || curX === 0)
                          ? undefined
                          : { ...(curX !== undefined ? { x: curX } : {}), y: nextY };
                      const next: Interaction = { ...interaction };
                      if (offset) next.offset = offset;
                      else delete next.offset;
                      onChange(next, discrete ?? true);
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {action === "change-to" && (
          <div className="space-y-2">
            {(selfVariantSet || variantTargets.length > 0) ? (
              <div className={ROW_CLASS}>
                <span className={FIELD_LABEL_CLASS}>{t("interactions.targetElement")}</span>
                <Select
                  className="flex-1 min-w-0"
                  data-interaction-variant-target="true"
                  value={currentTarget}
                  title={t("interactions.targetElement")}
                  onChange={(targetId) => {
                    const nextSet = targetId
                      ? variantTargets.find((item) => item.id === targetId)?.set ?? null
                      : selfVariantSet;
                    const firstProp = nextSet?.properties[0]?.property;
                    const firstVal = firstProp ? variantOptionsFor(nextSet!, firstProp, {})[0] : undefined;
                    const nextVariant: Record<string, string> =
                      firstProp && firstVal ? { [firstProp]: firstVal } : interaction.variant ?? { State: "Default" };
                    const next: Interaction = {
                      ...interaction,
                      variant: nextVariant
                    };
                    if (targetId) next.target = targetId;
                    else delete next.target;
                    onChange(next, true);
                  }}
                >
                  {selfVariantSet && <option value="">{t("interactions.selfInstance")}</option>}
                  {variantTargets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
              </div>
            ) : (
              <p className="text-meta text-ink-muted">{t("interactions.noVariantSets")}</p>
            )}

            {activeVariantSet &&
              activeVariantSet.properties.map((optGroup) => {
                const prop = optGroup.property;
                const current = interaction.variant ?? {};
                const opts = variantOptionsFor(activeVariantSet, prop, current);
                const val = current[prop] ?? opts[0] ?? "";
                return (
                  <div key={prop} className={ROW_CLASS}>
                    <span className={FIELD_LABEL_CLASS}>{prop}</span>
                    <Select
                      className="flex-1 min-w-0"
                      data-interaction-variant-prop={prop}
                      value={val}
                      onChange={(nextVal) => {
                        onChange(
                          {
                            ...interaction,
                            variant: { ...(interaction.variant ?? {}), [prop]: nextVal }
                          },
                          true
                        );
                      }}
                    >
                      {opts.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </Select>
                  </div>
                );
              })}
          </div>
        )}

        {action === "url" && (
          <div className="space-y-1">
            <div className={ROW_CLASS}>
              <span className={FIELD_LABEL_CLASS}>{t("interactions.actionUrl")}</span>
              <input
                type="text"
                data-interaction-url="true"
                value={urlDraft}
                placeholder={t("interactions.urlPlaceholder")}
                spellcheck={false}
                onInput={(e) => setUrlDraft((e.target as HTMLInputElement).value)}
                onBlur={(e) => commitUrl((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.isComposing || (e as unknown as { keyCode: number }).keyCode === 229) return;
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
                className={`flex-1 min-w-0 h-[25px] px-[7px] bg-inset rounded-swatch text-row text-ink placeholder:text-ink-muted focus:outline-none ring-1 ring-inset ${urlInvalid ? "ring-measure-coral/70" : "ring-transparent focus:ring-brand"
                  }`}
              />
            </div>
            {urlInvalid && <p className="text-meta leading-snug text-measure-coral">{t("interactions.invalidUrl")}</p>}
          </div>
        )}
      </div>

      {action === "open-overlay" && (
        <div className="space-y-2 pt-2 border-t border-rule">
          <div className={ROW_CLASS}>
            <span className={FIELD_LABEL_CLASS}>{t("interactions.overlayPosition")}</span>
            <Select
              className="flex-1 min-w-0"
              data-interaction-overlay-position="true"
              value={resolvedOverlay.position}
              onChange={(position) => {
                const nextPos = position as OverlayPosition;
                if (nextPos === "custom") {
                  const ovSize = overlaySizeMap?.get(currentFrame);
                  const seeded =
                    resolvedOverlay.position === "custom"
                      ? { x: resolvedOverlay.x ?? 0, y: resolvedOverlay.y ?? 0 }
                      : hostBounds && ovSize
                        ? presetOverlayOffset(
                          resolvedOverlay.position,
                          hostBounds.width,
                          hostBounds.height,
                          ovSize.width,
                          ovSize.height
                        )
                        : { x: 0, y: 0 };
                  onChange(
                    {
                      ...interaction,
                      overlay: {
                        ...interaction.overlay,
                        position: "custom",
                        x: seeded.x,
                        y: seeded.y
                      }
                    },
                    true
                  );
                  return;
                }
                const { x: _x, y: _y, width: _w, height: _h, ...restOverlay } = interaction.overlay ?? {};
                onChange(
                  {
                    ...interaction,
                    overlay: {
                      ...restOverlay,
                      position: nextPos
                    }
                  },
                  true
                );
              }}
            >
              {OVERLAY_POSITIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {positionLabel(opt)}
                </option>
              ))}
            </Select>
          </div>

          {resolvedOverlay.position === "custom" && (
            <div className={ROW_CLASS}>
              <span className={FIELD_LABEL_CLASS}>{t("interactions.overlayOffset")}</span>
              <div className="flex-1 min-w-0 grid grid-cols-2 gap-1.5">
                <div data-interaction-overlay-x="true">
                  <ScrubInput
                    label="X"
                    value={resolvedOverlay.x ?? 0}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(x, discrete) =>
                      onChange(
                        {
                          ...interaction,
                          overlay: {
                            ...interaction.overlay,
                            position: "custom",
                            x: Math.round(x),
                            y: resolvedOverlay.y ?? 0
                          }
                        },
                        discrete ?? true
                      )
                    }
                  />
                </div>
                <div data-interaction-overlay-y="true">
                  <ScrubInput
                    label="Y"
                    value={resolvedOverlay.y ?? 0}
                    onDragStart={onDragStart}
                    onDragEnd={onDragEnd}
                    onChange={(y, discrete) =>
                      onChange(
                        {
                          ...interaction,
                          overlay: {
                            ...interaction.overlay,
                            position: "custom",
                            x: resolvedOverlay.x ?? 0,
                            y: Math.round(y)
                          }
                        },
                        discrete ?? true
                      )
                    }
                  />
                </div>
              </div>
            </div>
          )}

          <div className={ROW_CLASS}>
            <span className={FIELD_LABEL_CLASS}>{t("interactions.overlayBackdrop")}</span>
            <SegmentedControl
              className="flex-1 min-w-0"
              value={resolvedOverlay.backdrop}
              onChange={(backdrop: OverlayBackdrop) =>
                onChange(
                  {
                    ...interaction,
                    overlay: { ...interaction.overlay, backdrop }
                  },
                  true
                )
              }
              items={[
                { value: "dim" as const, label: t("interactions.backdropDim"), grow: true },
                { value: "none" as const, label: t("interactions.backdropNone"), grow: true }
              ]}
            />
          </div>

          <div className="space-y-1.5 pt-0.5">
            <CheckRow
              checked={resolvedOverlay.closeOn.includes("outside")}
              onChange={() => toggleCloseOn("outside")}
              label={t("interactions.closeOutside")}
              testId="interaction-close-outside"
            />
            <CheckRow
              checked={resolvedOverlay.closeOn.includes("escape")}
              onChange={() => toggleCloseOn("escape")}
              label={t("interactions.closeEscape")}
              testId="interaction-close-escape"
            />
          </div>
        </div>
      )}

      {(action === "navigate" || isOverlayAction || action === "change-to") && (
        <div className="space-y-2 pt-2 border-t border-rule">
          <div className={SUB_LABEL_CLASS}>{t("interactions.animation")}</div>
          <TransitionControls
            spec={resolvedSlide}
            scope="link"
            transitions={action === "change-to" ? VARIANT_TRANSITIONS : undefined}
            onPatch={patchTransition}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
          />
        </div>
      )}
    </div>,
    document.body
  );
}
