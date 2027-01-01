import { DesignElement, BooleanElement, ComponentElement, FrameElement, PaintStack } from "../../core/dsl/types";
import { firstImagePaint } from "../../core/dsl/image-fill";
import { layoutOf } from "../../core/dsl/layout-flat";
import { expectNever } from "../../core/exhaustive";
import { ComponentMark, InstanceMark, VariantMark, VariantSetMark } from "../ComponentMark";
import {
  Square,
  Circle,
  Minus,
  Type,
  Frame,
  MoveUpRight,
  Hexagon,
  Star,
  Spline,
  Image as ImageIcon,
  Video as VideoIcon,
  FileCode2
} from "lucide-react";
import { BooleanMark } from "../BooleanMark";
import { SectionMark } from "../SectionMark";

export function getElementIcon(el: DesignElement, size = 13, tone: "kind" | "neutral" = "kind") {
  const ink = tone === "neutral" ? "shrink-0" : "shrink-0 text-ink-dim";
  const brand = tone === "neutral" ? ink : "shrink-0 text-brand-strong";
  const component = tone === "neutral" ? ink : "shrink-0 text-component";
  const codeAccent = tone === "neutral" ? ink : "shrink-0 text-code-accent";

  if (firstImagePaint(el as { fills?: PaintStack })) {
    return <ImageIcon size={size} className={ink} />;
  }
  const kind = el.type;
  switch (kind) {
    case "frame": {
      if (el.section === true) return <SectionMark size={size} className={ink} />;
      const frameEl = el as FrameElement;
      const flat = layoutOf(frameEl);
      if (flat) {
        if (flat.mode === "grid") {
          return (
            <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className={brand}>
              <rect x="1" y="1" width="12" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.0" />
              <line x1="1" y1="7" x2="13" y2="7" stroke="currentColor" strokeWidth="1.0" />
              <line x1="7" y1="1" x2="7" y2="13" stroke="currentColor" strokeWidth="1.0" />
            </svg>
          );
        }
        if (flat.direction === "row") {
          return (
            <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className={brand}>
              <rect x="1" y="1" width="12" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.0" />
              <line x1="7" y1="1" x2="7" y2="13" stroke="currentColor" strokeWidth="1.0" />
            </svg>
          );
        }
        return (
          <svg width={size} height={size} viewBox="0 0 14 14" fill="none" className={brand}>
            <rect x="1" y="1" width="12" height="12" rx="2.5" stroke="currentColor" strokeWidth="1.0" />
            <line x1="1" y1="7" x2="13" y2="7" stroke="currentColor" strokeWidth="1.0" />
          </svg>
        );
      }
      return <Frame size={size} className={ink} />;
    }
    case "component":
      if ((el as ComponentElement).setId) {
        return <VariantMark size={size} className={component} />;
      }
      return <ComponentMark size={size} className={component} />;
    case "componentSet":
      return <VariantSetMark size={size} className={component} />;
    case "boolean":
      return <BooleanMark op={(el as BooleanElement).booleanOp} size={size} className={ink} />;
    case "instance":
      return <InstanceMark size={size} className={component} />;
    case "rect":
      return <Square size={size} className={ink} />;
    case "ellipse":
      return <Circle size={size} className={ink} />;
    case "line":
      return <Minus size={size} className={ink} />;
    case "arrow":
      return <MoveUpRight size={size} className={ink} />;
    case "polygon":
      return <Hexagon size={size} className={ink} />;
    case "star":
      return <Star size={size} className={ink} />;
    case "path":
      return <Spline size={size} className={ink} />;
    case "text":
      return <Type size={size} className={ink} />;
    case "video":
      return <VideoIcon size={size} className={ink} />;
    case "code":
      return <FileCode2 size={size} className={codeAccent} />;
    default:
      expectNever(kind);
      return <Square size={size} className={ink} />;
  }
}
