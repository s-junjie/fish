import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { ColorToken, DesignDocument, Paint } from "../core/dsl/types";
import { ColorRow } from "./inspector/ColorRow";
import { ColorPanel } from "./ColorPanel";

interface ColorFieldProps {
  value: string;
  tokenId?: string;
  panelTitle?: ComponentChildren;
  doc?: DesignDocument;
  docRef?: { current: DesignDocument };
  onBindToken?: (token: ColorToken) => void;
  onDetachToken?: () => void;
  onChange: (val: string, discrete?: boolean) => void;
  onCommit?: () => void;
  onGestureStart?: () => void;
  onGestureEnd?: () => void;
  className?: string;
}

export function ColorField({
  value,
  tokenId,
  panelTitle,
  doc,
  docRef,
  onBindToken,
  onDetachToken,
  onChange,
  onCommit,
  onGestureStart,
  onGestureEnd,
  className = ""
}: ColorFieldProps) {
  const [panelAnchor, setPanelAnchor] = useState<HTMLElement | null>(null);

  const solidPaint: Paint = { type: "solid", color: value, tokenId };

  return (
    <>
      <ColorRow
        color={value}
        paint={solidPaint}
        tokenId={tokenId}
        doc={doc}
        docRef={docRef}
        showAlpha={true}
        dataRowId="color-field"
        onChange={(nextColor, _alpha, discrete) => onChange(nextColor, discrete)}
        onCommit={onCommit}
        onGestureStart={onGestureStart}
        onGestureEnd={onGestureEnd}
        onOpenColorPanel={(anchor) => setPanelAnchor((cur) => (cur ? null : anchor))}
        onBindToken={onBindToken}
        onDetachToken={onDetachToken}
        className={className}
      />

      {panelAnchor && (
        <ColorPanel
          title={panelTitle}
          paint={solidPaint}
          anchor={panelAnchor}
          doc={doc}
          tabs={[]}
          onChange={(nextPaint, discrete) => {
            if (nextPaint.type === "solid") {
              onChange(nextPaint.color, discrete);
            }
          }}
          onGestureStart={onGestureStart}
          onGestureEnd={onGestureEnd ?? onCommit}
          onClose={() => setPanelAnchor(null)}
        />
      )}
    </>
  );
}
