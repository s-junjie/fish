import { DesignDocument, DesignElement } from "../../core/dsl/types";
import { hasCornerSmoothing, isBorderRadiusHolder } from "../../core/dsl/document-ops";
import { parseCornerRadii } from "../../core/geometry/rounded-box";
import { ScrubInput } from "../ScrubInput";
import { resolveAcross } from "./mixed";
import { t } from "../../i18n";
import { SquareRoundCorner, Scan } from "lucide-react";
import { useState } from "preact/hooks";
import {
  bindNumberTokenToElement,
  findNumberToken,
  unbindNumberTokenFromElement
} from "../../core/interactions/number-token-ops";
import { NumberTokenPicker } from "./NumberTokenPicker";
import { ensureDocToken } from "./doc-token";

interface CornerControlsProps {

  elements: DesignElement[];
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  is4Corners: boolean;
  onToggle4Corners: (val: boolean) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;

  onCommitSnapshot?: (newDoc: DesignDocument) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}

const IOS_SQUIRCLE = 0.6;

const CORNERS = {
  topLeft: { rotation: "-rotate-90", slot: 0 },
  topRight: { rotation: "rotate-0", slot: 1 },
  bottomRight: { rotation: "rotate-90", slot: 2 },
  bottomLeft: { rotation: "rotate-180", slot: 3 }
} as const;

const CORNER_ORDER = ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const;

export const CORNER_TOKEN_PROPS = {
  topLeft: "topLeftRadius",
  topRight: "topRightRadius",
  bottomRight: "bottomRightRadius",
  bottomLeft: "bottomLeftRadius"
} as const;

export const CORNER_TOKEN_ALIASES = {
  topLeft: "borderTopLeftRadius",
  topRight: "borderTopRightRadius",
  bottomRight: "borderBottomRightRadius",
  bottomLeft: "borderBottomLeftRadius"
} as const;

const CORNER_TITLES = {
  topLeft: "properties.cornerTopLeft",
  topRight: "properties.cornerTopRight",
  bottomLeft: "properties.cornerBottomLeft",
  bottomRight: "properties.cornerBottomRight"
} as const;

type CornerKey = keyof typeof CORNERS;
type CornerBindings = NonNullable<DesignElement["tokenBindings"]>;

const cornerBinding = (bindings: CornerBindings | undefined, corner: CornerKey) =>
  bindings?.[CORNER_TOKEN_PROPS[corner]] ?? bindings?.[CORNER_TOKEN_ALIASES[corner]];

const uniformCornerBinding = (bindings: CornerBindings | undefined) => {
  const ids = CORNER_ORDER.map((corner) => cornerBinding(bindings, corner));
  return ids[0] && ids.every((id) => id === ids[0]) ? ids[0] : undefined;
};

const clearCornerBindings = (bindings: CornerBindings) => {
  const next = { ...bindings };
  for (const corner of CORNER_ORDER) {
    delete next[CORNER_TOKEN_PROPS[corner]];
    delete next[CORNER_TOKEN_ALIASES[corner]];
  }
  return next;
};

function cornerLabel(corner: keyof typeof CORNERS) {
  return <SquareRoundCorner size={11} className={`shrink-0 ${CORNERS[corner].rotation}`} />;
}

interface IndependentCornersToggleProps {
  elements: DesignElement[];
  is4Corners: boolean;
  onToggle4Corners: (val: boolean) => void;
  onMutate: (updater: (el: DesignElement) => DesignElement, commitImmediately?: boolean) => void;
}

export function IndependentCornersToggle({
  elements,
  is4Corners,
  onToggle4Corners,
  onMutate
}: IndependentCornersToggleProps) {
  const selected = elements[0];
  if (!selected || !elements.every(isBorderRadiusHolder)) return null;

  return (
    <button
      type="button"
      data-corner-independent="true"
      aria-pressed={is4Corners}
      onClick={() => {
        if (is4Corners) {
          onToggle4Corners(false);
          onMutate((el) => {
            if (!isBorderRadiusHolder(el)) return el;
            const nextEl: any = { ...el, borderRadius: parseCornerRadii(el.borderRadius)[0] ?? 0 };
            if (el.tokenBindings) {
              const uniform = uniformCornerBinding(el.tokenBindings);
              const nextBindings = clearCornerBindings(el.tokenBindings);
              if (uniform) nextBindings.borderRadius = uniform;
              nextEl.tokenBindings = Object.keys(nextBindings).length > 0 ? nextBindings : undefined;
            }
            return nextEl;
          }, true);
        } else {
          onToggle4Corners(true);
          onMutate((el) => {
            if (!isBorderRadiusHolder(el)) return el;
            const r = parseCornerRadii(el.borderRadius);
            const nextEl: any = { ...el, borderRadius: [r[0], r[1], r[2], r[3]] };
            const boundId = el.tokenBindings?.borderRadius;
            if (boundId) {
              const nextBindings: CornerBindings = { ...el.tokenBindings };
              delete nextBindings.borderRadius;
              for (const corner of CORNER_ORDER) nextBindings[CORNER_TOKEN_PROPS[corner]] = boundId;
              nextEl.tokenBindings = nextBindings;
            }
            return nextEl;
          }, true);
        }
      }}

      className={`p-1 rounded-ctl transition-colors ${
        is4Corners ? "text-brand-strong bg-brand-wash" : "text-ink-dim hover:text-ink hover:bg-raised"
      }`}
      title={is4Corners ? t("properties.singleCornerRadius") : t("properties.independentCorners")}
      aria-label={is4Corners ? t("properties.singleCornerRadius") : t("properties.independentCorners")}
    >
      <Scan size={13} />
    </button>
  );
}

export function CornerControls({
  elements,
  doc,
  docRef,
  is4Corners,
  onToggle4Corners,
  onMutate,
  onCommitSnapshot,
  onDragStart,
  onDragEnd
}: CornerControlsProps) {
  const [tokenPickerAnchor, setTokenPickerAnchor] = useState<HTMLElement | null>(null);
  const [cornerPicker, setCornerPicker] = useState<{ corner: keyof typeof CORNERS; anchor: HTMLElement } | null>(null);
  const selected = elements[0];
  if (!selected) return null;

  const storesBorderRadius = elements.some(isBorderRadiusHolder);
  const isGeneratedOutline = elements.some(
    (el) => el.type === "polygon" || el.type === "star" || el.type === "boolean"
  );
  if (!storesBorderRadius && !isGeneratedOutline) return null;

  const boundTokenId =
    selected.tokenBindings?.borderRadius ??
    (isBorderRadiusHolder(selected) ? uniformCornerBinding(selected.tokenBindings) : undefined);
  const boundToken = doc ? findNumberToken(doc.tokens ?? [], boundTokenId) : undefined;
  const isMissingToken = Boolean(boundTokenId && !boundToken);

  const radiusOf = (el: DesignElement): number => {
    const r = (el as { borderRadius?: number | [number, number, number, number] }).borderRadius;
    return Array.isArray(r) ? (r[0] ?? 0) : (r ?? 0);
  };
  const radius = resolveAcross(elements, radiusOf);

  const canSmooth = elements.every((el) => hasCornerSmoothing(el));
  const smoothingOf = (el: DesignElement): number => {
    const smoothing = (el as { cornerSmoothing?: number }).cornerSmoothing;
    return typeof smoothing === "number" ? smoothing : 0;
  };
  const smoothing = resolveAcross(elements, smoothingOf);

  const setRadius = (v: number) =>
    onMutate((el) => {
      const detached = unbindNumberTokenFromElement(el, "borderRadius");
      if (
        isBorderRadiusHolder(detached) ||
        detached.type === "polygon" ||
        detached.type === "star" ||
        detached.type === "boolean"
      ) {
        return { ...detached, borderRadius: Math.max(0, v) };
      }
      return detached;
    });

  const setSmoothing = (v: number, discrete?: boolean) =>
    onMutate(
      (el) =>
        hasCornerSmoothing(el) ? { ...el, cornerSmoothing: Math.min(1, Math.max(0, v)) } : el,
      discrete
    );

  return (
    <div className="space-y-2" data-inspector-section="corner">
      {storesBorderRadius && elements.every(isBorderRadiusHolder) && is4Corners ? (

        <>
          <div className="grid grid-cols-2 gap-1">
            {CORNER_ORDER.map((corner) => {
              const slot = CORNERS[corner].slot;
              const prop = CORNER_TOKEN_PROPS[corner];
              const boundId = cornerBinding(selected.tokenBindings, corner);
              const boundTok = doc ? findNumberToken(doc.tokens ?? [], boundId) : undefined;
              const isMissing = Boolean(boundId && !boundTok);

              const radii = resolveAcross(elements, (el) =>
                isBorderRadiusHolder(el) ? parseCornerRadii(el.borderRadius)[slot] ?? 0 : 0
              );
              return (
                <ScrubInput
                  key={corner}
                  label={cornerLabel(corner)}
                  value={radii.mixed ? undefined : radii.value}
                  mixed={radii.mixed}
                  min={0}
                  title={t(CORNER_TITLES[corner])}
                  tokenName={boundTok?.name ?? (isMissing ? t("tokens.missing") : undefined)}
                  onOpenTokenPicker={doc ? (anchor) => setCornerPicker({ corner, anchor }) : undefined}
                  onDetachToken={
                    boundId
                      ? () => {
                          onMutate((el) => unbindNumberTokenFromElement(el, prop), true);
                        }
                      : undefined
                  }
                  onDragStart={onDragStart}
                  onDragEnd={onDragEnd}
                  onChange={(val) => {
                    onMutate((el) => {
                      if (!isBorderRadiusHolder(el)) return el;
                      const detached = unbindNumberTokenFromElement(el, prop);
                      if (!isBorderRadiusHolder(detached)) return detached;
                      const next = parseCornerRadii(detached.borderRadius).slice() as [number, number, number, number];
                      next[slot] = val;
                      return { ...detached, borderRadius: next };
                    });
                  }}
                />
              );
            })}
          </div>
          {cornerPicker && doc && (
            <NumberTokenPicker
              doc={doc}
              docRef={docRef}
              anchor={cornerPicker.anchor}
              boundTokenId={cornerBinding(selected.tokenBindings, cornerPicker.corner)}
              currentValue={
                isBorderRadiusHolder(selected)
                  ? parseCornerRadii(selected.borderRadius)[CORNERS[cornerPicker.corner].slot] ?? 0
                  : 0
              }
              category="radius"
              onSelect={(tok) => {
                ensureDocToken(docRef, tok);
                onMutate((el) => {
                  const prop = CORNER_TOKEN_PROPS[cornerPicker.corner];
                  return bindNumberTokenToElement(el, prop, tok.id, tok.value);
                }, true);
              }}
              onDetach={() => {
                onMutate((el) => {
                  const prop = CORNER_TOKEN_PROPS[cornerPicker.corner];
                  return unbindNumberTokenFromElement(el, prop);
                }, true);
              }}
              onCommitSnapshot={onCommitSnapshot}
              onClose={() => setCornerPicker(null)}
            />
          )}
        </>
      ) : (
        <>
          <ScrubInput
            label={<SquareRoundCorner size={11} className="shrink-0" />}
            value={radius.mixed ? undefined : Math.round(radius.value * 100) / 100}
            mixed={radius.mixed}
            min={0}
            title={t("properties.cornerRadius")}
            tokenName={boundToken?.name ?? (isMissingToken ? t("tokens.missing") : undefined)}
            onOpenTokenPicker={doc ? (anchor) => setTokenPickerAnchor(anchor) : undefined}
            onDetachToken={
              boundTokenId
                ? () => {
                    onMutate((el) => unbindNumberTokenFromElement(el, "borderRadius"), true);
                  }
                : undefined
            }
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={setRadius}
          />
          {tokenPickerAnchor && doc && (
            <NumberTokenPicker
              doc={doc}
              docRef={docRef}
              anchor={tokenPickerAnchor}
              boundTokenId={boundTokenId}
              currentValue={radius.value}
              category="radius"
              onSelect={(tok) => {
                ensureDocToken(docRef, tok);
                onMutate((el) => bindNumberTokenToElement(el, "borderRadius", tok.id, tok.value), true);
              }}
              onDetach={() => {
                onMutate((el) => unbindNumberTokenFromElement(el, "borderRadius"), true);
              }}
              onCommitSnapshot={onCommitSnapshot}
              onClose={() => setTokenPickerAnchor(null)}
            />
          )}
        </>
      )}

      {canSmooth && (
        <ScrubInput

          label={t("properties.smooth")}
          value={smoothing.mixed ? undefined : Math.round(smoothing.value * 100)}
          mixed={smoothing.mixed}
          min={0}
          max={100}
          title={t("properties.cornerSmoothing")}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onChange={(v) => setSmoothing(v / 100)}

          trailing={
            <button
              type="button"
              data-corner-preset="ios"
              onClick={() => setSmoothing(IOS_SQUIRCLE, true)}
              title={t("properties.cornerSmoothingIos")}
              className="flex-none pl-1 pr-[7px] text-unit text-ink-muted hover:text-brand-strong transition-colors"
            >
              {t("properties.cornerSmoothingIos")}
            </button>
          }
        />
      )}
    </div>
  );
}