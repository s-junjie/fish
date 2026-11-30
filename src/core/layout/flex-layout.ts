import { AutoLayout, DesignElement, FrameElement, TextElement } from "../dsl/types";
import { DEFAULT_FLEX_ALIGN, alignSelfOf, layoutOf } from "../dsl/layout-flat";
import { SizingAxis, axisIsPinned, resolveAxis } from "../geometry/resolve-axis";
import { measureText } from "../geometry/text-measure";
import { envelopeOf, placeChildAt } from "../geometry/element-bounds";
import {
  childBox,
  clampAxis,
  hugsAxis,
  isFillAxis,
  maxFrom,
  resolveContentInsets,
  resolveMargin,
  round2,
  sizeForEnvelope,
  ChildSizeResolver
} from "./box";
import { textSpec } from "./text-sizing";
import { inFlowChildren } from "./auto-layout";
import { firstBaselineOffset } from "./baseline";

function childMainSize(
  child: DesignElement,
  parent: FrameElement,
  isRow: boolean,
  mainLimit: number,
  crossLimit: number,
  resolveChild?: ChildSizeResolver
): number {
  if (child.type === "text") {
    const mainMode = resolveAxis(child, parent, isRow ? "width" : "height");
    const crossMode = resolveAxis(child, parent, isRow ? "height" : "width");
    if (mainMode === "max-content" || mainMode === "fit-content") {
      const spec = textSpec(child.style, (child as TextElement).spans);
      let limit: number;
      if (isRow) {
        limit = mainMode === "max-content" ? Infinity : mainLimit;
      } else {
        limit =
          crossMode === "fixed"
            ? clampAxis(child, "width", child.width)
            : crossMode === "max-content"
              ? Infinity
              : crossLimit;
      }
      const measured = measureText(child.content, spec, limit);
      return isRow ? measured.width : measured.height;
    }
  }
  const box = childBox(child, resolveChild);
  return isRow ? box.width : box.height;
}

function childCrossSize(
  child: DesignElement,
  parent: FrameElement,
  isRow: boolean,
  finalMain: number,
  crossLimit: number,
  fallback: number,
  resolveChild?: ChildSizeResolver
): number {
  if (child.type !== "text") return fallback;
  const mode = resolveAxis(child, parent, isRow ? "height" : "width");
  if (mode !== "fit-content" && mode !== "max-content") return fallback;
  const spec = textSpec(child.style, (child as TextElement).spans);
  if (isRow) {
    return measureText(child.content, spec, finalMain).height;
  }
  return measureText(child.content, spec, mode === "max-content" ? Infinity : crossLimit).width;
}

function alignContentPlan(
  value: AutoLayout["alignContent"],
  free: number,
  count: number
): { offset: number; extraGap: number; growPerLine: number } {
  if (value === "center") return { offset: free / 2, extraGap: 0, growPerLine: 0 };
  if (value === "end") return { offset: free, extraGap: 0, growPerLine: 0 };
  if (value === "stretch" && count > 0) return { offset: 0, extraGap: 0, growPerLine: free / count };
  if (value === "space-between") {
    return { offset: 0, extraGap: count > 1 ? free / (count - 1) : 0, growPerLine: 0 };
  }
  if (value === "space-around" && count > 0) {
    const per = free / count;
    return { offset: per / 2, extraGap: per, growPerLine: 0 };
  }
  if (value === "space-evenly" && count > 0) {
    const per = free / (count + 1);
    return { offset: per, extraGap: per, growPerLine: 0 };
  }
  return { offset: 0, extraGap: 0, growPerLine: 0 };
}

export type FlexCrossAlignReason = "hug" | "one-line" | "no-room";

export function flexCrossAlignReason(frame: FrameElement): FlexCrossAlignReason | null {
  const layout = layoutOf(frame);
  if (!layout || layout.mode !== "flex" || layout.wrap !== "wrap") return null;
  const isRow = layout.direction === "row";
  const crossAxis: SizingAxis = isRow ? "height" : "width";
  if (hugsAxis(frame, crossAxis)) return "hug";

  const columnGap = layout.columnGap ?? layout.gap ?? 0;
  const rowGap = layout.rowGap ?? layout.gap ?? 0;
  const crossGap = isRow ? rowGap : columnGap;

  const [pt, pr, pb, pl] = resolveContentInsets(frame, layout.padding);
  const availableCross = isRow
    ? Math.max(0, frame.height - pt - pb)
    : Math.max(0, frame.width - pl - pr);

  const outerCrossOf = (child: DesignElement) => {
    const box = childBox(child);
    const m = resolveMargin(child.margin);
    return (isRow ? box.height : box.width) + (isRow ? m.top + m.bottom : m.left + m.right);
  };
  const crossStartOf = (child: DesignElement) => (isRow ? child.y : child.x);

  const children = inFlowChildren(frame.children ?? []);
  const lineEnds: number[] = [];
  const lineSizes: number[] = [];
  for (const child of children) {
    const start = crossStartOf(child);
    const outer = outerCrossOf(child);
    const last = lineEnds.length - 1;
    if (last < 0 || start >= lineEnds[last] - 0.01) {
      lineEnds.push(start + outer);
      lineSizes.push(outer);
    } else {
      lineEnds[last] = Math.max(lineEnds[last], start + outer);
      lineSizes[last] = Math.max(lineSizes[last], outer);
    }
  }

  if (lineSizes.length < 2) return "one-line";

  const totalLinesCross =
    lineSizes.reduce((a, b) => a + b, 0) + Math.max(0, lineSizes.length - 1) * crossGap;
  return availableCross - totalLinesCross < 0.5 ? "no-room" : null;
}


export function applyFlexLayout(
  frameEl: FrameElement,
  children: DesignElement[],
  resolveChild?: ChildSizeResolver
): FrameElement {
  const layout = layoutOf(frameEl)!;
  const isRow = layout.direction === "row";
  const columnGap = layout.columnGap ?? layout.gap ?? 0;
  const rowGap = layout.rowGap ?? layout.gap ?? 0;
  const mainGap = isRow ? columnGap : rowGap;
  const crossGap = isRow ? rowGap : columnGap;
  const isWrap = layout.wrap === "wrap";

  const [pt, pr, pb, pl] = resolveContentInsets(frameEl, layout.padding);

  const contentStartX = pl;
  const contentStartY = pt;
  const availableMain = isRow
    ? Math.max(0, frameEl.width - pl - pr)
    : Math.max(0, frameEl.height - pt - pb);
  const availableCross = isRow
    ? Math.max(0, frameEl.height - pt - pb)
    : Math.max(0, frameEl.width - pl - pr);

  const mainAxis: SizingAxis = isRow ? "width" : "height";
  const crossAxis: SizingAxis = isRow ? "height" : "width";

  const hugMain = hugsAxis(frameEl, mainAxis);
  const hugCross = hugsAxis(frameEl, crossAxis);
  const mainLimit = hugMain ? Infinity : availableMain;
  const crossLimit = hugCross ? Infinity : availableCross;

  interface LineItem {
    child: DesignElement;
    baseMainSize: number;
    baseCrossSize: number;
    mainStart: number;
    mainEnd: number;
    crossStart: number;
    crossEnd: number;
  }

  const marginAxes = (child: DesignElement) => {
    const m = resolveMargin(child.margin);
    return isRow
      ? { mainStart: m.left, mainEnd: m.right, crossStart: m.top, crossEnd: m.bottom }
      : { mainStart: m.top, mainEnd: m.bottom, crossStart: m.left, crossEnd: m.right };
  };

  const envelope = (item: LineItem, main: number, cross: number) => {
    const env = isRow
      ? envelopeOf(item.child, main, cross)
      : envelopeOf(item.child, cross, main);
    return {
      main: isRow ? env.width : env.height,
      cross: isRow ? env.height : env.width,
      mainPush: isRow ? -env.left : -env.top,
      crossPush: isRow ? -env.top : -env.left
    };
  };

  const mainForExtent = (item: LineItem, extent: number, cross: number) =>
    sizeForEnvelope(item.child, extent, cross, item.baseMainSize, isRow ? "x" : "y");

  const outerMain = (item: LineItem, main = item.baseMainSize, cross = item.baseCrossSize) =>
    item.mainStart + envelope(item, main, cross).main + item.mainEnd;
  const outerCross = (item: LineItem, main = item.baseMainSize, cross = item.baseCrossSize) =>
    item.crossStart + envelope(item, main, cross).cross + item.crossEnd;

  const lines: LineItem[][] = [];
  let currentLine: LineItem[] = [];
  let currentLineAccumulated = 0;

  for (const child of children) {
    const box = childBox(child, resolveChild);
    const baseMain = clampAxis(
      child,
      mainAxis,
      childMainSize(child, frameEl, isRow, mainLimit, crossLimit, resolveChild)
    );
    let baseCross = isRow ? box.height : box.width;
    if (child.type === "text") {
      const crossMode = resolveAxis(child, frameEl, crossAxis);
      const crossSpec = textSpec(child.style, (child as TextElement).spans);
      if (crossMode === "max-content") {
        baseCross = measureText(child.content, crossSpec, Infinity).width;
      } else if (crossMode === "fit-content") {
        baseCross = isRow
          ? measureText(child.content, crossSpec, baseMain).height
          : measureText(child.content, crossSpec, crossLimit).width;
      }
    }
    const item: LineItem = {
      child,
      baseMainSize: baseMain,
      baseCrossSize: clampAxis(child, crossAxis, baseCross),
      ...marginAxes(child)
    };

    if (!isWrap) {
      currentLine.push(item);
    } else {
      const breakMain = isFillAxis(child, frameEl, mainAxis)
        ? item.mainStart + item.mainEnd
        : outerMain(item);
      const addedGap = currentLine.length > 0 ? mainGap : 0;
      if (currentLine.length > 0 && currentLineAccumulated + addedGap + breakMain > mainLimit) {
        lines.push(currentLine);
        currentLine = [item];
        currentLineAccumulated = breakMain;
      } else {
        currentLine.push(item);
        currentLineAccumulated += addedGap + breakMain;
      }
    }
  }
  if (currentLine.length > 0) {
    lines.push(currentLine);
  }

  const lineCrossSizes = lines.map((line) =>
    isWrap || hugCross
      ? maxFrom(line.map((item) => outerCross(item)), 0)
      : availableCross
  );
  const totalLinesCross =
    lineCrossSizes.reduce((a, b) => a + b, 0) + Math.max(0, lines.length - 1) * crossGap;
  const freeCross = hugCross ? 0 : Math.max(0, availableCross - totalLinesCross);
  const alignContent = alignContentPlan(layout.alignContent, freeCross, lines.length);

  let lineCrossStart = alignContent.offset;
  const laidOutChildren: DesignElement[] = [];
  const lineMetrics: { main: number; cross: number }[] = [];

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    const fillItems = line.filter((item) => isFillAxis(item.child, frameEl, mainAxis));
    const nonFillOuterTotal = line
      .filter((item) => !isFillAxis(item.child, frameEl, mainAxis))
      .reduce((acc, item) => acc + outerMain(item), 0);
    const lineGaps = Math.max(0, line.length - 1) * mainGap;
    const fillMarginTotal = fillItems.reduce((acc, item) => acc + item.mainStart + item.mainEnd, 0);
    const remainingMain = Math.max(0, availableMain - nonFillOuterTotal - fillMarginTotal - lineGaps);

    const growOf = (item: LineItem): number =>
      item.child["flex-grow"] && item.child["flex-grow"] > 0 ? item.child["flex-grow"] : 1;
    const totalGrow = fillItems.reduce((acc, item) => acc + growOf(item), 0);
    const fillShares = fillItems.map((item) =>
      totalGrow > 0 ? Math.max(0, round2((remainingMain * growOf(item)) / totalGrow)) : 0
    );
    if (fillShares.length > 0) {
      const assigned = fillShares.reduce((a, b) => a + b, 0);
      fillShares[0] = round2(fillShares[0] + (remainingMain - assigned));
    }
    const fillSizes = fillShares.map((share, i) => {
      const item = fillItems[i];
      const size = clampAxis(item.child, mainAxis, mainForExtent(item, share, item.baseCrossSize));
      return envelope(item, size, item.baseCrossSize).main;
    });
    const surplus = remainingMain - fillSizes.reduce((a, b) => a + b, 0);
    if (surplus > 0.01) {
      const open = fillSizes.filter((size, i) => size >= fillShares[i] - 0.01).length;
      if (open > 0) {
        const extra = round2(surplus / open);
        for (let i = 0; i < fillSizes.length; i++) {
          if (fillSizes[i] >= fillShares[i] - 0.01) fillSizes[i] = round2(fillSizes[i] + extra);
        }
      }
    }

    let freeMain = fillItems.length > 0 || hugMain ? 0 : remainingMain;
    let currentMain = 0;
    let extraGap = 0;

    if (layout.justify === "center") {
      currentMain = freeMain / 2;
    } else if (layout.justify === "end") {
      currentMain = freeMain;
    } else if (layout.justify === "space-between" && line.length > 1) {
      extraGap = freeMain / (line.length - 1);
    } else if (layout.justify === "space-around" && line.length > 0) {
      const perItem = freeMain / line.length;
      extraGap = perItem;
      currentMain = perItem / 2;
    } else if (layout.justify === "space-evenly" && line.length > 0) {
      const perGap = freeMain / (line.length + 1);
      extraGap = perGap;
      currentMain = perGap;
    }

    const fillSizeByItem = new Map(fillItems.map((item, i) => [item, fillSizes[i]]));

    let lineCrossSize = lineCrossSizes[lineIndex] + alignContent.growPerLine;

    const plans = line.map((item) => {
      const { child, baseMainSize, baseCrossSize } = item;
      const isFillMain = isFillAxis(child, frameEl, mainAxis);
      const align = alignSelfOf(child) ?? layout.align ?? DEFAULT_FLEX_ALIGN;
      const onBaseline = align === "baseline" && isRow;
      const isFillCross =
        !onBaseline &&
        (isFillAxis(child, frameEl, crossAxis) ||
          (align === "stretch" &&
            resolveAxis(child, frameEl, crossAxis) === "fixed" &&
            !axisIsPinned(child, crossAxis)));

      const finalMainSize = isFillMain
        ? mainForExtent(item, fillSizeByItem.get(item)!, baseCrossSize)
        : baseMainSize;
      const crossSize = isFillCross
        ? 0
        : childCrossSize(child, frameEl, isRow, finalMainSize, crossLimit, baseCrossSize, resolveChild);
      const box = isRow
        ? { width: finalMainSize, height: crossSize }
        : { width: crossSize, height: finalMainSize };
      const ascent = onBaseline ? item.crossStart + firstBaselineOffset(child, box) : 0;
      return { item, align, onBaseline, isFillCross, finalMainSize, crossSize, ascent };
    });

    let maxAscent = 0;
    let maxDescent = 0;
    for (const plan of plans) {
      if (!plan.onBaseline) continue;
      const { item, finalMainSize, crossSize, ascent } = plan;
      const env = envelope(item, finalMainSize, crossSize);
      maxAscent = Math.max(maxAscent, ascent);
      maxDescent = Math.max(maxDescent, item.crossStart + env.cross + item.crossEnd - ascent);
    }
    if (maxAscent > 0) lineCrossSize = Math.max(lineCrossSize, maxAscent + maxDescent);

    let lineMainExtent = 0;
    let lineCrossExtent = lineCrossSize;

    for (let i = 0; i < plans.length; i++) {
      const { item, align, onBaseline, isFillCross, finalMainSize, crossSize, ascent } = plans[i];
      const { child, mainStart, mainEnd, crossStart, crossEnd } = item;

      const stretchTo = (isWrap || hugCross ? lineCrossSize : availableCross) - crossStart - crossEnd;
      const finalCrossSize = isFillCross
        ? Math.max(0, sizeForEnvelope(child, stretchTo, finalMainSize, item.baseCrossSize, isRow ? "y" : "x"))
        : crossSize;

      const env = envelope(item, finalMainSize, finalCrossSize);
      const extentMain = env.main;
      const outer = crossStart + env.cross + crossEnd;
      let crossOffset = 0;
      if (onBaseline) {
        crossOffset = maxAscent - ascent;
      } else if (!isFillCross) {
        if (align === "center") {
          crossOffset = (lineCrossSize - outer) / 2;
        } else if (align === "end") {
          crossOffset = lineCrossSize - outer;
        }
      }

      const childX = isRow
        ? contentStartX + currentMain + mainStart + env.mainPush
        : contentStartX + lineCrossStart + crossOffset + crossStart + env.crossPush;
      const childY = isRow
        ? contentStartY + lineCrossStart + crossOffset + crossStart + env.crossPush
        : contentStartY + currentMain + mainStart + env.mainPush;

      const outerNow = mainStart + extentMain + mainEnd;
      currentMain += outerNow + mainGap + extraGap;
      lineMainExtent += outerNow + (i > 0 ? mainGap : 0);
      lineCrossExtent = Math.max(lineCrossExtent, outer);

      laidOutChildren.push(
        placeChildAt(
          child,
          childX,
          childY,
          clampAxis(child, "width", isRow ? finalMainSize : finalCrossSize),
          clampAxis(child, "height", isRow ? finalCrossSize : finalMainSize)
        )
      );
    }

    lineCrossStart += lineCrossSize + crossGap + alignContent.extraGap;
    lineMetrics.push({ main: lineMainExtent, cross: lineCrossExtent });
  }

  let finalWidth = frameEl.width;
  let finalHeight = frameEl.height;

  const hugWidth = hugsAxis(frameEl, "width");
  const hugHeight = hugsAxis(frameEl, "height");
  if ((hugWidth || hugHeight) && lineMetrics.length > 0) {
    const totalLineGaps = Math.max(0, lineMetrics.length - 1) * crossGap;
    const maxLineMain = maxFrom(lineMetrics.map((m) => m.main));
    const totalLineCross = lineMetrics.reduce((acc, m) => acc + m.cross, 0) + totalLineGaps;

    if (isRow) {
      if (hugWidth) finalWidth = round2(clampAxis(frameEl, "width", maxLineMain + pl + pr));
      if (hugHeight) finalHeight = round2(clampAxis(frameEl, "height", totalLineCross + pt + pb));
    } else {
      if (hugHeight) finalHeight = round2(clampAxis(frameEl, "height", maxLineMain + pt + pb));
      if (hugWidth) finalWidth = round2(clampAxis(frameEl, "width", totalLineCross + pl + pr));
    }
  }

  return {
    ...frameEl,
    width: finalWidth,
    height: finalHeight,
    children: laidOutChildren
  };
}
