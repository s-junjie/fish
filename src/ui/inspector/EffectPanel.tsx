import { useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { DesignDocument, Effect, LiquidGlassEffect } from "../../core/dsl/types";
import { colorTokenColor } from "../../core/interactions/token-ops";
import { findNumberToken } from "../../core/interactions/number-token-ops";
import { LIQUID_GLASS_PARAMS } from "../../core/dsl/liquid-glass";
import { TearEffectControls } from "./TearEffectControls";
import { ColorField } from "../ColorField";
import { ScrubInput } from "../ScrubInput";
import { PanelHeader } from "../PanelHeader";
import { effectLabel } from "../EffectRows";
import { NumberTokenPicker } from "./NumberTokenPicker";
import { usePopover } from "../hooks/usePopover";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import { pickerDepth, setPickerOpen } from "../hooks/picker-focus";
import { isCanvasNavigation } from "../hooks/canvas-navigation";
import { t } from "../../i18n";
import { ensureDocToken } from "./doc-token";

const PANEL_WIDTH = 268;

export interface EffectPanelProps {
  effect: Effect;
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  anchor: HTMLElement | null;
  onClose: () => void;
  onChange: (next: Effect, commit?: boolean) => void;
  onCommit?: () => void;
  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  isText?: boolean;
  box?: { w: number; h: number };
}

export function EffectPanel({
  effect,
  doc,
  docRef,
  anchor,
  onClose,
  onChange,
  onCommit,
  onCommitSnapshot,
  onGestureStart,
  onGestureEnd,
  isText,
  box
}: EffectPanelProps) {
  const [tokenPicker, setTokenPicker] = useState<{
    prop: "offsetX" | "offsetY" | "blur" | "spread";
    anchor: HTMLElement;
  } | null>(null);

  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const depth = useRef(0);

  const { panelRef, host: dismissHost, style } = usePopover({
    anchorRef,
    onClose,
    width: PANEL_WIDTH,
    fallbackHeight: 300,
    deps: [anchor, effect.type],
    keepInside: [
      "[data-color-panel]",
      "[data-color-token-picker]",
      "[data-number-token-picker]",
      "[data-number-token-editor-panel]"
    ],
    pickerAbove: () => pickerDepth() > depth.current,
    ignorePress: () => isCanvasNavigation(),
    swallowWhen: () => pickerDepth() > 1
  });

  const panelHost = useRefEffect<HTMLDivElement>(() => {
    setPickerOpen(true);
    depth.current = pickerDepth();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || (e as unknown as { keyCode?: number }).keyCode === 229) return;
      if (e.key !== "Enter") return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest?.("[data-color-panel], [data-color-token-picker], [data-number-token-picker], [data-number-token-editor-panel]") &&
        !panelRef.current?.contains(target)
      ) {
        return;
      }
      if (target?.tagName === "SELECT" && panelRef.current?.contains(target)) return;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA") && panelRef.current?.contains(target)) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      setPickerOpen(false);
    };
  });

  const isShadow = effect.type === "drop-shadow" || effect.type === "inner-shadow";
  const hasSpread = !(isText && effect.type === "drop-shadow");

  const effectDoc = docRef?.current || doc;
  const tokenNameFor = (prop: string) =>
    effectDoc && (effect as any).tokenBindings?.[prop]
      ? findNumberToken(effectDoc.tokens ?? [], (effect as any).tokenBindings[prop])?.name
      : undefined;
  const detachTokenFor = (prop: string) => {
    if (!(effect as any).tokenBindings?.[prop]) return undefined;
    return () => {
      const { [prop]: _, ...rem } = (effect as any).tokenBindings || {};
      onChange({ ...effect, tokenBindings: Object.keys(rem).length > 0 ? rem : undefined } as any, true);
    };
  };

  return createPortal(
    <div
      ref={mergeRefs(panelHost, dismissHost)}
      role="dialog"
      data-effect-panel="1"
      data-inspector-activity="true"
      style={style}
      className="fixed z-[60] bg-panel rounded-popover shadow-popover p-2.5 space-y-2.5 text-ui text-ink select-none animate-pop-in"
    >
      <PanelHeader
        title={effectLabel(
          effect.type,
          effect.type === "tear" ? effect.profile : undefined,
          effect.type === "tear" ? effect.form : undefined
        )}
        onClose={onClose}
        className="pb-1.5 border-b border-rule"
      />

      {isShadow && (
        <div className="space-y-2.5">
          <ColorField
            value={effect.color}
            tokenId={(effect as any).tokenId}
            doc={doc}
            onBindToken={(token) => {
              ensureDocToken(docRef, token);
              const latestDoc = docRef?.current || doc;
              onChange(
                { ...effect, color: colorTokenColor(token, latestDoc?.activeTheme, latestDoc?.tokens), tokenId: token.id },
                true
              );
            }}
            onDetachToken={() => {
              const { tokenId: _tokenId, ...rest } = effect as any;
              onChange(rest, true);
            }}
            onChange={(color) => onChange({ ...effect, color })}
            onCommit={onCommit}
            onGestureStart={onGestureStart}
            onGestureEnd={onGestureEnd}
          />
          <div className={`grid ${hasSpread ? "grid-cols-2" : "grid-cols-3"} gap-1`}>
            <ScrubInput
              label="X"
              value={effect.offset.x}
              tokenName={tokenNameFor("offsetX")}
              onDetachToken={detachTokenFor("offsetX")}
              onOpenTokenPicker={(anchor) => setTokenPicker({ prop: "offsetX", anchor })}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(x) => onChange({ ...effect, offset: { ...effect.offset, x } })}
            />
            <ScrubInput
              label="Y"
              value={effect.offset.y}
              tokenName={tokenNameFor("offsetY")}
              onDetachToken={detachTokenFor("offsetY")}
              onOpenTokenPicker={(anchor) => setTokenPicker({ prop: "offsetY", anchor })}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(y) => onChange({ ...effect, offset: { ...effect.offset, y } })}
            />
            <ScrubInput
              label="B"
              value={effect.blur}
              min={0}
              title={t("effects.blurLabel")}
              tokenName={tokenNameFor("blur")}
              onDetachToken={detachTokenFor("blur")}
              onOpenTokenPicker={(anchor) => setTokenPicker({ prop: "blur", anchor })}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              onChange={(blur) => onChange({ ...effect, blur })}
            />
            {hasSpread && (
              <ScrubInput
                label="S"
                value={effect.spread ?? 0}
                title={t("effects.spreadLabel")}
                tokenName={tokenNameFor("spread")}
                onDetachToken={detachTokenFor("spread")}
                onOpenTokenPicker={(anchor) => setTokenPicker({ prop: "spread", anchor })}
                onDragStart={onGestureStart}
                onDragEnd={onGestureEnd}
                onChange={(spread) => onChange({ ...effect, spread })}
              />
            )}
          </div>
        </div>
      )}

      {(effect.type === "layer-blur" || effect.type === "backdrop-blur") && (
        <ScrubInput
          label={t("effects.blurLabel")}
          value={effect.blur}
          min={0}
          tokenName={tokenNameFor("blur")}
          onDetachToken={detachTokenFor("blur")}
          onOpenTokenPicker={(anchor) => setTokenPicker({ prop: "blur", anchor })}
          onDragStart={onGestureStart}
          onDragEnd={onGestureEnd}
          onChange={(blur) => onChange({ ...effect, blur })}
        />
      )}

      {effect.type === "tear" && (
        <TearEffectControls
          effect={effect}
          box={box}
          onChange={onChange}
          onDragStart={onGestureStart}
          onDragEnd={onGestureEnd}
        />
      )}

      {effect.type === "liquid-glass" && (
        <div className="space-y-1">
          {LIQUID_GLASS_PARAMS.map((spec) => (
            <div key={spec.key} className={spec.key === "lightAngle" ? "pt-1 border-t border-rule" : ""}>
              <ScrubInput
                label={t(spec.labelKey)}
                value={effect[spec.key] ?? spec.def}
                min={spec.min}
                max={spec.max}
                step={spec.step}
                onDragStart={onGestureStart}
                onDragEnd={onGestureEnd}
                onChange={(v) => onChange({ ...effect, [spec.key]: v } as LiquidGlassEffect)}
              />
            </div>
          ))}
        </div>
      )}

      {tokenPicker && effectDoc && (
        <NumberTokenPicker
          doc={effectDoc}
          docRef={docRef}
          anchor={tokenPicker.anchor}
          category="effect"
          boundTokenId={effect.tokenBindings?.[tokenPicker.prop]}
          currentValue={
            tokenPicker.prop === "offsetX"
              ? (effect as any).offset?.x ?? 0
              : tokenPicker.prop === "offsetY"
              ? (effect as any).offset?.y ?? 0
              : tokenPicker.prop === "blur"
              ? (effect as any).blur ?? 0
              : (effect as any).spread ?? 0
          }
          onSelect={(token) => {
            ensureDocToken(docRef, token);
            const nextBindings = { ...((effect as any).tokenBindings || {}), [tokenPicker.prop]: token.id };
            if (tokenPicker.prop === "offsetX") {
              onChange({ ...effect, offset: { ...(effect as any).offset, x: token.value }, tokenBindings: nextBindings } as any, true);
            } else if (tokenPicker.prop === "offsetY") {
              onChange({ ...effect, offset: { ...(effect as any).offset, y: token.value }, tokenBindings: nextBindings } as any, true);
            } else if (tokenPicker.prop === "blur") {
              onChange({ ...effect, blur: token.value, tokenBindings: nextBindings } as any, true);
            } else if (tokenPicker.prop === "spread") {
              onChange({ ...effect, spread: token.value, tokenBindings: nextBindings } as any, true);
            }
            setTokenPicker(null);
          }}
          onDetach={() => {
            const { [tokenPicker.prop]: _, ...rem } = (effect as any).tokenBindings || {};
            onChange({ ...effect, tokenBindings: Object.keys(rem).length > 0 ? rem : undefined } as any, true);
            setTokenPicker(null);
          }}
          onCommitSnapshot={onCommitSnapshot}
          onClose={() => setTokenPicker(null)}
        />
      )}
    </div>,
    document.body
  );
}
