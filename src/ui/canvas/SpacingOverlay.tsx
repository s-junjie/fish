import { DesignDocument } from "../../core/dsl/types";
import { getActivePage } from "../../core/dsl/document-ops";
import { spacingBands } from "../../core/geometry/spacing-bands";
import { findElementById } from "../../core/geometry/tree-ops";
import { worldMatrixOf, worldOriginOf } from "../../core/interactions/component-swap";
import { spacingScrub } from "../hooks/spacing-scrub";
import { useSignalValue } from "../hooks/useSignalValue";
import { SpacingBandView } from "./SpacingBandView";

export function SpacingOverlay({ doc, zoom }: { doc: DesignDocument; zoom: number }) {
  const scrub = useSignalValue(spacingScrub);
  if (!scrub) return null;

  const el = findElementById(getActivePage(doc).children, scrub.elementId);
  if (!el) return null;

  const bands = spacingBands(scrub, el, (child) => worldOriginOf(doc, child), (child) =>
    worldMatrixOf(doc, child)
  );
  if (bands.length === 0) return null;

  return (
    <g data-overlay="true" data-spacing-overlay={scrub.kind} className="select-none">
      {bands.map((b, i) => (
        <SpacingBandView key={`${scrub.kind}_${i}`} band={b} zoom={zoom} kind={scrub.kind} />
      ))}
    </g>
  );
}