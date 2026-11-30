import { AssetRef, ImagePaint, Paint } from "../core/dsl/types";
import { isNeutralColorFilter } from "../core/dsl/color-filter";
import { appendColorFilterNodes } from "./canvas/color-filter-nodes";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { AdjustRows } from "./inspector/AdjustRows";
import { t } from "../i18n";
import { Image as ImageIcon, ImageUp } from "lucide-react";
import { PAINT_SWATCH_CHECKER } from "./inspector/paint-row-style";
import { Button } from "./Button";
import { displayUriFor } from "../core/assets/asset-url";

export function ImagePaintBody({
  paint,
  assets,
  onChange,
  onGestureStart,
  onGestureEnd,
  onUpload,
  onEnterCrop,
  cropActive = false,
  slidersMaxHeight,
  pending = false
}: {
  paint: ImagePaint;
  assets: AssetRef[];
  onChange: (paint: Paint, discrete?: boolean) => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  onUpload: () => void;
  onEnterCrop?: () => void;
  cropActive?: boolean;

  slidersMaxHeight?: number;

  pending?: boolean;
}) {
  const asset = assets.find((a) => a.id === paint.assetId);
  const filter = isNeutralColorFilter(paint.adjust) ? undefined : paint.adjust;
  const primitives: any[] = [];
  appendColorFilterNodes(primitives, filter, "SourceGraphic", "cf-paint-preview");

  const src = asset?.uri ? displayUriFor(asset.uri) : null;

  return (
    <>

      <div className="flex items-center gap-1.5 shrink-0">
        <div data-image-asset="1" className="flex-1 min-w-0">
          <Select
            className="w-full"
            value={paint.assetId}
            onChange={(id) => onChange({ ...paint, assetId: id }, true)}
            title={t("image.source")}
          >
            {!asset && <option value={paint.assetId}>{t("image.missingAsset")}</option>}
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </div>
        <Button
          size="icon"
          type="button"
          data-image-upload="1"
          onClick={onUpload}
          title={t("image.upload")}
        >
          <ImageUp size={12} />
        </Button>
      </div>

      <div
        data-image-preview="1"
        className="w-full h-24 shrink-0 rounded-ctl border border-rule-strong overflow-hidden"
        style={{ backgroundImage: PAINT_SWATCH_CHECKER.backgroundImage, backgroundSize: "12px 12px" }}
      >
        {src ? (

          <svg width="100%" height="100%">
            <defs>
              {primitives.length > 0 && (
                <filter
                  id="cf_paint_preview"
                  x="-10%"
                  y="-10%"
                  width="120%"
                  height="120%"
                  colorInterpolationFilters="sRGB"
                >
                  {primitives}
                </filter>
              )}
            </defs>
            <image
              data-image-preview-bitmap="1"
              href={src}
              x={0}
              y={0}
              width="100%"
              height="100%"
              preserveAspectRatio="xMidYMid meet"
              filter={primitives.length > 0 ? "url(#cf_paint_preview)" : undefined}
            />
          </svg>
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <ImageIcon size={18} className="text-ink-muted" />
          </div>
        )}
      </div>

      {!pending && (
        <>
          <div data-image-fit="1" className="shrink-0">
            <SegmentedControl<string>
              className="w-full"
              value={cropActive ? "crop" : paint.fit ?? "cover"}
              onChange={(mode) => {
                if (mode === "crop") onEnterCrop?.();
                else onChange({ ...paint, fit: mode as ImagePaint["fit"] }, true);
              }}
              items={[
                { value: "cover", label: t("image.cover"), grow: true },
                { value: "contain", label: t("image.contain"), grow: true },
                { value: "fill", label: t("image.fill"), grow: true },
                {
                  value: "crop",
                  label: t("image.crop"),
                  grow: true,
                  title: t("image.cropTitle"),
                  attrs: { "data-image-crop": "1" }
                }
              ]}
            />
          </div>

          <div className="pt-2 border-t border-rule-strong flex flex-col min-h-0">
            <AdjustRows
              sectionId="paint-adjust"
              title={t("adjust.layer")}
              filter={paint.adjust}
              onChange={(next, discrete) => onChange({ ...paint, adjust: next }, discrete)}
              onDragStart={onGestureStart}
              onDragEnd={onGestureEnd}
              slidersMaxHeight={slidersMaxHeight}
            />
          </div>
        </>
      )}
    </>
  );
}
