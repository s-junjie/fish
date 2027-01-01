
import type { DesignElement } from "../../../core/dsl/types";
import { mountHtmlDocument } from "./html-dom";
import { bindStylesByValue } from "../import-common/style-binding";
import { createHtmlTokens } from "./html-tokens";
import { importedDesignSystem } from "../import-common/imported-tokens";
import { domPath, walkDocument, type WalkState } from "./html-walk";
import { verifyImport } from "../import-common/import-verify";
import { convertSvgToFrame, isStandaloneSvgMarkup } from "./svg-import";
import { DEFAULT_VIEWPORT_HEIGHT, DEFAULT_VIEWPORT_WIDTH, type ImportOptions, type ImportReport, type ImportResult } from "./html-types";

export type { ImportOptions, ImportReport, ImportResult } from "./html-types";
export { DEFAULT_VIEWPORT_WIDTH, DEFAULT_VIEWPORT_HEIGHT } from "./html-types";

export async function importHtmlDocument(html: string, options: ImportOptions = {}): Promise<ImportResult> {
  if (!html.trim()) throw new Error("The document is empty");
  if (options.signal?.aborted) throw new DOMException("Import aborted", "AbortError");

  if (isStandaloneSvgMarkup(html)) {
    options.onProgress?.("build", 50);
    const converted = convertSvgToFrame({ svg: html, name: options.rootName });
    if (converted.ok) {
      const bound = bindStylesByValue([converted.frame], options.styles ?? []);
      options.onProgress?.("build", 100);
      return {
        elements: bound.elements,
        assets: [],
        missing: [],
        report: {
          elementCount: countElements(bound.elements),
          downgraded: [],
          unmapped: converted.warnings.map((w) => ({ path: converted.frame.name ?? "SVG", property: "svg", value: w })),
          sources: [],
          maxDelta: 0,
          maxTextDelta: 0,
          styleBindings: bound.bound,
          tokensCreated: 0,
          tokenBindings: 0
        }
      };
    }
  }

  options.onProgress?.("mount", 20);
  const mounted = await mountHtmlDocument(
    html,
    options.viewportWidth ?? DEFAULT_VIEWPORT_WIDTH,
    options.viewportHeight ?? DEFAULT_VIEWPORT_HEIGHT,
    options.signal
  );
  try {
    if (options.signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    options.onProgress?.("assets", 45);

    const lineHeights = new Map<string, number | undefined>();
    const normalLineHeight = (cs: CSSStyleDeclaration): number | undefined => {
      const key = [cs.fontFamily, cs.fontSize, cs.fontWeight, cs.fontStyle, cs.fontVariantNumeric].join("|");
      if (!lineHeights.has(key)) {
        lineHeights.set(
          key,
          mounted.measureNormalLineHeight({
            fontFamily: cs.fontFamily,
            fontSize: cs.fontSize,
            fontWeight: cs.fontWeight,
            fontStyle: cs.fontStyle,
            fontVariantNumeric: cs.fontVariantNumeric
          })
        );
      }
      return lineHeights.get(key);
    };

    const state: WalkState = {
      body: mounted.body,
      origin: mounted.origin,
      unmapped: [],
      sources: [],
      measured: new Map(),
      missing: [],
      backgroundMisses: [],
      takenIds: new Set(options.takenIds ?? []),
      normalLineHeight,
      authored: mounted.authored,
      assets: mounted.assets,
      ...(options.skipTokens ? {} : { tokens: createHtmlTokens(mounted.customProperties(), { tokens: options.tokens }) }),
      signal: options.signal
    };

    for (const gap of mounted.pseudos.unreproducible) {
      state.unmapped.push({
        path: domPath(gap.element, mounted.body),
        property: `::${gap.pseudo}`,
        value: gap.content.slice(0, 120)
      });
    }
    for (const decoration of mounted.pseudos.decorations) {
      state.unmapped.push({
        path: domPath(decoration.element, mounted.body),
        property: `::${decoration.pseudo}`,
        value: decoration.properties.join(", ")
      });
    }

    for (const url of mounted.assets.fontSources) {
      state.unmapped.push({ path: "body", property: "@font-face", value: url.slice(0, 120) });
    }

    if (options.signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    options.onProgress?.("measure", 70);
    const root = walkDocument(state, options.rootName ?? "Imported Page", mounted.documentElement);
    if (!root) throw new Error("Nothing in the document produced an element");

    const idByPath = new Map(state.sources.map((source) => [source.path, source.id]));
    for (const miss of state.backgroundMisses) {
      const elementId = idByPath.get(miss.path);
      if (elementId) state.missing.push({ elementId, url: miss.url, paint: miss.paint });
    }

    if (options.signal?.aborted) throw new DOMException("Import aborted", "AbortError");
    options.onProgress?.("build", 90);
    const verified = verifyImport([root], state.measured);
    const bound = bindStylesByValue(verified.elements, options.styles ?? []);
    options.onProgress?.("build", 100);
    return {
      elements: bound.elements,
      assets: mounted.assets.assets,
      missing: state.missing,
      ...(state.tokens && state.tokens.tokens.length > 0
        ? {
            tokens: importedDesignSystem(
              state.tokens.tokens,
              state.tokens.modes,
              [],
              state.tokens.numberModes
            )
          }
        : {}),
      report: {
        elementCount: countElements(bound.elements),
        downgraded: verified.downgraded,
        unmapped: state.unmapped,
        sources: state.sources,
        maxDelta: round2(verified.maxDelta),
        maxTextDelta: round2(verified.maxTextDelta),
        styleBindings: bound.bound,
        tokensCreated: state.tokens?.tokens.length ?? 0,
        tokenBindings: state.tokens?.bound ?? 0
      }
    };
  } finally {
    mounted.dispose();
  }
}

function countElements(elements: DesignElement[]): number {
  let total = 0;
  for (const el of elements) {
    total += 1;
    if (el.type === "frame" || el.type === "component" || el.type === "componentSet") {
      total += countElements(el.children ?? []);
    }
  }
  return total;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
