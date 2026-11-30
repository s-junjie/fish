import { VNode } from "preact";
import { DesignElement } from "../../core/dsl/types";
import { InstanceBox } from "../../core/interactions/instance-inherit";
import { bakeGlass, refractFilterId } from "./liquid-glass";

export function renderLiquidGlassDef(
  el: DesignElement,
  box: InstanceBox | null,
  viewScale: number,
  defsPrefix = ""
): VNode | null {
  const bake = bakeGlass(
    el,
    box?.effects ?? el.effects ?? [],
    box ?? undefined,
    viewScale
  );
  const field = bake?.field;
  if (!field) return null;
  const mapW = field.width + field.pad * 2;
  const mapH = field.height + field.pad * 2;
  const chromatic = bake.params.dispersion > 0;
  return (
    <filter
      key={`lg_${el.id}`}
      id={`${defsPrefix}${refractFilterId(el.id)}`}
      x={-field.pad}
      y={-field.pad}
      width={mapW}
      height={mapH}
      filterUnits="userSpaceOnUse"
      colorInterpolationFilters="sRGB"
    >
      <feImage
        href={field.uri}
        x={-field.pad}
        y={-field.pad}
        width={mapW}
        height={mapH}
        preserveAspectRatio="none"
        result="lg-map"
      />
      {chromatic ? (
        <>
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"
            result="lg-r-src"
          />
          <feDisplacementMap
            in="lg-r-src"
            in2="lg-map"
            scale={field.scaleR}
            xChannelSelector="R"
            yChannelSelector="G"
            result="lg-r"
          />
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0"
            result="lg-g-src"
          />
          <feDisplacementMap
            in="lg-g-src"
            in2="lg-map"
            scale={field.scaleG}
            xChannelSelector="R"
            yChannelSelector="G"
            result="lg-g"
          />
          <feColorMatrix
            in="SourceGraphic"
            type="matrix"
            values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0"
            result="lg-b-src"
          />
          <feDisplacementMap
            in="lg-b-src"
            in2="lg-map"
            scale={field.scaleB}
            xChannelSelector="R"
            yChannelSelector="G"
            result="lg-b"
          />
          {}
          <feComposite in="lg-r" in2="lg-g" operator="arithmetic" k2="1" k3="1" result="lg-rg" />
          <feComposite in="lg-rg" in2="lg-b" operator="arithmetic" k2="1" k3="1" result="lg-rgb" />
          <feComposite in="lg-rgb" in2="SourceGraphic" operator="in" />
        </>
      ) : (
        <feDisplacementMap
          in="SourceGraphic"
          in2="lg-map"
          scale={field.scaleG}
          xChannelSelector="R"
          yChannelSelector="G"
        />
      )}
    </filter>
  );
}
