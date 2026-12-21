import { Paint } from "../core/dsl/types";
import { paintStackLayers } from "../core/geometry/gradient-utils";

interface PaintStackSwatchProps {
  paints?: readonly Paint[];
  imageUri?: (paint: Paint) => string | undefined;
  className?: string;
}

export function PaintStackSwatch({ paints, imageUri, className = "w-4 h-4" }: PaintStackSwatchProps) {
  const layers = paintStackLayers(paints, imageUri);
  return (
    <div
      data-paint-stack-swatch=""
      className={`${className} fish-checker rounded-ctl border border-rule-strong shrink-0 relative overflow-hidden`}
    >
      {layers.map((layer, i) => (
        <div
          key={i}
          className="absolute inset-0"
          style={{ background: layer.background, opacity: layer.opacity }}
        />
      ))}
    </div>
  );
}
