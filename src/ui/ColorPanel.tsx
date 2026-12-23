import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import { AssetRef, ColorToken, DesignDocument, GradientStop, ImagePaint, Paint, PatternPaint, ShaderDef, ShaderPaint } from "../core/dsl/types";
import {
  HSV,
  composeColorAlpha,
  hexToHsv,
  hsvToHex,
  parseColorAlpha
} from "../core/geometry/color-utils";
import { getGradientStops, isGradientPaint } from "../core/geometry/gradient-utils";
import { t } from "../i18n";
import { PanelHeader } from "./PanelHeader";
import { Select } from "./Select";
import { HUE_TRACK, Rail, alphaTrackStyle } from "./ColorRail";
import { ColorValueFields } from "./ColorValueFields";
import { pickerDepth, setPickerOpen } from "./hooks/picker-focus";
import { mergeRefs, useLiveRef, useRefEffect } from "./hooks/lifecycle";
import { isCanvasNavigation } from "./hooks/canvas-navigation";
import { useAnchoredPosition } from "./hooks/useAnchoredPosition";
import { useColorNotation } from "./hooks/useColorNotation";
import { useDismiss } from "./hooks/useDismiss";
import { startPanelDrag } from "./panel-drag";
import { ImagePaintBody } from "./ImagePaintBody";
import { PatternPaintBody } from "./PatternPaintBody";
import { ShaderPaintBody } from "./ShaderPaintBody";
import {
  ALL_PAINT_TABS,
  GRADIENT_KINDS,
  GradientKind,
  PaintKind,
  PaintTab,
  gradientKindLabel,
  tabLabel,
  tabOf
} from "./paint-kind";
import { DARK_RING_CLASS } from "./ring-style";
import { COLOR_PANEL_WIDTH, placeColorPanel, type PanelDecision } from "./color-panel/placement";
import {
  emptyKindMemory,
  gradientSwitchPaint,
  imageSwitchPaint,
  patternSwitchPaint,
  rememberPaint,
  shaderSwitchPaint,
  type KindMemory
} from "./color-panel/kind-memory";
import { withStops, detachedStop } from "./color-panel/stop-edit";
import {
  gradientStopIndex,
  registerGradientStopDelete,
  setGradientStopIndex
} from "./hooks/gradient-edit";
import { useSignalValue } from "./hooks/useSignalValue";
import { GradientStopBar } from "./color-panel/GradientStopBar";
import { ColorTokenPicker } from "./inspector/ColorTokenPicker";
import { Tag } from "lucide-react";
import { TokenTag } from "./TokenTag";
import { colorTokenColor } from "../core/interactions/token-ops";

const ADJUST_LIST_MAX_HEIGHT = 168;
const PENDING_IMAGE_PAINT: ImagePaint = { type: "image", assetId: "", fit: "cover" };
const noop = () => { };

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

interface ColorPanelProps {
  title?: ComponentChildren;
  paint: Paint;
  anchor: HTMLElement | null;
  zIndex?: string;
tabs?: PaintTab[];
onChange: (paint: Paint, discrete?: boolean, cause?: "value" | "kind") => void;
onGestureStart?: () => void;
  onGestureEnd?: () => void;
  onClose: () => void;
assets?: AssetRef[];
onUploadImage?: (file: File) => void;
onEnterCrop?: () => void;
cropActive?: boolean;
doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  tokenBindable?: boolean;
  onUpdateShaders?: (nextShaders: ShaderDef[], nextPaint?: ShaderPaint) => void;
  shaderTarget?: { id: string; name?: string } | null;
}

export function ColorPanel({
  title,
  paint,
  anchor,
  zIndex,
  tabs = ALL_PAINT_TABS,
  onChange,
  onGestureStart,
  onGestureEnd,
  onClose,
  assets,
  onUploadImage,
  onEnterCrop,
  cropActive = false,
  doc,
  docRef,
  tokenBindable = false,
  onUpdateShaders,
  shaderTarget
}: ColorPanelProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const svRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const svDragging = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [notation, setNotation] = useColorNotation();

  const depth = useRef(0);

  const assetList = assets ?? [];
  const kind: PaintKind = paint.type;
  const [pendingFor, setPendingFor] = useState<PaintKind | null>(null);
  const pendingImage = pendingFor === kind && kind !== "image";
  const setPendingImage = (on: boolean) => setPendingFor(on ? kind : null);
  const displayKind: PaintKind = pendingImage ? "image" : kind;
  const activeTab = tabOf(displayKind);
  const isImage = displayKind === "image";

const memory = useRef<KindMemory>(emptyKindMemory());
  rememberPaint(memory.current, paint);

  const gradient = isGradientPaint(paint) ? paint : null;
  const isGradient = gradient !== null;
  const stops = gradient ? getGradientStops(gradient) : [];
const stopIndexRaw = useSignalValue(gradientStopIndex);
  const stopIndex = Math.min(stopIndexRaw, Math.max(0, stops.length - 1));
  const setStopIndex = setGradientStopIndex;

  const deleteStop = useLiveRef(() => {
    if (!gradient) return;
    const current = getGradientStops(gradient);
    if (current.length <= 2) return;
    const index = Math.min(stopIndex, current.length - 1);
    onChange(withStops(gradient, current.filter((_, i) => i !== index)), true);
    setStopIndex(Math.max(0, index - 1));
  });

  const activeColor = kind === "image" || kind === "shader"
    ? "#FFFFFF"
    : kind === "pattern"
      ? (paint as PatternPaint).foreground
      : isGradient
        ? stops[stopIndex]?.color ?? "#FFFFFF"
        : (paint as { color: string }).color;
  const parsed = parseColorAlpha(activeColor);

  const [hsvAt, setHsvAt] = useState<{ hex: string; hsv: HSV } | null>(null);
  const hsv = hsvAt && hsvAt.hex === parsed.hex6 ? hsvAt.hsv : hexToHsv(parsed.hex6);
  const setHsv = (next: HSV) => setHsvAt({ hex: hsvToHex(next), hsv: next });

const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  const decisionRef = useRef<PanelDecision | null>(null);
  const [maxHeight, setMaxHeight] = useState<number | null>(null);
  const [dragState, setDragState] = useState<{ anchor: HTMLElement | null; x: number; y: number } | null>(null);
  const pos = useAnchoredPosition({
    anchorRef,
    panelRef,
deps: [anchor, maxHeight, displayKind],
    compute: (anchorEl, panelEl) => {
      const placed = placeColorPanel({
        anchor: anchorEl,
        panel: panelEl,
        kind: displayKind,
        isImage,
        previous: decisionRef.current,
        viewport: { width: window.innerWidth, height: window.innerHeight }
      });
      decisionRef.current = placed.decision;
      setMaxHeight(placed.maxHeight);
      return { left: placed.left, top: placed.top };
    }
  });

  const dismissHost = useDismiss(() => closeRef.current(), panelRef, anchorRef, [
    "[data-gradient-handle]",
    "[data-gradient-stop]",
    "[data-gradient-axis]",
    "[data-image-crop-overlay]",
    "[data-color-panel]",
    "[data-color-token-picker]"
  ], () => pickerDepth() > depth.current, () => isCanvasNavigation(), () => pickerDepth() > 1);

  const panelHost = useRefEffect<HTMLDivElement>((el) => {
    panelRef.current = el;
    setPickerOpen(true);
    depth.current = pickerDepth();
    const stopDelete = registerGradientStopDelete(() => deleteStop.current());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Enter") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("[data-color-panel]") && !panelRef.current?.contains(target)) return;
      if (target?.closest?.("[data-color-token-picker]")) return;
      if (target?.tagName === "SELECT" && panelRef.current?.contains(target)) return;
      if (
        target &&
        panelRef.current?.contains(target) &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      stopDelete();
      setPickerOpen(false);
    };
  });

const applyStops = (next: GradientStop[], discrete?: boolean) => {
    if (!gradient) return;
    onChange(withStops(gradient, next), discrete);
  };

const [stopTokenAnchor, setStopTokenAnchor] = useState<HTMLElement | null>(null);

  const activeStopToken = (() => {
    const id = stops[stopIndex]?.tokenId;
    if (!id) return null;
    const token = (doc?.tokens ?? []).find(
      (entry): entry is ColorToken => entry.type === "color" && entry.id === id
    );
    return { id, name: token?.name || id };
  })();

  const bindStopToken = (token: ColorToken) => {
    if (!gradient) return;
    const color = colorTokenColor(token, doc?.activeTheme, doc?.tokens);
    applyStops(
      stops.map((s, i) => (i === stopIndex ? { ...s, tokenId: token.id, color } : s)),
      true
    );
    setStopTokenAnchor(null);
  };

  const detachStopToken = () => {
    applyStops(stops.map((s, i) => (i === stopIndex ? detachedStop(s) : s)), true);
    setStopTokenAnchor(null);
  };

  const [solidTokenAnchor, setSolidTokenAnchor] = useState<HTMLElement | null>(null);
  const solidTokenId = paint.type === "solid" ? paint.tokenId : undefined;
  const solidToken = (() => {
    if (!solidTokenId) return null;
    const token = (doc?.tokens ?? []).find(
      (entry): entry is ColorToken => entry.type === "color" && entry.id === solidTokenId
    );
    return { id: solidTokenId, name: token?.name || solidTokenId, missing: !token };
  })();

  const bindSolidToken = (token: ColorToken) => {
    if (paint.type !== "solid") return;
    onChange(
      {
        ...paint,
        color: colorTokenColor(token, doc?.activeTheme, doc?.tokens),
        tokenId: token.id
      },
      true
    );
    setSolidTokenAnchor(null);
  };

  const detachSolidToken = () => {
    if (paint.type !== "solid") return;
    const next = { ...paint } as Paint & { tokenId?: string };
    delete next.tokenId;
    onChange(next, true);
    setSolidTokenAnchor(null);
  };

  const emitColor = (hex6: string, alphaPct: number, discrete?: boolean, updateHsv = true) => {
    if (updateHsv) setHsvAt({ hex: hex6, hsv: hexToHsv(hex6) });
    const color = composeColorAlpha(hex6, alphaPct);
    if (isGradient) {
applyStops(
        stops.map((s, i) => (i === stopIndex ? { ...detachedStop(s), color } : s)),
        discrete
      );
    } else {
onChange({ type: "solid", color }, discrete);
    }
  };

  const emitHsv = (next: HSV) => {
    setHsv(next);
    emitColor(hsvToHex(next), parsed.alphaPct, false, false);
  };

  const setKind = (next: PaintKind) => {
    if (next === displayKind) return;
    if (next === "image") {
const nextPaint = imageSwitchPaint(memory.current, assetList);
      if (!nextPaint) {
        setPendingImage(true);
        return;
      }
      setPendingImage(false);
      onChange(nextPaint, true, "kind");
      return;
    }
    setPendingImage(false);
    if (next === "pattern") {
      onChange(patternSwitchPaint(memory.current, activeColor), true, "kind");
      return;
    }
    if (next === "shader") {
      onChange(shaderSwitchPaint(memory.current), true, "kind");
      return;
    }
    if (next === "solid") {
      onChange({ type: "solid", color: activeColor }, true, "kind");
      return;
    }
    onChange(gradientSwitchPaint(next, paint, stops, activeColor, memory.current), true, "kind");
    setStopIndex(0);
  };

  const setTab = (tab: PaintTab) => {
    if (tab === activeTab) return;
setKind(tab === "gradient" ? memory.current.gradientKind ?? "linear-gradient" : tab);
  };

  const scrubSv = (clientX: number, clientY: number) => {
    const el = svRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    emitHsv({
      h: hsv.h,
      s: clamp01((clientX - rect.left) / rect.width) * 100,
      v: (1 - clamp01((clientY - rect.top) / rect.height)) * 100
    });
  };

  const hasEyeDropper = typeof window !== "undefined" && "EyeDropper" in window;
  const pickFromScreen = async () => {
    try {
      const eyeDropper = new (window as any).EyeDropper();
      const result = await eyeDropper.open();
      if (result?.sRGBHex) {
        const nextParsed = parseColorAlpha(result.sRGBHex);
        emitColor(nextParsed.hex6, parsed.alphaPct, true);
      }
    } catch {
}
  };

  const hueHex = hsvToHex({ h: hsv.h, s: 100, v: 100 });
  const activeDragPos = dragState && dragState.anchor === anchor ? dragState : null;
  const renderLeft = activeDragPos ? activeDragPos.x : (pos?.left ?? -9999);
  const renderTop = activeDragPos ? activeDragPos.y : (pos?.top ?? -9999);
  const handleHeaderDrag = (e: PointerEvent) => {
    const startX = activeDragPos ? activeDragPos.x : (pos?.left ?? 0);
    const startY = activeDragPos ? activeDragPos.y : (pos?.top ?? 0);
    startPanelDrag(e, {
      enabled: true,
      getStartPos: () => ({ x: startX, y: startY }),
      onMove: (next) => setDragState({ anchor, x: next.x, y: next.y }),
      minY: 8
    });
  };

  return createPortal(
    <div
      ref={mergeRefs(panelHost, dismissHost)}
      data-color-panel="1"
      data-field-tab-scope="color-panel"
      data-inspector-activity="true"
      role="dialog"
      style={{
        left: renderLeft,
        top: renderTop,
        width: COLOR_PANEL_WIDTH,
        maxHeight: maxHeight ?? undefined,
        overflowY: maxHeight === null ? undefined : "auto",
        visibility: pos || activeDragPos ? "visible" : "hidden"
      }}
className={`fixed ${zIndex ?? "z-[60]"} bg-panel rounded-popover shadow-popover p-2.5 space-y-2 text-ui text-ink select-none ${
        isImage ? "flex flex-col" : ""
        }`}
    >
      <PanelHeader
        title={title ?? t("paint.color")}
        onClose={onClose}
        onPointerDown={handleHeaderDrag}
        className="pb-1.5 border-b border-rule shrink-0"
      />

      {tabs.length > 1 && (
        <Select
          className="w-full shrink-0"
          data-paint-kind-select="1"
          value={activeTab}
          onChange={(next) => setTab(next as PaintTab)}
          title={t("paint.kind")}
        >
          {tabs.map((tab) => (
            <option key={tab} value={tab} data-paint-tab={tab}>
              {tabLabel(tab)}
            </option>
          ))}
        </Select>
      )}

      {tabs.includes("gradient") && activeTab === "gradient" && (
<Select
          className="w-full"
          data-gradient-kinds="1"
          value={displayKind as GradientKind}
          onChange={(k) => setKind(k as GradientKind)}
          title={t("paint.gradient")}
        >
          {GRADIENT_KINDS.map((k) => (
            <option key={k} value={k} data-paint-kind={k}>
              {gradientKindLabel(k)}
            </option>
          ))}
        </Select>
      )}

      {isImage ? (
        <ImagePaintBody
          paint={kind === "image" ? (paint as ImagePaint) : PENDING_IMAGE_PAINT}
          assets={assetList}
          onChange={kind === "image" ? onChange : noop}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd}
          onUpload={() => fileRef.current?.click()}
          onEnterCrop={onEnterCrop}
          cropActive={cropActive}
slidersMaxHeight={ADJUST_LIST_MAX_HEIGHT}
          pending={kind !== "image"}
        />
      ) : activeTab === "pattern" && kind === "pattern" ? (
        <PatternPaintBody
          paint={paint as PatternPaint}
          onChange={onChange}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd}
        />
      ) : activeTab === "shader" && kind === "shader" ? (
        <ShaderPaintBody
          paint={paint as ShaderPaint}
          doc={doc}
          targetElement={shaderTarget}
          onChange={onChange}
          onUpdateShaders={onUpdateShaders}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd}
        />
      ) : (
        <>
          {gradient && (
            <GradientStopBar
              paint={gradient}
              stops={stops}
              stopIndex={stopIndex}
              onStopsChange={applyStops}
              onSelectStop={setStopIndex}
              onPaintChange={(next) => onChange(next, false)}
              stopToken={activeStopToken}
              onOpenTokenPicker={
                doc
                  ? (anchor) => setStopTokenAnchor((cur) => (cur ? null : anchor))
                  : undefined
              }
              onDetachToken={activeStopToken ? detachStopToken : undefined}
              onGestureStart={onGestureStart}
              onGestureEnd={onGestureEnd}
            />
          )}

          <div
            ref={svRef}
            data-sv-area="1"
            className="relative w-full h-[120px] rounded-ctl border border-rule-strong overflow-hidden cursor-crosshair"
            style={{
              backgroundImage: `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, ${hueHex})`
            }}
            onPointerDown={(e) => {
              svDragging.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              onGestureStart?.();
              scrubSv(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (svDragging.current) scrubSv(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (!svDragging.current) return;
              svDragging.current = false;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch { }
              onGestureEnd?.();
            }}
          >
            <div
              className={`absolute w-3 h-3 rounded-full border-2 border-rule-strong ${DARK_RING_CLASS} pointer-events-none`}
              style={{
                left: `calc(${hsv.s}% - 6px)`,
                top: `calc(${100 - hsv.v}% - 6px)`,
                background: parsed.hex6
              }}
            />
          </div>

          <div className="space-y-3 pt-1">
            <Rail
              name="hue"
              pct={(hsv.h / 360) * 100}
              trackStyle={{ backgroundImage: HUE_TRACK }}
              onScrubStart={() => onGestureStart?.()}
              onScrub={(ratio) => emitHsv({ ...hsv, h: ratio * 360 })}
              onScrubEnd={() => onGestureEnd?.()}
            />

            <Rail
              name="alpha"
              pct={parsed.alphaPct}
              checker
              trackStyle={alphaTrackStyle(parsed.hex6)}
              onScrubStart={() => onGestureStart?.()}
              onScrub={(ratio) => emitColor(parsed.hex6, ratio * 100, false, false)}
              onScrubEnd={() => onGestureEnd?.()}
            />
          </div>

          <ColorValueFields
            notation={notation}
            onNotationChange={setNotation}
            color={activeColor}
            onHexChange={(nextHex, alphaPct, discrete = true) => {
              emitColor(nextHex, alphaPct ?? parsed.alphaPct, discrete, true);
            }}
            onAlphaChange={(pct) => emitColor(parsed.hex6, pct, false, false)}
            onGestureStart={onGestureStart}
            onGestureEnd={onGestureEnd}
            onPickFromScreen={hasEyeDropper ? pickFromScreen : undefined}
            hexInputAttrs={{ "data-hex-input": "1" }}
          />

          {tokenBindable && paint.type === "solid" && doc && (
            <div className="flex items-center justify-between gap-2">
              {solidToken ? (
                <TokenTag
                  name={solidToken.name}
                  missing={solidToken.missing}
                  title={
                    solidToken.missing
                      ? `${t("tokens.missing")}: ${solidToken.id}`
                      : `${solidToken.name} (${parsed.hex6.toUpperCase()})`
                  }
                  onClick={(e) =>
                    setSolidTokenAnchor((cur) => (cur ? null : (e.currentTarget as HTMLElement)))
                  }
                  onDblClick={(e) => {
                    e.stopPropagation();
                    detachSolidToken();
                  }}
                  onDetach={detachSolidToken}
                  tagProps={{ "data-solid-token": solidToken.id }}
                  detachProps={{ "data-solid-token-detach": solidToken.id }}
                />
              ) : (
                <button
                  type="button"
                  data-solid-token-bind="true"
                  onClick={(e) =>
                    setSolidTokenAnchor((cur) => (cur ? null : (e.currentTarget as HTMLElement)))
                  }
                  title={t("tokens.bind")}
                  aria-label={t("tokens.bind")}
                  className="inline-flex items-center gap-1 text-meta text-ink-dim hover:text-ink transition-colors cursor-default"
                >
                  <Tag size={11} />
                  <span>{t("tokens.bind")}</span>
                </button>
              )}
            </div>
          )}

          {tokenBindable && paint.type === "solid" && doc && solidTokenAnchor && (
            <ColorTokenPicker
              doc={doc}
              docRef={docRef}
              anchor={solidTokenAnchor}
              currentColor={parsed.hex6}
              boundTokenId={solidTokenId}
              onSelect={bindSolidToken}
              onDetach={detachSolidToken}
              onClose={() => setSolidTokenAnchor(null)}
            />
          )}

          {gradient && doc && stopTokenAnchor && (
            <ColorTokenPicker
              doc={doc}
              docRef={docRef}
              anchor={stopTokenAnchor}
              currentColor={stops[stopIndex]?.color ?? "#FFFFFF"}
              boundTokenId={activeStopToken?.id}
              onSelect={bindStopToken}
              onDetach={detachStopToken}
              onClose={() => setStopTokenAnchor(null)}
            />
          )}
        </>
      )}

      <input
        ref={fileRef}
        type="file"
        name="paint-image-file"
        accept="image/*,.heic,.heif,.avif"
        hidden
        className="hidden"
        onChange={(e) => {
          const files = (e.currentTarget as HTMLInputElement).files;
          if (files && files[0]) onUploadImage?.(files[0]);
          (e.currentTarget as HTMLInputElement).value = "";
        }}
      />
    </div>,
    document.body
  );
}
