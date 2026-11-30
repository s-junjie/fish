import { HtmlEmbedElement } from "./dsl/types";
import { getShapeLocalPath } from "./geometry/gradient-utils";

const SVG_NS = "http://www.w3.org/2000/svg";

export function emitEmbedPlaceholder(el: HtmlEmbedElement): SVGGElement {
  const group = document.createElementNS(SVG_NS, "g");

  const box = document.createElementNS(SVG_NS, "path");
  box.setAttribute("d", getShapeLocalPath(el));
  box.setAttribute("fill", PLACEHOLDER_FILL);
  box.setAttribute("stroke", PLACEHOLDER_STROKE);
  box.setAttribute("stroke-width", "1");
  group.appendChild(box);

  const glyphW = Math.min(56, Math.max(16, Math.min(el.width, el.height) * 0.35));
  const glyphH = glyphW * 0.72;
  if (el.width < glyphW * 1.6 || el.height < glyphH * 1.6) return group;

  const x = (el.width - glyphW) / 2;
  const y = (el.height - glyphH) / 2;
  const bar = glyphH * 0.26;

  const mark = document.createElementNS(SVG_NS, "g");
  mark.setAttribute("fill", "none");
  mark.setAttribute("stroke", PLACEHOLDER_INK);
  mark.setAttribute("stroke-width", "1.5");

  const frame = document.createElementNS(SVG_NS, "rect");
  frame.setAttribute("x", String(x));
  frame.setAttribute("y", String(y));
  frame.setAttribute("width", String(glyphW));
  frame.setAttribute("height", String(glyphH));
  frame.setAttribute("rx", String(Math.min(4, glyphH / 4)));
  mark.appendChild(frame);

  const rule = document.createElementNS(SVG_NS, "line");
  rule.setAttribute("x1", String(x));
  rule.setAttribute("y1", String(y + bar));
  rule.setAttribute("x2", String(x + glyphW));
  rule.setAttribute("y2", String(y + bar));
  mark.appendChild(rule);

  for (const offset of [glyphW * 0.12, glyphW * 0.24]) {
    const dot = document.createElementNS(SVG_NS, "circle");
    dot.setAttribute("cx", String(x + offset));
    dot.setAttribute("cy", String(y + bar / 2));
    dot.setAttribute("r", "1.25");
    mark.appendChild(dot);
  }

  group.appendChild(mark);
  return group;
}

const PLACEHOLDER_FILL = "#F4F4F5";
const PLACEHOLDER_STROKE = "#D4D4D8";
const PLACEHOLDER_INK = "#A1A1AA";
